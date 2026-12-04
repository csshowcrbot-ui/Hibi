import { z } from 'zod';
import type {
  CampaignDetailResponse,
  CampaignItemDto,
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

const uuidSchema = z.string().uuid('無效的開團 ID');
const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{2,30}[a-z0-9]$/;

const updateCampaignItemSchema = z
  .object({
    id: z.string().uuid().optional(),
    name: z.string().trim().min(1, '商品名稱不可為空').max(60),
    priceTwd: z.number().int().min(1).max(999999),
    variants: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
    stockLimit: z.number().int().min(1).max(999999).nullable().optional(),
  })
  .strict();

const updateCampaignSchema = z
  .object({
    title: z.string().trim().min(1).max(80).optional(),
    slug: z.string().trim().toLowerCase().regex(SLUG_REGEX).optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    status: z.enum(['DRAFT', 'OPEN', 'CLOSED']).optional(),
    closesAt: z.string().datetime().nullable().optional(),
    shippingFeeTwd: z.number().int().min(0).max(99999).optional(),
    freeShippingThresholdTwd: z.number().int().min(0).max(999999).nullable().optional(),
    paymentInstructionsOverride: z.string().trim().max(1000).nullable().optional(),
    items: z.array(updateCampaignItemSchema).min(1).max(50).optional(),
  })
  .strict();

interface RouteContext {
  params: Promise<{ id: string }>;
}

function parseVariantsJson(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter((v): v is string => typeof v === 'string');
}

async function buildDetailResponse(campaignId: string, tenantId: string): Promise<CampaignDetailResponse> {
  const campaign = await prisma.campaign.findFirst({
    where: { id: campaignId, tenantId },
    include: {
      items: { orderBy: { sortOrder: 'asc' } },
      orders: { select: { status: true } },
    },
  });

  if (!campaign) {
    throw new AppError('CAMPAIGN_NOT_FOUND', '找不到指定的開團活動。');
  }

  let totalOrders = 0;
  let paidCount = 0;
  let pendingCount = 0;
  let discrepancyCount = 0;

  for (const order of campaign.orders) {
    if (order.status === 'CANCELLED') {
      continue;
    }
    totalOrders += 1;
    if (order.status === 'PAID') {
      paidCount += 1;
    } else if (order.status === 'DISCREPANCY') {
      discrepancyCount += 1;
    } else {
      pendingCount += 1;
    }
  }

  const itemDtos: CampaignItemDto[] = campaign.items.map((item) => ({
    id: item.id,
    name: item.name,
    priceTwd: item.priceTwd,
    variants: parseVariantsJson(item.variantsJson),
    stockLimit: item.stockLimit,
    stockUsed: item.stockUsed,
    remainingStock: item.stockLimit === null ? null : Math.max(0, item.stockLimit - item.stockUsed),
    sortOrder: item.sortOrder,
  }));

  return {
    campaign: {
      id: campaign.id,
      slug: campaign.slug,
      title: campaign.title,
      description: campaign.description,
      status: campaign.status as CampaignStatus,
      closesAt: campaign.closesAt ? campaign.closesAt.toISOString() : null,
      shippingFeeTwd: campaign.shippingFeeTwd,
      freeShippingThresholdTwd: campaign.freeShippingThresholdTwd,
      paymentInstructionsOverride: campaign.paymentInstructionsOverride,
      piiAnonymizedAt: campaign.piiAnonymizedAt ? campaign.piiAnonymizedAt.toISOString() : null,
      createdAt: campaign.createdAt.toISOString(),
      updatedAt: campaign.updatedAt.toISOString(),
    },
    items: itemDtos,
    stats: {
      totalOrders,
      paidCount,
      pendingCount,
      discrepancyCount,
    },
  };
}

/**
 * GET /api/v1/campaigns/[id]
 * 取得單一開團活動詳情、商品品項與訂單統計（嚴格驗證租戶歸屬防 IDOR）。
 */
export async function GET(request: Request, context: RouteContext) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));
  const ipAddress = getClientIp(request);

  try {
    const auth = await requireAuth(request);
    requireRole(auth, ['MERCHANT_OWNER', 'MERCHANT_STAFF']);
    const tenantId = requireTenantId(auth);

    const { id } = await context.params;
    const campaignId = uuidSchema.parse(id);

    const ownerCheck = await prisma.campaign.findUnique({
      where: { id: campaignId },
      select: { id: true, tenantId: true },
    });

    if (!ownerCheck || ownerCheck.tenantId !== tenantId) {
      if (ownerCheck && ownerCheck.tenantId !== tenantId) {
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
          httpMethod: 'GET',
          endpoint: `/api/v1/campaigns/${campaignId}`,
          userAgent: request.headers.get('user-agent'),
        });
      }
      throw new AppError('CAMPAIGN_NOT_FOUND', '找不到指定的開團活動。');
    }

    const detail = await buildDetailResponse(campaignId, tenantId);
    return jsonSuccess(detail, { status: 200, requestId });
  } catch (err) {
    return jsonError(err, { requestId });
  }
}

/**
 * PATCH /api/v1/campaigns/[id]
 * 更新開團活動資訊、狀態與動態品項（嚴格驗證租戶歸屬）。
 */
export async function PATCH(request: Request, context: RouteContext) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));
  const ipAddress = getClientIp(request);

  try {
    const auth = await requireAuth(request);
    requireRole(auth, ['MERCHANT_OWNER', 'MERCHANT_STAFF']);
    const tenantId = requireTenantId(auth);

    const { id } = await context.params;
    const campaignId = uuidSchema.parse(id);

    const existing = await prisma.campaign.findUnique({
      where: { id: campaignId },
      include: { items: true },
    });

    if (!existing || existing.tenantId !== tenantId) {
      if (existing && existing.tenantId !== tenantId) {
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
          httpMethod: 'PATCH',
          endpoint: `/api/v1/campaigns/${campaignId}`,
          userAgent: request.headers.get('user-agent'),
        });
      }
      throw new AppError('CAMPAIGN_NOT_FOUND', '找不到指定的開團活動。');
    }

    const rawBody: unknown = await request.json();
    const input = updateCampaignSchema.parse(rawBody);

    // 若由非 OPEN 狀態改為 OPEN，需檢查方案進行中開團上限
    if (input.status === 'OPEN' && existing.status !== 'OPEN') {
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

    if (input.slug && input.slug !== existing.slug) {
      const slugTaken = await prisma.campaign.findUnique({
        where: { slug: input.slug },
        select: { id: true },
      });
      if (slugTaken) {
        throw new AppError('SLUG_TAKEN', '此開團網址代稱已被使用，請更換其他代稱。');
      }
    }

    await prisma.$transaction(async (tx) => {
      await tx.campaign.update({
        where: { id: campaignId },
        data: {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.slug !== undefined ? { slug: input.slug } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.closesAt !== undefined
            ? { closesAt: input.closesAt ? new Date(input.closesAt) : null }
            : {}),
          ...(input.shippingFeeTwd !== undefined ? { shippingFeeTwd: input.shippingFeeTwd } : {}),
          ...(input.freeShippingThresholdTwd !== undefined
            ? { freeShippingThresholdTwd: input.freeShippingThresholdTwd }
            : {}),
          ...(input.paymentInstructionsOverride !== undefined
            ? { paymentInstructionsOverride: input.paymentInstructionsOverride }
            : {}),
        },
      });

      if (input.items) {
        const existingMap = new Map(existing.items.map((it) => [it.id, it]));
        for (let idx = 0; idx < input.items.length; idx += 1) {
          const item = input.items[idx];
          if (!item) {
            continue;
          }
          if (item.id && existingMap.has(item.id)) {
            const current = existingMap.get(item.id);
            if (
              current &&
              item.stockLimit !== undefined &&
              item.stockLimit !== null &&
              item.stockLimit < current.stockUsed
            ) {
              throw new AppError(
                'VALIDATION_ERROR',
                `商品「${item.name}」的庫存上限不可低於已售出數量（${current.stockUsed}）。`,
              );
            }
            await tx.campaignItem.update({
              where: { id: item.id },
              data: {
                name: item.name,
                priceTwd: item.priceTwd,
                variantsJson: item.variants,
                stockLimit: item.stockLimit ?? null,
                sortOrder: idx,
              },
            });
          } else {
            await tx.campaignItem.create({
              data: {
                tenantId,
                campaignId,
                name: item.name,
                priceTwd: item.priceTwd,
                variantsJson: item.variants,
                stockLimit: item.stockLimit ?? null,
                stockUsed: 0,
                sortOrder: idx,
              },
            });
          }
        }
      }
    });

    await writeAuditLog({
      tenantId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: 'CAMPAIGN_UPDATED',
      resourceType: 'CAMPAIGN',
      resourceId: campaignId,
      severity: 'INFO',
      ipAddress,
      requestId,
      httpMethod: 'PATCH',
      endpoint: `/api/v1/campaigns/${campaignId}`,
      userAgent: request.headers.get('user-agent'),
      metadata: {
        updatedFields: Object.keys(input),
      },
    });

    const detail = await buildDetailResponse(campaignId, tenantId);
    return jsonSuccess(detail, { status: 200, requestId });
  } catch (err) {
    return jsonError(err, { requestId });
  }
}
