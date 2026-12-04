import { z } from 'zod';
import type { ChangePasswordResponse } from '@contracts/types/api';
import {
  assertStrongPassword,
  buildClearRefreshTokenCookie,
  getClientIp,
  requireAuth,
  writeAuditLog,
} from '@/lib/auth';
import { hashPassword, verifyPassword } from '@/lib/crypto';
import { prisma } from '@/lib/db';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, '請輸入目前密碼').max(128),
    newPassword: z.string().min(1, '請輸入新密碼').max(128),
  })
  .strict();

/**
 * POST /api/v1/settings/change-password
 * 變更使用者密碼：驗證舊密碼、檢查新密碼強度，成功後於同一交易內吊銷該使用者所有裝置之 Refresh Tokens。
 */
export async function POST(request: Request) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));
  const ipAddress = getClientIp(request);

  try {
    const auth = await requireAuth(request);
    const rawBody: unknown = await request.json();
    const input = changePasswordSchema.parse(rawBody);

    assertStrongPassword(input.newPassword);

    const user = await prisma.user.findUnique({
      where: { id: auth.userId },
      select: { id: true, passwordHash: true, tenantId: true, role: true },
    });

    if (!user) {
      throw new AppError('UNAUTHORIZED', '找不到對應的使用者帳號。');
    }

    const currentValid = await verifyPassword(user.passwordHash, input.currentPassword);
    if (!currentValid) {
      throw new AppError('INVALID_CURRENT_PASSWORD', '目前密碼不正確。');
    }

    const newHash = await hashPassword(input.newPassword);
    const now = new Date();

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash: newHash },
      });

      await tx.refreshToken.updateMany({
        where: {
          userId: user.id,
          revokedAt: null,
        },
        data: {
          revokedAt: now,
        },
      });
    });

    await writeAuditLog({
      tenantId: user.tenantId,
      actorUserId: user.id,
      actorRole: user.role,
      action: 'PASSWORD_CHANGED',
      resourceType: 'USER',
      resourceId: user.id,
      severity: 'INFO',
      ipAddress,
      requestId,
      httpMethod: 'POST',
      endpoint: '/api/v1/settings/change-password',
      userAgent: request.headers.get('user-agent'),
      metadata: {
        revokedAllSessions: true,
      },
    });

    const responseData: ChangePasswordResponse = { changed: true };
    return jsonSuccess(responseData, {
      status: 200,
      requestId,
      headers: {
        'Set-Cookie': buildClearRefreshTokenCookie(),
      },
    });
  } catch (err) {
    return jsonError(err, { requestId });
  }
}
