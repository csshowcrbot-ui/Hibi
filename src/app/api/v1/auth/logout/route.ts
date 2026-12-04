import {
  buildClearRefreshTokenCookie,
  extractRefreshTokenFromRequest,
  getClientIp,
  writeAuditLog,
} from '@/lib/auth';
import { sha256Hex } from '@/lib/crypto';
import { prisma } from '@/lib/db';
import { generateRequestId, jsonError, jsonSuccess } from '@/lib/errors';

/**
 * POST /api/v1/auth/logout
 * 登出目前工作階段：撤銷當前 Refresh Token 並清除 HttpOnly Cookie。
 */
export async function POST(request: Request) {
  const requestId = generateRequestId(request.headers.get('x-request-id'));
  const ipAddress = getClientIp(request);

  try {
    const rawRefreshToken = extractRefreshTokenFromRequest(request);
    if (rawRefreshToken) {
      const tokenHash = sha256Hex(rawRefreshToken);
      const existing = await prisma.refreshToken.findUnique({
        where: { tokenHash },
        include: {
          user: {
            select: { id: true, tenantId: true, role: true },
          },
        },
      });

      if (existing && existing.revokedAt === null) {
        await prisma.refreshToken.update({
          where: { id: existing.id },
          data: { revokedAt: new Date() },
        });

        await writeAuditLog({
          tenantId: existing.user.tenantId,
          actorUserId: existing.user.id,
          actorRole: existing.user.role,
          action: 'LOGOUT',
          resourceType: 'REFRESH_TOKEN',
          resourceId: existing.id,
          severity: 'INFO',
          ipAddress,
          requestId,
          httpMethod: 'POST',
          endpoint: '/api/v1/auth/logout',
          userAgent: request.headers.get('user-agent'),
        });
      }
    }

    return jsonSuccess(
      { loggedOut: true },
      {
        status: 200,
        requestId,
        headers: {
          'Set-Cookie': buildClearRefreshTokenCookie(),
          'Cache-Control': 'no-store',
        },
      },
    );
  } catch (err) {
    return jsonError(err, { requestId });
  }
}
