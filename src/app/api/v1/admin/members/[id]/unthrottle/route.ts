import { z } from 'zod';
import type { AdminUnthrottleMemberResponse } from '@contracts/types/api';
import { getClientIp, requireAuth, requireRole } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';

const uuidSchema = z.string().uuid('無效的租戶 ID');

const unthrottleBodySchema = z
  .object({
    confirmKeyword: z.string(),
    reason: z
      .string()
      .trim()
      .min(5, '稽核原因至少需 5 字元')
      .max(200, '稽核原因不得超過 200 字元'),
  })
  .strict();

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/v1/admin/members/[tenantId]/unthrottle
 * 管理員提前解除租戶之 AI 暫時限流（限 SYS_ADMIN，強制 CONFIRM 與 CRITICAL 審計）
 */
export async function POST(request: Request, context: RouteContext) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));
  const ipAddress = getClientIp(request);

  try {
    const auth = await requireAuth(request);
    requireRole(auth, ['SYS_ADMIN']);

    const { id: rawTenantId } = await context.params;
    const tenantId = uuidSchema.parse(rawTenantId);

    const rawBody: unknown = await request.json();
    const input = unthrottleBodySchema.parse(rawBody);

    if (input.confirmKeyword !== 'CONFIRM') {
      throw new AppError(
        'CONFIRM_KEYWORD_INVALID',
        '請輸入大寫「CONFIRM」以確認解除該租戶的 AI 暫時限流。',
      );
    }

    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        id: true,
        aiThrottledUntil: true,
      },
    });

    if (!tenant) {
      throw new AppError('NOT_FOUND', '找不到指定的商家租戶。');
    }

    const previousThrottledUntil = tenant.aiThrottledUntil
      ? tenant.aiThrottledUntil.toISOString()
      : null;

    const auditEventId = await prisma.$transaction(async (tx) => {
      await tx.tenant.update({
        where: { id: tenantId },
        data: { aiThrottledUntil: null },
      });

      const audit = await tx.auditLog.create({
        data: {
          tenantId,
          actorUserId: auth.userId,
          actorRole: auth.role,
          severity: 'CRITICAL',
          action: 'ADMIN_TENANT_UNTHROTTLED',
          status: 'SUCCESS',
          resourceType: 'TENANT',
          resourceId: tenantId,
          contextJson: {
            ipAddress,
            requestId,
            httpMethod: 'POST',
            endpoint: `/api/v1/admin/members/${tenantId}/unthrottle`,
            userAgent: request.headers.get('user-agent') ?? null,
          },
          detailsJson: {
            before: {
              aiThrottledUntil: previousThrottledUntil,
            },
            after: {
              aiThrottledUntil: null,
            },
            reason: input.reason,
          },
        },
        select: { id: true },
      });

      return audit.id;
    });

    const responseData: AdminUnthrottleMemberResponse = {
      tenantId,
      previousThrottledUntil,
      aiThrottledUntil: null,
      auditEventId,
    };

    return jsonSuccess(responseData, { status: 200, requestId });
  } catch (err) {
    return jsonError(err, { requestId });
  }
}
