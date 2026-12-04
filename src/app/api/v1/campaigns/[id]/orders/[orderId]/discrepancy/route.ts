import type { UpdateOrderDiscrepancyResponse } from '@contracts/types/api';
import { z } from 'zod';
import { getClientIp, requireAuth, requireRole, requireTenantId, writeAuditLog } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';

const idsSchema = z.object({
  id: z.string().uuid('開團活動 ID 格式不正確'),
  orderId: z.string().uuid('訂單 ID 格式不正確'),
});

const discrepancySchema = z
  .object({
    discrepancyNote: z.string().trim().min(2, '備註至少 2 字元').max(300, '備註不得超過 300 字元'),
  })
  .strict();

/**
 * PATCH /api/v1/campaigns/{id}/orders/{orderId}/discrepancy
 * 標記單筆訂單為對帳異常並記錄備註（強制 tenantId + campaignId 隔離）
 */
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string; orderId: string }> },
) {
  const requestId = generateRequestId(req.headers.get('x-request-id'));
  try {
    const ctx = await requireAuth(req);
    requireRole(ctx, ['MERCHANT_OWNER', 'MERCHANT_STAFF']);
    const tenantId = requireTenantId(ctx);

    const { id, orderId } = idsSchema.parse(await context.params);

    const rawBody: unknown = await req.json().catch(() => {
      throw new AppError('VALIDATION_ERROR', '請求本文必須為合法 JSON 格式。');
    });
    const input = discrepancySchema.parse(rawBody);

    const order = await prisma.order.findFirst({
      where: { id: orderId, campaignId: id, tenantId },
      select: { id: true, status: true },
    });
    if (!order) {
      throw new AppError('ORDER_NOT_FOUND', '找不到指定的訂單。');
    }
    if (order.status === 'PAID') {
      throw new AppError('ORDER_ALREADY_PAID', '已核銷之訂單無法標記為異常。');
    }
    if (order.status === 'CANCELLED') {
      throw new AppError('ORDER_STATUS_CONFLICT', '已取消之訂單無法標記為異常。');
    }

    const updated = await prisma.order.updateMany({
      where: {
        id: orderId,
        campaignId: id,
        tenantId,
        status: { in: ['PENDING_PAYMENT', 'REPORTED', 'DISCREPANCY'] },
      },
      data: {
        status: 'DISCREPANCY',
        discrepancyNote: input.discrepancyNote,
      },
    });
    if (updated.count !== 1) {
      throw new AppError('ORDER_STATUS_CONFLICT', '訂單狀態已變更，請重新整理後再試。');
    }

    await writeAuditLog({
      tenantId,
      actorUserId: ctx.userId,
      actorRole: ctx.role,
      action: 'ORDER_MARKED_DISCREPANCY',
      resourceType: 'ORDER',
      resourceId: orderId,
      severity: 'INFO',
      ipAddress: getClientIp(req),
      requestId,
      httpMethod: 'PATCH',
      endpoint: `/api/v1/campaigns/${id}/orders/${orderId}/discrepancy`,
    });

    const payload: UpdateOrderDiscrepancyResponse = {
      orderId,
      status: 'DISCREPANCY',
      discrepancyNote: input.discrepancyNote,
    };
    return jsonSuccess(payload, { requestId });
  } catch (error) {
    return jsonError(error, { requestId });
  }
}
