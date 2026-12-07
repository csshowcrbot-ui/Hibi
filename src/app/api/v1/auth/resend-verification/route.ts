import type { ResendVerificationResponse } from '@contracts/types/api';
import { EMAIL_VERIFY_TTL_MS, requireAuth } from '@/lib/auth';
import { generateSecureToken, sha256Hex } from '@/lib/crypto';
import { prisma } from '@/lib/db';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';
import { sendVerificationEmail } from '@/lib/mail';
import { getRedis } from '@/lib/redis';

const RESEND_COOLDOWN_SECONDS = 60;

/**
 * POST /api/v1/auth/resend-verification
 * 重新產生並寄發 Email 驗證信（強制 60 秒冷卻防濫用）。
 */
export async function POST(request: Request) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));

  try {
    const auth = await requireAuth(request);
    const redis = getRedis();
    const cooldownKey = `resend_verify:${auth.userId}`;
    const existingTtl = await redis.ttl(cooldownKey);

    if (existingTtl > 0) {
      throw new AppError('COOLDOWN_ACTIVE', '請稍候再重新寄送驗證信。', {
        details: { retryAfterSeconds: existingTtl },
      });
    }

    const user = await prisma.user.findUnique({
      where: { id: auth.userId },
      select: { id: true, email: true, emailVerifiedAt: true },
    });
    if (!user) {
      throw new AppError('UNAUTHORIZED', '找不到對應的使用者帳號。');
    }

    if (user.emailVerifiedAt === null) {
      const verifyToken = generateSecureToken(32);
      await prisma.user.update({
        where: { id: user.id },
        data: {
          emailVerifyTokenHash: sha256Hex(verifyToken),
          emailVerifyExpiresAt: new Date(Date.now() + EMAIL_VERIFY_TTL_MS),
        },
      });

      await sendVerificationEmail({
        toEmail: user.email,
        verifyToken,
        requestId,
      });
    }

    await redis.set(cooldownKey, '1', { ex: RESEND_COOLDOWN_SECONDS });

    const responseData: ResendVerificationResponse = {
      cooldownSeconds: RESEND_COOLDOWN_SECONDS,
    };
    return jsonSuccess(responseData, { status: 200, requestId });
  } catch (err) {
    return jsonError(err, { requestId });
  }
}
