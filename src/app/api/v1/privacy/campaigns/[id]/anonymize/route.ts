import { z } from 'zod';
import type { AnonymizeCampaignPiiResponse } from '@contracts/types/api';
import {
  getClientIp,
  requireAuth,
  requireRole,
  requireTenantId,
  writeAuditLog,
} from '@/lib/auth';
import { prisma } from '@/lib/db';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';

const uuidSchema = z.string().uuid('無效的開團 ID');

const anonymizeBodySchema = z
  .object({
    confirmKeyword: z.string(),
  })
  .strict();

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/v1/privacy/campaigns/[id]/anonymize
 * 手動匿名化已結案開團的所有買家敏感個資（僅限 MERCHANT_OWNER，強制二次確認 CONFIRM）。
 * 依台灣個資法與稅法規範：邏輯抹除姓名/手機/地址/備註，保留去識別化交易金額與明細。
 */
export async function POST(request: Request, context: RouteContext) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));
  const ipAddress = getClientIp(request);

  try {
    const auth = await requireAuth(request);
    requireRole(auth, ['MERCHANT_OWNER']);
    const tenantId = requireTenantId(auth);

    const { id } = await context.params;
    const campaignId = uuidSchema.parse(id);

    const rawBody: unknown = await request.json();
    const input = anonymizeBodySchema.parse(rawBody);
    if (input.confirmKeyword !== 'CONFIRM') {
      throw new AppError('CONFIRM_KEYWORD_INVALID', '請輸入大寫「CONFIRM」以確認執行個資匿名化。');
    }

    const campaign = await prisma.campaign.findUnique({
      where: { id: campaignId },
      select: { id: true, tenantId: true, status: true },
    });

    if (!campaign || campaign.tenantId !== tenantId) {
      if (campaign && campaign.tenantId !== tenantId) {
        await writeAuditLog({
          tenantId,
          actorUserId: auth.userId,
          actorRole: auth.role,
          action: 'ACCESS_DENIED_CROSS_TENANT',
          status: 'DENIED',
          resourceType: 'CAMPAIGN',
          resourceId: campaignId,
          severity: 'WARN',
          ipAddress,
          requestId,
          httpMethod: 'POST',
          endpoint: `/api/v1/privacy/campaigns/${campaignId}/anonymize`,
          userAgent: request.headers.get('user-agent'),
        });
      }
      throw new AppError('CAMPAIGN_NOT_FOUND', '找不到指定的開團活動。');
    }

    if (campaign.status !== 'CLOSED') {
      throw new AppError('CAMPAIGN_NOT_CLOSED', '僅限已結案（CLOSED）的開團活動可執行個資匿名化。');
    }

    const now = new Date();
    const anonymizedOrderCount = await prisma.$transaction(async (tx) => {
      const updatedOrders = await tx.order.updateMany({
        where: {
          tenantId,
          campaignId,
          piiAnonymizedAt: null,
        },
        data: {
          buyerNickname: '已匿名買家',
          buyerNameEnc: null,
          buyerPhoneEnc: null,
          buyerPhoneMasked: null,
          deliveryInfoEnc: null,
          buyerNote: null,
          piiAnonymizedAt: now,
        },
      });

      await tx.campaign.update({
        where: { id: campaignId },
        data: { piiAnonymizedAt: now },
      });

      return updatedOrders.count;
    });

    await writeAuditLog({
      tenantId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'PII_ANONYMIZED',
      resourceType: 'CAMPAIGN',
      resourceId: campaignId,
      severity: 'INFO',
      ipAddress,
      requestId,
      httpMethod: 'POST',
      endpoint: `/api/v1/privacy/campaigns/${campaignId}/anonymize`,
      userAgent: request.headers.get('user-agent'),
      metadata: {
        anonymizedOrderCount,
        trigger: 'MANUAL',
      },
    });

    const responseData: AnonymizeCampaignPiiResponse = {
      campaignId,
      anonymizedOrderCount,
      anonymizedAt: now.toISOString(),
    };

    return jsonSuccess(responseData, { status: 200, requestId });
  } catch (err) {
    return jsonError(err, { requestId });
  }
}
