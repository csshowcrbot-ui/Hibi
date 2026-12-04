import type { RefreshTokenResponse, UserRole } from '@contracts/types/api';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
  buildClearRefreshTokenCookie,
  buildRefreshTokenCookie,
  extractRefreshTokenFromRequest,
  getClientIp,
  signAccessToken,
  writeAuditLog,
} from '@/lib/auth';
import { generateSecureToken, sha256Hex } from '@/lib/crypto';
import { prisma } from '@/lib/db';
import { AppError, generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';

/**
 * POST /api/v1/auth/refresh
 * Refresh Token Rotation（RTR）與重放攻擊偵測：
 * - 每次換發立即作廢舊 Token 並簽發新 Token。
 * - 若偵測到已作廢 Token 遭到重複使用，立即吊銷該使用者全部 Active Sessions 並記錄 CRITICAL 審計日誌。
 */
export async function POST(request: Request) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));
  const ipAddress = getClientIp(request);

  try {
    const rawRefreshToken = extractRefreshTokenFromRequest(request);
    if (!rawRefreshToken) {
      throw new AppError('TOKEN_INVALID_OR_REPLAYED', '登入憑證無效或已過期，請重新登入。');
    }

    const tokenHash = sha256Hex(rawRefreshToken);
    const existing = await prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: {
        user: true,
      },
    });

    if (!existing) {
      return jsonError(
        new AppError('TOKEN_INVALID_OR_REPLAYED', '登入憑證無效或已過期，請重新登入。'),
        {
          requestId,
          headers: { 'Set-Cookie': buildClearRefreshTokenCookie() },
        },
      );
    }

    const now = new Date();

    // 重放攻擊偵測：已作廢的 Refresh Token 再次被使用
    if (existing.revokedAt !== null) {
      await prisma.refreshToken.updateMany({
        where: {
          userId: existing.userId,
          revokedAt: null,
        },
        data: {
          revokedAt: now,
        },
      });

      await writeAuditLog({
        tenantId: existing.user.tenantId,
        actorUserId: existing.userId,
        actorRole: existing.user.role,
        action: 'RTR_REPLAY_DETECTED',
        status: 'DENIED',
        resourceType: 'REFRESH_TOKEN',
        resourceId: existing.id,
        severity: 'CRITICAL',
        ipAddress,
        requestId,
        httpMethod: 'POST',
        endpoint: '/api/v1/auth/refresh',
        userAgent: request.headers.get('user-agent'),
        metadata: {
          familyId: existing.familyId,
          revokedAllSessions: true,
        },
      });

      return jsonError(
        new AppError('TOKEN_INVALID_OR_REPLAYED', '偵測到異常憑證重用，已基於安全考量登出所有裝置。'),
        {
          requestId,
          headers: { 'Set-Cookie': buildClearRefreshTokenCookie() },
        },
      );
    }

    if (existing.expiresAt <= now || existing.user.isSuspended) {
      await prisma.refreshToken.update({
        where: { id: existing.id },
        data: { revokedAt: now },
      });

      return jsonError(
        new AppError('TOKEN_INVALID_OR_REPLAYED', '登入憑證已過期，請重新登入。'),
        {
          requestId,
          headers: { 'Set-Cookie': buildClearRefreshTokenCookie() },
        },
      );
    }

    // 正常輪換：於同一交易內建立新 Token 並標記舊 Token 作廢
    const nextRefreshToken = generateSecureToken(32);
    const nextTokenHash = sha256Hex(nextRefreshToken);
    const nextExpiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_SECONDS * 1000);

    await prisma.$transaction(async (tx) => {
      const replacement = await tx.refreshToken.create({
        data: {
          userId: existing.userId,
          familyId: existing.familyId,
          tokenHash: nextTokenHash,
          expiresAt: nextExpiresAt,
        },
      });

      await tx.refreshToken.update({
        where: { id: existing.id },
        data: {
          revokedAt: now,
          replacedById: replacement.id,
        },
      });
    });

    const accessToken = await signAccessToken({
      userId: existing.user.id,
      tenantId: existing.user.tenantId,
      role: existing.user.role as UserRole,
      emailVerified: existing.user.emailVerifiedAt !== null,
    });

    const responseData: RefreshTokenResponse = {
      accessToken,
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    };

    return jsonSuccess(responseData, {
      status: 200,
      requestId,
      headers: {
        'Set-Cookie': buildRefreshTokenCookie(nextRefreshToken),
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return jsonError(err, { requestId });
  }
}
