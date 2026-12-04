import type { BillingOverviewResponse, BillingTransactionDto, BillingItemType, TransactionStatus } from '@contracts/types/api';
import { requireAuth, requireRole, requireTenantId } from '@/lib/auth';
import {
  getEarlyBirdRemaining,
  getTenantQuotaSummary,
  getTenantSubscriptionDto,
} from '@/lib/billing';
import { prisma } from '@/lib/db';
import { generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';

const ITEM_TYPES: ReadonlySet<string> = new Set([
  'STARTER_MONTHLY',
  'STARTER_YEARLY',
  'PRO_MONTHLY',
  'PRO_YEARLY',
  'EARLY_BIRD_YEARLY',
  'ADDON_200',
]);

function toItemType(raw: string): BillingItemType {
  return (ITEM_TYPES.has(raw) ? raw : 'ADDON_200') as BillingItemType;
}

function toTxStatus(raw: string): TransactionStatus {
  if (raw === 'PAID' || raw === 'FAILED' || raw === 'REFUNDED') {
    return raw;
  }
  return 'PENDING';
}

/**
 * GET /api/v1/billing/overview
 * 取得訂閱方案、配額、早鳥剩餘名額與歷史帳單（限 MERCHANT_OWNER）
 */
export async function GET(req: Request) {
  const requestId = generateRequestId(req.headers.get('x-request-id'));
  try {
    const ctx = await requireAuth(req);
    requireRole(ctx, ['MERCHANT_OWNER']);
    const tenantId = requireTenantId(ctx);

    const [subscription, quota, earlyBirdRemaining, rows] = await Promise.all([
      getTenantSubscriptionDto(tenantId),
      getTenantQuotaSummary(tenantId),
      getEarlyBirdRemaining(),
      prisma.billingTransaction.findMany({
        where: { tenantId },
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: {
          id: true,
          receiptNumber: true,
          itemType: true,
          amountTwd: true,
          status: true,
          paidAt: true,
          createdAt: true,
        },
      }),
    ]);

    const transactions: BillingTransactionDto[] = rows.map((row) => ({
      id: row.id,
      receiptNumber: row.receiptNumber,
      itemType: toItemType(row.itemType),
      amountTwd: row.amountTwd,
      status: toTxStatus(row.status),
      paidAt: row.paidAt ? row.paidAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    }));

    const payload: BillingOverviewResponse = {
      subscription,
      quota,
      earlyBirdRemaining,
      transactions,
    };
    return jsonSuccess(payload, { requestId, headers: { 'Cache-Control': 'no-store, private' } });
  } catch (error) {
    return jsonError(error, { requestId });
  }
}
