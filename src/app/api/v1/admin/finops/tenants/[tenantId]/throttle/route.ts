import { z } from 'zod';
import type { ThrottleTenantResponse } from '@contracts/types/api';
import { getClientIp, requireAuth, requireRole } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';

const uuidSchema = z.string().uuid('無效的租戶 ID');

const throttleBodySchema = z
  .object({
    durationMinutes: z
      .number()
      .int('限流分鐘數必須為整數')
      .min(15, '最短限流時間為 15 分鐘')
      .max(10080, '最長限流時間為 10,080 分鐘（7 天）'),
    confirmKeyword: z.string(),
    reason: z.string().trim().min(5, '限流原因至少需 5 字元').max(200, '限流原因不得超過 200 字元'),
  })
  .strict();

interface RouteContext {
  params: Promise<{ tenantId: string }>;
}

/**
 * POST /api/v1/admin/finops/tenants/[tenantId]/throttle
 * 對異常高耗量租戶實施暫時 AI 限流（P11，限 SYS_ADMIN，依 ADR-005 強制 CONFIRM 與 CRITICAL 審計）
 */
export async function POST(request: Request, context: RouteContext) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));
  const ipAddress = getClientIp(request);

  try {
    const auth = await requireAuth(request);
    requireRole(auth, ['SYS_ADMIN']);

    const { tenantId: rawTenantId } = await context.params;
    const tenantId = uuidSchema.parse(rawTenantId);

    const rawBody: unknown = await request.json();
    const input = throttleBodySchema.parse(rawBody);

    if (input.confirmKeyword !== 'CONFIRM') {
      throw new AppError(
        'CONFIRM_KEYWORD_INVALID',
        '請輸入大寫「CONFIRM」以確認對該租戶執行 AI 暫時限流。',
      );
    }

    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, aiThrottledUntil: true },
    });

    if (!tenant) {
      throw new AppError('NOT_FOUND', '找不到指定的商家租戶。');
    }

    const throttledUntil = new Date(Date.now() + input.durationMinutes * 60 * 1000);

    const auditEventId = await prisma.$transaction(async (tx) => {
      await tx.tenant.update({
        where: { id: tenantId },
        data: { aiThrottledUntil: throttledUntil },
      });

      const audit = await tx.auditLog.create({
        data: {
          tenantId,
          actorUserId: auth.userId,
          actorRole: auth.role,
          severity: 'CRITICAL',
          action: 'FINOPS_TENANT_THROTTLED',
          status: 'SUCCESS',
          resourceType: 'TENANT',
          resourceId: tenantId,
          contextJson: {
            ipAddress,
            requestId,
            httpMethod: 'POST',
            endpoint: `/api/v1/admin/finops/tenants/${tenantId}/throttle`,
            userAgent: request.headers.get('user-agent') ?? null,
          },
          detailsJson: {
            previousThrottledUntil: tenant.aiThrottledUntil?.toISOString() ?? null,
            aiThrottledUntil: throttledUntil.toISOString(),
            durationMinutes: input.durationMinutes,
            reason: input.reason,
          },
        },
        select: { id: true },
      });

      return audit.id;
    });

    const responseData: ThrottleTenantResponse = {
      tenantId,
      aiThrottledUntil: throttledUntil.toISOString(),
      auditEventId,
    };

    return jsonSuccess(responseData, { status: 200, requestId });
  } catch (err) {
    return jsonError(err, { requestId });
  }
}
