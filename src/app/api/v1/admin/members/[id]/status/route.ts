import { z } from 'zod';
import type { UpdateAdminMemberStatusResponse } from '@contracts/types/api';
import { getClientIp, requireAuth, requireRole } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';

const uuidSchema = z.string().uuid('無效的使用者 ID');

const updateMemberStatusBodySchema = z
  .object({
    isSuspended: z.boolean({ required_error: '請指定帳號停權狀態' }),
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
 * PATCH /api/v1/admin/members/[userId]/status
 * 停權或解除停權使用者帳號（限 SYS_ADMIN，強制 CONFIRM 與 CRITICAL 審計）
 */
export async function PATCH(request: Request, context: RouteContext) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));
  const ipAddress = getClientIp(request);

  try {
    const auth = await requireAuth(request);
    requireRole(auth, ['SYS_ADMIN']);

    const { id: rawUserId } = await context.params;
    const userId = uuidSchema.parse(rawUserId);

    const rawBody: unknown = await request.json();
    const input = updateMemberStatusBodySchema.parse(rawBody);

    if (input.confirmKeyword !== 'CONFIRM') {
      throw new AppError(
        'CONFIRM_KEYWORD_INVALID',
        '請輸入大寫「CONFIRM」以確認變更該會員帳號狀態。',
      );
    }

    if (input.isSuspended && userId === auth.userId) {
      throw new AppError('VALIDATION_ERROR', '禁止停權當前登入的管理員帳號。');
    }

    const targetUser = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        tenantId: true,
        role: true,
        isSuspended: true,
      },
    });

    if (!targetUser) {
      throw new AppError('NOT_FOUND', '找不到指定的使用者帳號。');
    }

    const now = new Date();

    const { revokedSessionCount, auditEventId } = await prisma.$transaction(async (tx) => {
      // 防護：禁止停權最後一位啟用中的系統管理員
      if (input.isSuspended && targetUser.role === 'SYS_ADMIN' && !targetUser.isSuspended) {
        const activeSysAdminCount = await tx.user.count({
          where: {
            role: 'SYS_ADMIN',
            isSuspended: false,
          },
        });
        if (activeSysAdminCount <= 1) {
          throw new AppError(
            'VALIDATION_ERROR',
            '無法停權最後一位啟用中的系統管理員帳號。',
          );
        }
      }

      await tx.user.update({
        where: { id: userId },
        data: { isSuspended: input.isSuspended },
      });

      let revokedCount = 0;
      if (input.isSuspended) {
        const revokeResult = await tx.refreshToken.updateMany({
          where: {
            userId,
            revokedAt: null,
          },
          data: {
            revokedAt: now,
          },
        });
        revokedCount = revokeResult.count;
      }

      const audit = await tx.auditLog.create({
        data: {
          tenantId: targetUser.tenantId,
          actorUserId: auth.userId,
          actorRole: auth.role,
          severity: 'CRITICAL',
          action: 'ADMIN_MEMBER_STATUS_CHANGED',
          status: 'SUCCESS',
          resourceType: 'USER',
          resourceId: userId,
          contextJson: {
            ipAddress,
            requestId,
            httpMethod: 'PATCH',
            endpoint: `/api/v1/admin/members/${userId}/status`,
            userAgent: request.headers.get('user-agent') ?? null,
          },
          detailsJson: {
            before: {
              isSuspended: targetUser.isSuspended,
            },
            after: {
              isSuspended: input.isSuspended,
            },
            revokedSessionCount: revokedCount,
            reason: input.reason,
          },
        },
        select: { id: true },
      });

      return {
        revokedSessionCount: revokedCount,
        auditEventId: audit.id,
      };
    });

    const responseData: UpdateAdminMemberStatusResponse = {
      userId,
      isSuspended: input.isSuspended,
      revokedSessionCount,
      auditEventId,
    };

    return jsonSuccess(responseData, { status: 200, requestId });
  } catch (err) {
    return jsonError(err, { requestId });
  }
}
