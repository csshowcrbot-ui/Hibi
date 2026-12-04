import crypto from 'node:crypto';
import { z } from 'zod';
import type {
  ActiveCampaignOverviewItem,
  CampaignDetailResponse,
  CampaignItemDto,
  CampaignListResponse,
  CampaignStatus,
} from '@contracts/types/api';
import {
  getClientIp,
  requireAuth,
  requireRole,
  requireTenantId,
  writeAuditLog,
} from '@/lib/auth';
import { prisma } from '@/lib/db';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';

const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{2,30}[a-z0-9]$/;

const createCampaignItemSchema = z
  .object({
    name: z.string().trim().min(1, '商品名稱不可為空').max(60),
    priceTwd: z.number().int().min(1, '商品單價須為正整數').max(999999),
    variants: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
    stockLimit: z.number().int().min(1).max(999999).nullable().optional(),
  })
  .strict();

const createCampaignSchema = z
  .object({
    title: z.string().trim().min(1, '開團標題不可為空').max(80),
    slug: z.string().trim().toLowerCase().regex(SLUG_REGEX, '網址代稱須為 4–32 碼小寫英數字或連字號').optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    status: z.enum(['DRAFT', 'OPEN']).default('OPEN'),
    closesAt: z.string().datetime().nullable().optional(),
    shippingFeeTwd: z.number().int().min(0).max(99999),
    freeShippingThresholdTwd: z.number().int().min(0).max(999999).nullable().optional(),
    paymentInstructionsOverride: z.string().trim().max(1000).nullable().optional(),
    items: z.array(createCampaignItemSchema).min(1, '至少須新增 1 項開團商品').max(50),
  })
  .strict();

function generateRandomSlug(): string {
  return `g-${crypto.randomBytes(4).toString('hex')}`;
}

function parseVariantsJson(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter((v): v is string => typeof v === 'string');
}

/**
 * GET /api/v1/campaigns
 * 列出當前租戶的所有開團活動（強制綁定 JWT tenantId）。
 */
export async function GET(request: Request) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));

  try {
    const auth = await requireAuth(request);
    requireRole(auth, ['MERCHANT_OWNER', 'MERCHANT_STAFF']);
    const tenantId = requireTenantId(auth);

    const url = new URL(request.url);
    const statusParam = url.searchParams.get('status');
    const allowedStatuses = new Set<string>(['DRAFT', 'OPEN', 'CLOSED']);
    const statusFilter =
      statusParam && allowedStatuses.has(statusParam) ? statusParam : undefined;

    const campaigns = await prisma.campaign.findMany({
      where: {
        tenantId,
        ...(statusFilter ? { status: statusFilter } : {}),
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        slug: true,
        title: true,
        status: true,
        closesAt: true,
        orders: {
          select: { status: true },
        },
      },
    });

    const items: ActiveCampaignOverviewItem[] = campaigns.map((c) => {
      const validOrders = c.orders.filter((o) => o.status !== 'CANCELLED');
      const pendingReconcileCount = validOrders.filter(
        (o) => o.status === 'REPORTED' || o.status === 'DISCREPANCY',
      ).length;

      return {
        id: c.id,
        slug: c.slug,
        title: c.title,
        status: c.status as CampaignStatus,
        closesAt: c.closesAt ? c.closesAt.toISOString() : null,
        orderCount: validOrders.length,
        pendingReconcileCount,
      };
    });

    const responseData: CampaignListResponse = { items };
    return jsonSuccess(responseData, { status: 200, requestId });
  } catch (err) {
    return jsonError(err, { requestId });
  }
}

/**
 * POST /api/v1/campaigns
 * 建立新開團活動與商品品項（檢查方案開團數上限與 Slug 唯一性）。
 */
export async function POST(request: Request) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));
  const ipAddress = getClientIp(request);

  try {
    const auth = await requireAuth(request);
    requireRole(auth, ['MERCHANT_OWNER', 'MERCHANT_STAFF']);
    const tenantId = requireTenantId(auth);

    const rawBody: unknown = await request.json();
    const input = createCampaignSchema.parse(rawBody);

    if (input.status === 'OPEN') {
      const [quotaBalance, openCount] = await Promise.all([
        prisma.quotaBalance.findUnique({ where: { tenantId } }),
        prisma.campaign.count({ where: { tenantId, status: 'OPEN' } }),
      ]);
      const limit = quotaBalance?.activeCampaignLimit ?? 1;
      if (openCount >= limit) {
        throw new AppError(
          'CAMPAIGN_LIMIT_EXCEEDED',
          `目前方案最多同時進行 ${limit} 個開團活動，請先結案既有開團或升級方案。`,
        );
      }
    }

    const slug = input.slug ?? generateRandomSlug();
    const existingSlug = await prisma.campaign.findUnique({
      where: { slug },
      select: { id: true },
    });
    if (existingSlug) {
      throw new AppError('SLUG_TAKEN', '此開團網址代稱已被使用，請更換其他代稱。');
    }

    const created = await prisma.$transaction(async (tx) => {
      const campaign = await tx.campaign.create({
        data: {
          tenantId,
          slug,
          title: input.title,
          description: input.description ?? null,
          status: input.status,
          closesAt: input.closesAt ? new Date(input.closesAt) : null,
          shippingFeeTwd: input.shippingFeeTwd,
          freeShippingThresholdTwd: input.freeShippingThresholdTwd ?? null,
          paymentInstructionsOverride: input.paymentInstructionsOverride ?? null,
        },
      });

      const createdItems = await Promise.all(
        input.items.map((item, idx) =>
          tx.campaignItem.create({
            data: {
              tenantId,
              campaignId: campaign.id,
              name: item.name,
              priceTwd: item.priceTwd,
              variantsJson: item.variants,
              stockLimit: item.stockLimit ?? null,
              stockUsed: 0,
              sortOrder: idx,
            },
          }),
        ),
      );

      return { campaign, items: createdItems };
    });

    await writeAuditLog({
      tenantId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'CAMPAIGN_CREATED',
      resourceType: 'CAMPAIGN',
      resourceId: created.campaign.id,
      severity: 'INFO',
      ipAddress,
      requestId,
      httpMethod: 'POST',
      endpoint: '/api/v1/campaigns',
      userAgent: request.headers.get('user-agent'),
      metadata: {
        slug: created.campaign.slug,
        itemCount: created.items.length,
      },
    });

    const itemDtos: CampaignItemDto[] = created.items.map((item) => ({
      id: item.id,
      name: item.name,
      priceTwd: item.priceTwd,
      variants: parseVariantsJson(item.variantsJson),
      stockLimit: item.stockLimit,
      stockUsed: item.stockUsed,
      remainingStock: item.stockLimit === null ? null : Math.max(0, item.stockLimit - item.stockUsed),
      sortOrder: item.sortOrder,
    }));

    const responseData: CampaignDetailResponse = {
      campaign: {
        id: created.campaign.id,
        slug: created.campaign.slug,
        title: created.campaign.title,
        description: created.campaign.description,
        status: created.campaign.status as CampaignStatus,
        closesAt: created.campaign.closesAt ? created.campaign.closesAt.toISOString() : null,
        shippingFeeTwd: created.campaign.shippingFeeTwd,
        freeShippingThresholdTwd: created.campaign.freeShippingThresholdTwd,
        paymentInstructionsOverride: created.campaign.paymentInstructionsOverride,
        piiAnonymizedAt: created.campaign.piiAnonymizedAt
          ? created.campaign.piiAnonymizedAt.toISOString()
          : null,
        createdAt: created.campaign.createdAt.toISOString(),
        updatedAt: created.campaign.updatedAt.toISOString(),
      },
      items: itemDtos,
      stats: {
        totalOrders: 0,
        paidCount: 0,
        pendingCount: 0,
        discrepancyCount: 0,
      },
    };

    return jsonSuccess(responseData, { status: 201, requestId });
  } catch (err) {
    return jsonError(err, { requestId });
  }
}
