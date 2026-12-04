import crypto from 'node:crypto';
import { z } from 'zod';
import type { LoginResponse, UserRole } from '@contracts/types/api';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
  buildRefreshTokenCookie,
  getClientIp,
  signAccessToken,
  writeAuditLog,
} from '@/lib/auth';
import { generateSecureToken, sha256Hex, verifyPassword } from '@/lib/crypto';
import { prisma } from '@/lib/db';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';
import {
  assertLoginNotLocked,
  clearLoginFailures,
  recordLoginFailure,
} from '@/lib/rate-limit';

const loginBodySchema = z
  .object({
    email: z.string().trim().email('請輸入有效的電子郵件地址').max(254),
    password: z.string().min(1, '請輸入密碼').max(128),
  })
  .strict();

/**
 * POST /api/v1/auth/login
 * 帳號登入：含 5 次失敗鎖定 30 分鐘、統一錯誤訊息防枚舉、簽發 15m JWT 與 7d HttpOnly Refresh Cookie。
 */
export async function POST(request: Request) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));
  const ipAddress = getClientIp(request);

  try {
    const rawBody: unknown = await request.json();
    const input = loginBodySchema.parse(rawBody);
    const emailLower = input.email.toLowerCase();

    await assertLoginNotLocked(emailLower, ipAddress);

    const user = await prisma.user.findUnique({
      where: { email: emailLower },
      include: {
        tenant: {
          select: {
            onboardingCompletedAt: true,
          },
        },
      },
    });

    const passwordValid = user ? await verifyPassword(user.passwordHash, input.password) : false;

    if (!user || !passwordValid || user.isSuspended) {
      const failure = await recordLoginFailure(emailLower, ipAddress);

      await writeAuditLog({
        tenantId: user?.tenantId ?? null,
        actorUserId: user?.id ?? null,
        actorRole: user?.role ?? 'PUBLIC_BUYER',
        action: failure.locked ? 'ACCOUNT_LOCKED' : 'LOGIN_FAILED',
        status: 'FAILURE',
        resourceType: 'USER',
        resourceId: user?.id ?? null,
        severity: failure.locked ? 'WARN' : 'INFO',
        ipAddress,
        requestId,
        httpMethod: 'POST',
        endpoint: '/api/v1/auth/login',
        userAgent: request.headers.get('user-agent'),
        metadata: {
          locked: failure.locked,
          suspended: user?.isSuspended ?? false,
        },
      });

      if (failure.locked) {
        throw new AppError(
          'ACCOUNT_LOCKED',
          '連續登入失敗次數過多，帳號已鎖定 30 分鐘，請稍後再試。',
          { details: { retryAfterSeconds: failure.retryAfterSeconds } },
        );
      }

      // 統一回應訊息，嚴禁透露 Email 不存在或密碼錯誤
      throw new AppError('INVALID_CREDENTIALS', '電子郵件或密碼不正確。');
    }

    await clearLoginFailures(emailLower);

    const role = user.role as UserRole;
    const emailVerified = user.emailVerifiedAt !== null;
    const accessToken = await signAccessToken({
      userId: user.id,
      tenantId: user.tenantId,
      role,
      emailVerified,
    });

    const refreshToken = generateSecureToken(32);
    const refreshTokenHash = sha256Hex(refreshToken);
    const familyId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000);

    await prisma.refreshToken.create({
      data: {
        userId: user.id,
        familyId,
        tokenHash: refreshTokenHash,
        expiresAt,
      },
    });

    await writeAuditLog({
      tenantId: user.tenantId,
      actorUserId: user.id,
      actorRole: role,
      action: 'LOGIN_SUCCESS',
      resourceType: 'USER',
      resourceId: user.id,
      severity: 'INFO',
      ipAddress,
      requestId,
      httpMethod: 'POST',
      endpoint: '/api/v1/auth/login',
      userAgent: request.headers.get('user-agent'),
    });

    const responseData: LoginResponse = {
      accessToken,
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      user: {
        id: user.id,
        role,
        tenantId: user.tenantId,
        emailVerified,
        onboardingCompleted: user.tenant?.onboardingCompletedAt !== null,
      },
    };

    return jsonSuccess(responseData, {
      status: 200,
      requestId,
      headers: {
        'Set-Cookie': buildRefreshTokenCookie(refreshToken),
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return jsonError(err, { requestId });
  }
}
