import { z } from 'zod';
import type { VerifyEmailResponse } from '@contracts/types/api';
import { getClientIp, writeAuditLog } from '@/lib/auth';
import { sha256Hex } from '@/lib/crypto';
import { prisma } from '@/lib/db';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';

const verifyEmailSchema = z
  .object({
    token: z.string().trim().min(16, '驗證碼格式無效').max(256),
  })
  .strict();

/**
 * POST /api/v1/auth/verify-email
 * 使用 Email 驗證碼完成帳號驗證（單次有效、24 小時過期）。
 */
export async function POST(request: Request) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));
  const ipAddress = getClientIp(request);

  try {
    const rawBody: unknown = await request.json();
    const input = verifyEmailSchema.parse(rawBody);
    const tokenHash = sha256Hex(input.token);
    const now = new Date();

    const user = await prisma.user.findFirst({
      where: {
        emailVerifyTokenHash: tokenHash,
      },
      select: {
        id: true,
        tenantId: true,
        role: true,
        emailVerifyExpiresAt: true,
      },
    });

    if (!user || !user.emailVerifyExpiresAt || user.emailVerifyExpiresAt <= now) {
      throw new AppError('VERIFY_TOKEN_EXPIRED', '驗證連結無效或已過期，請重新寄送驗證信。');
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        emailVerifiedAt: now,
        emailVerifyTokenHash: null,
        emailVerifyExpiresAt: null,
      },
    });

    await writeAuditLog({
      tenantId: user.tenantId,
      actorUserId: user.id,
      actorRole: user.role,
      action: 'EMAIL_VERIFIED',
      resourceType: 'USER',
      resourceId: user.id,
      severity: 'INFO',
      ipAddress,
      requestId,
      httpMethod: 'POST',
      endpoint: '/api/v1/auth/verify-email',
      userAgent: request.headers.get('user-agent'),
    });

    const responseData: VerifyEmailResponse = {
      emailVerified: true,
    };
    return jsonSuccess(responseData, { status: 200, requestId });
  } catch (err) {
    return jsonError(err, { requestId });
  }
}
