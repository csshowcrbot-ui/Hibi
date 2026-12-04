import type { CreateCheckoutResponse } from '@contracts/types/api';
import { z } from 'zod';
import { getClientIp, requireAuth, requireRole, requireTenantId, writeAuditLog } from '@/lib/auth';
import { createCheckoutForTenant } from '@/lib/billing';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';
import { executeIdempotent, requireIdempotencyKey } from '@/lib/idempotency';

/**
 * 僅接受白名單 itemType；strict 模式拒絕任何前端夾帶的金額、折扣或點數欄位。
 */
const checkoutSchema = z
  .object({
    itemType: z.enum([
      'STARTER_MONTHLY',
      'STARTER_YEARLY',
      'PRO_MONTHLY',
      'PRO_YEARLY',
      'EARLY_BIRD_YEARLY',
      'ADDON_200',
    ]),
  })
  .strict();

/**
 * POST /api/v1/billing/checkout
 * 建立合法金流結帳工作階段（100% 後端權威定價，限 MERCHANT_OWNER）
 */
export async function POST(req: Request) {
  const requestId = generateRequestId(req.headers.get('x-request-id'));
  try {
    const ctx = await requireAuth(req);
    requireRole(ctx, ['MERCHANT_OWNER']);
    const tenantId = requireTenantId(ctx);
    const idempotencyKey = requireIdempotencyKey(req);

    const rawBody: unknown = await req.json().catch(() => {
      throw new AppError('VALIDATION_ERROR', '請求本文必須為合法 JSON 格式。');
    });
    const input = checkoutSchema.parse(rawBody);

    const { record } = await executeIdempotent<CreateCheckoutResponse>({
      namespace: `billing:checkout:${tenantId}`,
      key: idempotencyKey,
      handler: async () => {
        const result = await createCheckoutForTenant({
          tenantId,
          itemType: input.itemType,
        });

        await writeAuditLog({
          tenantId,
          actorUserId: ctx.userId,
          actorRole: ctx.role,
          action: 'BILLING_CHECKOUT_CREATED',
          resourceType: 'BILLING_TRANSACTION',
          resourceId: result.transactionId,
          severity: 'INFO',
          ipAddress: getClientIp(req),
          requestId,
          httpMethod: 'POST',
          endpoint: '/api/v1/billing/checkout',
          metadata: { itemType: input.itemType },
        });

        return { status: 200, data: result };
      },
    });

    return jsonSuccess(record.data, { status: record.status, requestId });
  } catch (error) {
    return jsonError(error, { requestId });
  }
}
