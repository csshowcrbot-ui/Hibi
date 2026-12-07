import { z } from 'zod';
import type { AdminVerifyMemberEmailResponse } from '@contracts/types/api';
import { getClientIp, requireAuth, requireRole } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';

const uuidSchema = z.string().uuid('無效的使用者 ID');

const verifyEmailBodySchema = z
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
 * POST /api/v1/admin/members/[userId]/verify-email
 * 管理員手動標記使用者 Email 已驗證（限 SYS_ADMIN，強制 CONFIRM 與 CRITICAL 審計）
 */
export async function POST(request: Request, context: RouteContext) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));
  const ipAddress = getClientIp(request);

  try {
    const auth = await requireAuth(request);
    requireRole(auth, ['SYS_ADMIN']);

    const { id: rawUserId } = await context.params;
    const userId = uuidSchema.parse(rawUserId);

    const rawBody: unknown = await request.json();
    const input = verifyEmailBodySchema.parse(rawBody);

    if (input.confirmKeyword !== 'CONFIRM') {
      throw new AppError(
        'CONFIRM_KEYWORD_INVALID',
        '請輸入大寫「CONFIRM」以確認手動完成該帳號 Email 驗證。',
      );
    }

    const targetUser = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        tenantId: true,
        emailVerifiedAt: true,
      },
    });

    if (!targetUser) {
      throw new AppError('NOT_FOUND', '找不到指定的使用者帳號。');
    }

    if (targetUser.emailVerifiedAt !== null) {
      throw new AppError('VALIDATION_ERROR', '該帳號已完成 Email 驗證，無需重複操作。');
    }

    const now = new Date();
    const nowIso = now.toISOString();

    const auditEventId = await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          emailVerifiedAt: now,
          emailVerifyTokenHash: null,
          emailVerifyExpiresAt: null,
        },
      });

      const audit = await tx.auditLog.create({
        data: {
          tenantId: targetUser.tenantId,
          actorUserId: auth.userId,
          actorRole: auth.role,
          severity: 'CRITICAL',
          action: 'ADMIN_MEMBER_EMAIL_VERIFIED',
          status: 'SUCCESS',
          resourceType: 'USER',
          resourceId: userId,
          contextJson: {
            ipAddress,
            requestId,
            httpMethod: 'POST',
            endpoint: `/api/v1/admin/members/${userId}/verify-email`,
            userAgent: request.headers.get('user-agent') ?? null,
          },
          detailsJson: {
            before: {
              emailVerified: false,
              emailVerifiedAt: null,
            },
            after: {
              emailVerified: true,
              emailVerifiedAt: nowIso,
            },
            reason: input.reason,
          },
        },
        select: { id: true },
      });

      return audit.id;
    });

    const responseData: AdminVerifyMemberEmailResponse = {
      userId,
      emailVerified: true,
      emailVerifiedAt: nowIso,
      auditEventId,
    };

    return jsonSuccess(responseData, { status: 200, requestId });
  } catch (err) {
    return jsonError(err, { requestId });
  }
}
