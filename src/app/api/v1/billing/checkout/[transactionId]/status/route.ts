import type { CheckoutStatusResponse, TransactionStatus } from '@contracts/types/api';
import { z } from 'zod';
import { requireAuth, requireRole, requireTenantId } from '@/lib/auth';
import { getTenantQuotaSummary, getTenantSubscriptionDto } from '@/lib/billing';
import { prisma } from '@/lib/db';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';

const txIdSchema = z.string().uuid('交易編號格式不正確');

function toTxStatus(raw: string): TransactionStatus {
  if (raw === 'PAID' || raw === 'FAILED' || raw === 'REFUNDED') {
    return raw;
  }
  return 'PENDING';
}

/**
 * GET /api/v1/billing/checkout/{transactionId}/status
 * 輪詢結帳入帳狀態（強制 tenantId 隔離，跨租戶統一回 404）
 */
export async function GET(
  req: Request,
  context: { params: Promise<{ transactionId: string }> },
) {
  const requestId = generateRequestId(req.headers.get('x-request-id'));
  try {
    const ctx = await requireAuth(req);
    requireRole(ctx, ['MERCHANT_OWNER']);
    const tenantId = requireTenantId(ctx);

    const { transactionId: rawId } = await context.params;
    const transactionId = txIdSchema.parse(rawId);

    const tx = await prisma.billingTransaction.findFirst({
      where: { id: transactionId, tenantId },
      select: { status: true },
    });
    if (!tx) {
      throw new AppError('NOT_FOUND', '找不到指定的交易紀錄。');
    }

    const status = toTxStatus(tx.status);
    let payload: CheckoutStatusResponse;

    if (status === 'PAID') {
      const [updatedQuota, subscription] = await Promise.all([
        getTenantQuotaSummary(tenantId),
        getTenantSubscriptionDto(tenantId),
      ]);
      payload = { status, updatedQuota, subscription };
    } else {
      payload = { status, updatedQuota: null, subscription: null };
    }

    return jsonSuccess(payload, { requestId, headers: { 'Cache-Control': 'no-store, private' } });
  } catch (error) {
    return jsonError(error, { requestId });
  }
}
