import type {
  CampaignStatus,
  PublicCampaignItemDto,
  PublicCampaignResponse,
} from '@contracts/types/api';
import { getClientIp, writeAuditLog } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';
import {
  assertPublicNotBanned,
  enforceRateLimit,
  recordPublicNotFound,
} from '@/lib/rate-limit';

const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{2,30}[a-z0-9]$/;

interface RouteContext {
  params: Promise<{ slug: string }>;
}

function parseVariantsJson(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter((v): v is string => typeof v === 'string');
}

/**
 * GET /api/v1/public/campaigns/[slug]
 * 公開免登入開團商品頁 API（僅暴露公開欄位，不含賣家內部統計或買家資料）。
 */
export async function GET(request: Request, context: RouteContext) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));
  const ipAddress = getClientIp(request);

  try {
    await assertPublicNotBanned('campaign', ipAddress);
    await enforceRateLimit({
      key: `rl:pub_camp:${ipAddress}`,
      limit: 120,
      windowSeconds: 60,
    });

    const { slug } = await context.params;
    const normalizedSlug = slug.trim().toLowerCase();

    if (!SLUG_REGEX.test(normalizedSlug)) {
      const banned = await recordPublicNotFound('campaign', ipAddress);
      if (banned) {
        await writeAuditLog({
          actorRole: 'PUBLIC_BUYER',
          action: 'PUBLIC_CAMPAIGN_ENUMERATION_BLOCKED',
          status: 'DENIED',
          resourceType: 'CAMPAIGN',
          severity: 'WARN',
          ipAddress,
          requestId,
          httpMethod: 'GET',
          endpoint: '/api/v1/public/campaigns/[slug]',
          userAgent: request.headers.get('user-agent'),
        });
      }
      throw new AppError('CAMPAIGN_NOT_FOUND', '找不到指定的開團活動。');
    }

    const campaign = await prisma.campaign.findUnique({
      where: { slug: normalizedSlug },
      include: {
        tenant: {
          select: {
            merchantName: true,
            contactHandle: true,
            hideBranding: true,
            subscription: {
              select: {
                planTier: true,
                status: true,
              },
            },
          },
        },
        items: {
          orderBy: { sortOrder: 'asc' },
        },
      },
    });

    if (!campaign || campaign.status === 'DRAFT') {
      const banned = await recordPublicNotFound('campaign', ipAddress);
      if (banned) {
        await writeAuditLog({
          actorRole: 'PUBLIC_BUYER',
          action: 'PUBLIC_CAMPAIGN_ENUMERATION_BLOCKED',
          status: 'DENIED',
          resourceType: 'CAMPAIGN',
          severity: 'WARN',
          ipAddress,
          requestId,
          httpMethod: 'GET',
          endpoint: `/api/v1/public/campaigns/${normalizedSlug}`,
          userAgent: request.headers.get('user-agent'),
        });
      }
      throw new AppError('CAMPAIGN_NOT_FOUND', '找不到指定的開團活動。');
    }

    const canHideBranding =
      campaign.tenant.hideBranding &&
      campaign.tenant.subscription?.planTier === 'PRO' &&
      campaign.tenant.subscription?.status === 'ACTIVE';

    const items: PublicCampaignItemDto[] = campaign.items.map((item) => ({
      id: item.id,
      name: item.name,
      priceTwd: item.priceTwd,
      variants: parseVariantsJson(item.variantsJson),
      remainingStock: item.stockLimit === null ? null : Math.max(0, item.stockLimit - item.stockUsed),
    }));

    const responseData: PublicCampaignResponse = {
      merchantName: campaign.tenant.merchantName,
      contactHandle: campaign.tenant.contactHandle,
      showBranding: !canHideBranding,
      campaign: {
        slug: campaign.slug,
        title: campaign.title,
        description: campaign.description,
        status: campaign.status as CampaignStatus,
        closesAt: campaign.closesAt ? campaign.closesAt.toISOString() : null,
        shippingFeeTwd: campaign.shippingFeeTwd,
        freeShippingThresholdTwd: campaign.freeShippingThresholdTwd,
        items,
      },
    };

    return jsonSuccess(responseData, { status: 200, requestId });
  } catch (err) {
    return jsonError(err, { requestId });
  }
}
