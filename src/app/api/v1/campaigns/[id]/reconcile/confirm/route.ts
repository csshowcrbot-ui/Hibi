import type { ReconcileConfirmResponse } from '@contracts/types/api';
import { z } from 'zod';
import { getClientIp, requireAuth, requireRole, requireTenantId, writeAuditLog } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';
import { executeIdempotent, requireIdempotencyKey } from '@/lib/idempotency';

const uuidSchema = z.string().uuid('開團活動 ID 格式不正確');

const confirmSchema = z
  .object({
    orderIds: z.array(z.string().uuid()).min(1, '請至少選擇一筆訂單').max(200, '單次核銷上限為 200 筆'),
    forceOverride: z.boolean().optional().default(false),
    overrideReason: z.string().trim().min(5).max(200).optional(),
  })
  .strict();

/**
 * POST /api/v1/campaigns/{id}/reconcile/confirm
 * 批次確認核銷轉為 PAID（強制 campaign_id + tenant_id 隔離；強制核銷須附原因）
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
    const input = confirmSchema.parse(rawBody);

    if (input.forceOverride && !input.overrideReason) {
      throw new AppError('OVERRIDE_REASON_REQUIRED', '強制核銷異常訂單時，須填寫 5–200 字之原因。');
    }

    const uniqueOrderIds = Array.from(new Set(input.orderIds));

    const { record } = await executeIdempotent<ReconcileConfirmResponse>({
      namespace: `reconcile:confirm:${tenantId}:${campaignId}`,
      key: idempotencyKey,
      handler: async () => {
        const campaign = await prisma.campaign.findFirst({
          where: { id: campaignId, tenantId },
          select: { id: true },
        });
        if (!campaign) {
          throw new AppError('CAMPAIGN_NOT_FOUND', '找不到指定的開團活動。');
        }

        const now = new Date();

        const summary = await prisma.$transaction(async (tx) => {
          const orders = await tx.order.findMany({
            where: {
              id: { in: uniqueOrderIds },
              campaignId,
              tenantId,
            },
            select: { id: true, status: true, totalAmountTwd: true },
          });

          if (orders.length !== uniqueOrderIds.length) {
            throw new AppError('ORDER_NOT_FOUND', '部分訂單不存在或不屬於此開團活動。');
          }

          for (const order of orders) {
            if (order.status === 'PAID') {
              throw new AppError('ORDER_ALREADY_PAID', '選取的訂單中包含已核銷之項目。');
            }
            if (order.status === 'CANCELLED') {
              throw new AppError('ORDER_STATUS_CONFLICT', '選取的訂單中包含已取消之項目。');
            }
            if (order.status === 'DISCREPANCY' && !input.forceOverride) {
              throw new AppError(
                'ORDER_STATUS_CONFLICT',
                '異常訂單須勾選強制核銷並填寫原因後才能核銷。',
              );
            }
          }

          const updated = await tx.order.updateMany({
            where: {
              id: { in: uniqueOrderIds },
              campaignId,
              tenantId,
              status: { in: ['PENDING_PAYMENT', 'REPORTED', 'DISCREPANCY'] },
            },
            data: {
              status: 'PAID',
              reconciledAt: now,
              reconciledBy: ctx.userId,
            },
          });

          if (updated.count !== uniqueOrderIds.length) {
            throw new AppError('ORDER_STATUS_CONFLICT', '訂單狀態已被其他操作變更，請重新整理後再試。');
          }

          return {
            reconciledCount: updated.count,
            totalReconciledTwd: orders.reduce((sum, o) => sum + o.totalAmountTwd, 0),
          };
        });

        await writeAuditLog({
          tenantId,
          actorUserId: ctx.userId,
          actorRole: ctx.role,
          action: input.forceOverride ? 'ORDER_FORCE_RECONCILED' : 'ORDER_BATCH_RECONCILED',
          resourceType: 'CAMPAIGN',
          resourceId: campaignId,
          severity: input.forceOverride ? 'WARN' : 'INFO',
          ipAddress: getClientIp(req),
          requestId,
          httpMethod: 'POST',
          endpoint: `/api/v1/campaigns/${campaignId}/reconcile/confirm`,
          metadata: {
            reconciledCount: summary.reconciledCount,
            totalReconciledTwd: summary.totalReconciledTwd,
            ...(input.forceOverride ? { overrideReason: input.overrideReason } : {}),
          },
        });

        return { status: 200, data: summary };
      },
    });

    return jsonSuccess(record.data, { status: record.status, requestId });
  } catch (error) {
    return jsonError(error, { requestId });
  }
}
