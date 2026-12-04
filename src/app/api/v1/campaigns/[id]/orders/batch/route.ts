import crypto from 'node:crypto';
import type { BatchCreateOrdersResponse } from '@contracts/types/api';
import { z } from 'zod';
import { getClientIp, requireAuth, requireRole, requireTenantId, writeAuditLog } from '@/lib/auth';
import { generateOrderToken, sha256Hex } from '@/lib/crypto';
import { prisma } from '@/lib/db';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';
import { executeIdempotent, requireIdempotencyKey } from '@/lib/idempotency';

const uuidSchema = z.string().uuid('開團活動 ID 格式不正確');

const batchCreateOrdersSchema = z
  .object({
    generationId: z.string().uuid().nullable().optional(),
    entries: z
      .array(
        z
          .object({
            buyerNickname: z
              .string()
              .trim()
              .min(1, '買家暱稱不可為空')
              .max(40, '買家暱稱不得超過 40 字元'),
            campaignItemId: z.string().uuid('商品品項 ID 格式不正確'),
            variant: z.string().trim().max(60).nullable().optional(),
            quantity: z.number().int().min(1, '數量須至少為 1').max(99, '單筆數量上限為 99'),
          })
          .strict(),
      )
      .min(1, '至少須選擇一筆確認入單的紀錄')
      .max(200, '單次批次建單上限為 200 筆'),
  })
  .strict();

function generateBatchOrderNumber(now: Date): string {
  const datePart = now.toISOString().slice(2, 10).replaceAll('-', '');
  const randPart = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `HB${datePart}${randPart}`;
}

/**
 * POST /api/v1/campaigns/{id}/orders/batch
 * 人工確認 LINE +1 解析草稿後批次建立訂單（步驟 2：原子扣庫存＋後端計價＋144-bit orderToken）
 */
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = generateRequestId(req.headers.get('x-request-id'));
  try {
    const ctx = await requireAuth(req);
    requireRole(ctx, ['MERCHANT_OWNER', 'MERCHANT_STAFF']);
    const tenantId = requireTenantId(ctx);
    const idempotencyKey = requireIdempotencyKey(req);

    const { id: rawCampaignId } = await context.params;
    const campaignId = uuidSchema.parse(rawCampaignId);

    const rawBody: unknown = await req.json().catch(() => {
      throw new AppError('VALIDATION_ERROR', '請求本文必須為合法 JSON 格式。');
    });
    const input = batchCreateOrdersSchema.parse(rawBody);

    const { record } = await executeIdempotent<BatchCreateOrdersResponse>({
      namespace: `orders:batch:${tenantId}:${campaignId}`,
      key: idempotencyKey,
      handler: async () => {
        const campaign = await prisma.campaign.findFirst({
          where: { id: campaignId, tenantId },
          select: {
            id: true,
            status: true,
            shippingFeeTwd: true,
            freeShippingThresholdTwd: true,
            items: {
              select: {
                id: true,
                name: true,
                priceTwd: true,
                stockLimit: true,
                stockUsed: true,
              },
            },
          },
        });

        if (!campaign) {
          throw new AppError('CAMPAIGN_NOT_FOUND', '找不到指定的開團活動。');
        }
        if (campaign.status === 'CLOSED') {
          throw new AppError('CAMPAIGN_CLOSED', '此開團活動已結案，無法批次建立訂單。');
        }

        const itemMap = new Map(campaign.items.map((item) => [item.id, item]));

        // 驗證所有品項皆歸屬本開團並彙總各品項總需求量
        const qtyByItemId = new Map<string, number>();
        for (const entry of input.entries) {
          if (!itemMap.has(entry.campaignItemId)) {
            throw new AppError(
              'VALIDATION_ERROR',
              `品項 ${entry.campaignItemId} 不屬於此開團活動。`,
            );
          }
          qtyByItemId.set(
            entry.campaignItemId,
            (qtyByItemId.get(entry.campaignItemId) ?? 0) + entry.quantity,
          );
        }

        // 依 campaignItemId ASC 排序以防止資料庫交易死鎖
        const sortedItemIds = Array.from(qtyByItemId.keys()).sort();
        const now = new Date();

        const createdOrders = await prisma.$transaction(async (tx) => {
          // 1. 原子條件扣減庫存
          for (const itemId of sortedItemIds) {
            const needed = qtyByItemId.get(itemId) ?? 0;
            const affected = await tx.$executeRaw`
              UPDATE hibi_campaign_items
              SET stock_used = stock_used + ${needed}, updated_at = NOW()
              WHERE id = ${itemId}::uuid
                AND tenant_id = ${tenantId}::uuid
                AND campaign_id = ${campaignId}::uuid
                AND (stock_limit IS NULL OR stock_used + ${needed} <= stock_limit)
            `;
            if (affected === 0) {
              const target = itemMap.get(itemId);
              throw new AppError(
                'OUT_OF_STOCK',
                `商品「${target?.name ?? itemId}」剩餘庫存不足，無法完成批次建單。`,
              );
            }
          }

          // 2. 逐筆建立訂單與品項快照（100% 後端權威計價）
          const results: BatchCreateOrdersResponse['orders'] = [];

          for (const entry of input.entries) {
            const item = itemMap.get(entry.campaignItemId);
            if (!item) {
              throw new AppError('VALIDATION_ERROR', '找不到對應開團品項。');
            }

            const subtotalTwd = item.priceTwd * entry.quantity;
            const qualifiesFreeShipping =
              campaign.freeShippingThresholdTwd !== null &&
              subtotalTwd >= campaign.freeShippingThresholdTwd;
            const shippingFeeTwd = qualifiesFreeShipping ? 0 : campaign.shippingFeeTwd;
            const totalAmountTwd = subtotalTwd + shippingFeeTwd;

            const orderToken = generateOrderToken();
            const orderTokenHash = sha256Hex(orderToken);
            const orderNumber = generateBatchOrderNumber(now);

            const created = await tx.order.create({
              data: {
                tenantId,
                campaignId,
                orderNumber,
                orderTokenHash,
                source: 'LINE_AI_PARSE',
                status: 'PENDING_PAYMENT',
                subtotalTwd,
                shippingFeeTwd,
                totalAmountTwd,
                buyerNickname: entry.buyerNickname,
                items: {
                  create: {
                    campaignItemId: item.id,
                    itemNameSnapshot: item.name,
                    variant: entry.variant ?? null,
                    unitPriceTwd: item.priceTwd,
                    quantity: entry.quantity,
                    lineTotalTwd: subtotalTwd,
                  },
                },
              },
              select: {
                id: true,
                orderNumber: true,
                totalAmountTwd: true,
              },
            });

            results.push({
              id: created.id,
              orderNumber: created.orderNumber,
              orderToken,
              totalAmountTwd: created.totalAmountTwd,
            });
          }

          return results;
        });

        await writeAuditLog({
          tenantId,
          actorUserId: ctx.userId,
          actorRole: ctx.role,
          action: 'LINE_BATCH_ORDERS_CREATED',
          resourceType: 'CAMPAIGN',
          resourceId: campaignId,
          severity: 'INFO',
          ipAddress: getClientIp(req),
          requestId,
          httpMethod: 'POST',
          endpoint: `/api/v1/campaigns/${campaignId}/orders/batch`,
          metadata: {
            createdCount: createdOrders.length,
            generationId: input.generationId ?? null,
          },
        });

        return {
          status: 201,
          data: {
            createdCount: createdOrders.length,
            orders: createdOrders,
          },
        };
      },
    });

    return jsonSuccess(record.data, { status: record.status, requestId });
  } catch (error) {
    return jsonError(error, { requestId });
  }
}
