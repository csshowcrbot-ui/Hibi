import crypto from 'node:crypto';
import { z } from 'zod';
import type { CreatePublicOrderResponse } from '@contracts/types/api';
import { getClientIp, writeAuditLog } from '@/lib/auth';
import {
  buildPiiAad,
  encryptPii,
  generateOrderToken,
  maskPhone,
  sha256Hex,
} from '@/lib/crypto';
import { prisma } from '@/lib/db';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';
import { executeIdempotent, requireIdempotencyKey } from '@/lib/idempotency';
import { enforceRateLimit } from '@/lib/rate-limit';

const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{2,30}[a-z0-9]$/;
const TW_PHONE_REGEX = /^09\d{8}$/;

const publicOrderItemSchema = z
  .object({
    campaignItemId: z.string().uuid('無效的商品品項 ID'),
    variant: z.string().trim().max(60).nullable().optional(),
    quantity: z.number().int().min(1, '數量至少為 1').max(99, '單一品項最多 99 件'),
  })
  .strict();

const createPublicOrderSchema = z
  .object({
    items: z.array(publicOrderItemSchema).min(1, '請至少選擇 1 項商品').max(30, '單筆訂單最多 30 項商品'),
    buyerNickname: z.string().trim().min(1, '請填寫暱稱或 LINE 名稱').max(40),
    buyerName: z.string().trim().min(1).max(40).nullable().optional(),
    buyerPhone: z.string().trim().regex(TW_PHONE_REGEX, '請輸入正確的 10 碼台灣手機號碼（09 開頭）'),
    deliveryInfo: z.string().trim().min(2, '請填寫取貨或收件資訊').max(200),
    buyerNote: z.string().trim().max(300).nullable().optional(),
    acceptedPrivacy: z.literal(true, {
      errorMap: () => ({ message: '下單前必須同意隱私權告知事項。' }),
    }),
  })
  .strict();

interface RouteContext {
  params: Promise<{ slug: string }>;
}

function generateOrderNumber(): string {
  const now = new Date();
  const ymd = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(
    now.getUTCDate(),
  ).padStart(2, '0')}`;
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `HB${ymd}-${suffix}`;
}

/**
 * POST /api/v1/public/campaigns/[slug]/orders
 * 公開免登入下單端點：
 * - IP Rate Limit（10/min + 同團 30/hr）與強制 Idempotency-Key
 * - 依 item_id ASC 排序執行 PostgreSQL 原子庫存扣減防併發超賣與死鎖
 * - 100% 後端權威重算單價、運費與免運門檻
 * - 買家 PII 使用 AES-256-GCM + AAD (tenantId:orderId) 加密
 * - 產生 144-bit 高熵 orderToken，資料庫僅存 SHA-256 雜湊
 */
export async function POST(request: Request, context: RouteContext) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));
  const ipAddress = getClientIp(request);

  try {
    const { slug } = await context.params;
    const normalizedSlug = slug.trim().toLowerCase();
    if (!SLUG_REGEX.test(normalizedSlug)) {
      throw new AppError('CAMPAIGN_NOT_FOUND', '找不到指定的開團活動。');
    }

    await enforceRateLimit({
      key: `rl:pub_order_min:${ipAddress}`,
      limit: 10,
      windowSeconds: 60,
      message: '下單過於頻繁，請稍候再試。',
    });
    await enforceRateLimit({
      key: `rl:pub_order_hr:${ipAddress}:${normalizedSlug}`,
      limit: 30,
      windowSeconds: 3600,
      message: '此開團短時間內下單次數已達上限，請稍後再試。',
    });

    const idempotencyKey = requireIdempotencyKey(request);
    const rawBody: unknown = await request.json();
    const input = createPublicOrderSchema.parse(rawBody);

    const { record } = await executeIdempotent<CreatePublicOrderResponse>({
      namespace: `public_order:${normalizedSlug}`,
      key: idempotencyKey,
      handler: async () => {
        const campaign = await prisma.campaign.findUnique({
          where: { slug: normalizedSlug },
          include: {
            items: true,
          },
        });

        if (!campaign || campaign.status === 'DRAFT') {
          throw new AppError('CAMPAIGN_NOT_FOUND', '找不到指定的開團活動。');
        }

        const now = new Date();
        if (campaign.status !== 'OPEN' || (campaign.closesAt && campaign.closesAt <= now)) {
          throw new AppError('CAMPAIGN_CLOSED', '此開團活動已結單，無法繼續下單。');
        }

        // 檢查租戶月訂單額度
        const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0));
        const [quotaBalance, monthlyOrders] = await Promise.all([
          prisma.quotaBalance.findUnique({ where: { tenantId: campaign.tenantId } }),
          prisma.order.count({
            where: {
              tenantId: campaign.tenantId,
              createdAt: { gte: monthStart },
              status: { not: 'CANCELLED' },
            },
          }),
        ]);
        const monthlyLimit = quotaBalance?.monthlyOrderLimit ?? 30;
        if (monthlyOrders >= monthlyLimit) {
          throw new AppError(
            'QUOTA_EXCEEDED',
            '此賣家本月可收單額度已達上限，請聯繫賣家處理。',
          );
        }

        const itemById = new Map(campaign.items.map((it) => [it.id, it]));

        // 彙整同商品品項總扣減數量，並依 campaignItemId ASC 排序防死鎖
        const qtyByItemId = new Map<string, number>();
        for (const reqItem of input.items) {
          if (!itemById.has(reqItem.campaignItemId)) {
            throw new AppError('VALIDATION_ERROR', '選購的商品不存在於此開團活動中。', {
              details: { field: 'items' },
            });
          }
          qtyByItemId.set(
            reqItem.campaignItemId,
            (qtyByItemId.get(reqItem.campaignItemId) ?? 0) + reqItem.quantity,
          );
        }

        const sortedItemIds = Array.from(qtyByItemId.keys()).sort();

        // 100% 後端權威定價計算
        let subtotalTwd = 0;
        const orderItemSnapshots = input.items.map((reqItem) => {
          const dbItem = itemById.get(reqItem.campaignItemId);
          if (!dbItem) {
            throw new AppError('VALIDATION_ERROR', '商品品項無效。');
          }
          const lineTotalTwd = dbItem.priceTwd * reqItem.quantity;
          subtotalTwd += lineTotalTwd;
          return {
            campaignItemId: dbItem.id,
            itemNameSnapshot: dbItem.name,
            variant: reqItem.variant ?? null,
            unitPriceTwd: dbItem.priceTwd,
            quantity: reqItem.quantity,
            lineTotalTwd,
          };
        });

        const isFreeShipping =
          campaign.freeShippingThresholdTwd !== null &&
          subtotalTwd >= campaign.freeShippingThresholdTwd;
        const shippingFeeTwd = isFreeShipping ? 0 : campaign.shippingFeeTwd;
        const totalAmountTwd = subtotalTwd + shippingFeeTwd;

        const orderId = crypto.randomUUID();
        const orderNumber = generateOrderNumber();
        const orderToken = generateOrderToken(); // 144-bit CSPRNG base64url
        const orderTokenHash = sha256Hex(orderToken);

        const aad = buildPiiAad(campaign.tenantId, orderId);
        const buyerNameEnc = input.buyerName ? encryptPii(input.buyerName, aad) : null;
        const buyerPhoneEnc = encryptPii(input.buyerPhone, aad);
        const buyerPhoneMasked = maskPhone(input.buyerPhone);
        const deliveryInfoEnc = encryptPii(input.deliveryInfo, aad);

        await prisma.$transaction(async (tx) => {
          // 原子庫存扣減（依 item_id ASC 順序，防超賣與死鎖）
          for (const itemId of sortedItemIds) {
            const needQty = qtyByItemId.get(itemId) ?? 0;
            const affected = await tx.$executeRaw`
              UPDATE hibi_campaign_items
              SET stock_used = stock_used + ${needQty}, updated_at = NOW()
              WHERE id = ${itemId}::uuid
                AND campaign_id = ${campaign.id}::uuid
                AND tenant_id = ${campaign.tenantId}::uuid
                AND (stock_limit IS NULL OR stock_used + ${needQty} <= stock_limit)
            `;

            if (affected === 0) {
              const latestItems = await tx.campaignItem.findMany({
                where: { campaignId: campaign.id },
                select: { id: true, stockLimit: true, stockUsed: true },
              });
              const remainingStockByItemId: Record<string, number> = {};
              for (const li of latestItems) {
                if (li.stockLimit !== null) {
                  remainingStockByItemId[li.id] = Math.max(0, li.stockLimit - li.stockUsed);
                }
              }
              throw new AppError('OUT_OF_STOCK', '部分商品庫存不足，請重新確認數量。', {
                details: { remainingStockByItemId },
              });
            }
          }

          await tx.order.create({
            data: {
              id: orderId,
              tenantId: campaign.tenantId,
              campaignId: campaign.id,
              orderNumber,
              orderTokenHash,
              source: 'ORDER_LINK',
              status: 'PENDING_PAYMENT',
              subtotalTwd,
              shippingFeeTwd,
              totalAmountTwd,
              buyerNickname: input.buyerNickname,
              buyerNameEnc,
              buyerPhoneEnc,
              buyerPhoneMasked,
              deliveryInfoEnc,
              buyerNote: input.buyerNote ?? null,
              items: {
                create: orderItemSnapshots,
              },
            },
          });
        });

        await writeAuditLog({
          tenantId: campaign.tenantId,
          actorRole: 'PUBLIC_BUYER',
          action: 'PUBLIC_ORDER_CREATED',
          resourceType: 'ORDER',
          resourceId: orderId,
          severity: 'INFO',
          ipAddress,
          requestId,
          httpMethod: 'POST',
          endpoint: `/api/v1/public/campaigns/${normalizedSlug}/orders`,
          userAgent: request.headers.get('user-agent'),
          metadata: {
            orderNumber,
            totalAmountTwd,
            itemCount: orderItemSnapshots.length,
          },
        });

        return {
          status: 201,
          data: {
            orderNumber,
            orderToken,
            subtotalTwd,
            shippingFeeTwd,
            totalAmountTwd,
          },
        };
      },
    });

    return jsonSuccess(record.data, {
      status: record.status,
      requestId,
      headers: {
        'Cache-Control': 'no-store, private',
        'Referrer-Policy': 'no-referrer',
      },
    });
  } catch (err) {
    return jsonError(err, { requestId });
  }
}
