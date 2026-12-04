import crypto from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import type { Prisma } from '@prisma/client';
import type { AuditSeverity, UserRole } from '@contracts/types/api';
import { prisma } from './db';
import { getEnv } from './env';
import { AppError } from './errors';
import { logger } from './logger';

export const ACCESS_TOKEN_TTL_SECONDS = 900 as const; // 15 分鐘
export const REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 天
export const REFRESH_COOKIE_NAME = 'hibi_rt';
export const EMAIL_VERIFY_TTL_MS = 24 * 60 * 60 * 1000; // 24 小時

const JWT_ISSUER = 'hibi-auth';
const JWT_AUDIENCE = 'hibi-api';

export interface AuthContext {
  userId: string;
  tenantId: string;
  role: UserRole;
  emailVerified: boolean;
}

export interface SignAccessTokenInput {
  userId: string;
  tenantId: string | null;
  role: UserRole;
  emailVerified: boolean;
}

function getJwtSecretBytes(): Uint8Array {
  return new TextEncoder().encode(getEnv().JWT_SECRET);
}

/**
 * 簽發 15 分鐘 Access Token（HS256）
 * 資安紅線：Payload 僅包含 sub / tid / role / ev / jti，嚴禁夾帶 Email、姓名、手機等任何 PII。
 */
export async function signAccessToken(input: SignAccessTokenInput): Promise<string> {
  const jti = crypto.randomUUID();
  return new SignJWT({
    tid: input.tenantId ?? '',
    role: input.role,
    ev: input.emailVerified,
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(input.userId)
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setJti(jti)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(getJwtSecretBytes());
}

/**
 * 驗證 Access Token 並回傳 AuthContext
 */
export async function verifyAccessToken(token: string): Promise<AuthContext> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecretBytes(), {
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      algorithms: ['HS256'],
    });

    const userId = payload.sub;
    const rawRole = payload.role;
    const rawTid = payload.tid;
    const rawEv = payload.ev;

    if (
      typeof userId !== 'string' ||
      userId.length === 0 ||
      (rawRole !== 'SYS_ADMIN' && rawRole !== 'MERCHANT_OWNER' && rawRole !== 'MERCHANT_STAFF') ||
      typeof rawTid !== 'string' ||
      typeof rawEv !== 'boolean'
    ) {
      throw new AppError('UNAUTHORIZED', '存取憑證內容無效，請重新登入。');
    }

    return {
      userId,
      tenantId: rawTid,
      role: rawRole,
      emailVerified: rawEv,
    };
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    throw new AppError('UNAUTHORIZED', '存取憑證無效或已過期，請重新登入。', { cause: err });
  }
}

/**
 * 從 HTTP Request 的 Authorization: Bearer <jwt> 驗證並取得登入身分
 */
export async function requireAuth(req: Request): Promise<AuthContext> {
  const authHeader = req.headers.get('authorization');
  if (!authHeader) {
    throw new AppError('UNAUTHORIZED', '缺少驗證標頭，請先登入。');
  }

  const parts = authHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0]?.toLowerCase() !== 'bearer' || !parts[1]) {
    throw new AppError('UNAUTHORIZED', '驗證標頭格式不正確。');
  }

  return verifyAccessToken(parts[1]);
}

/**
 * 驗證使用者角色是否在允許清單內（RBAC）
 */
export function requireRole(ctx: AuthContext, allowedRoles: AuthContext['role'][]): void {
  if (!allowedRoles.includes(ctx.role)) {
    throw new AppError('FORBIDDEN', '您目前的角色權限無法執行此操作。');
  }
}

/**
 * 驗證使用者已完成 Email 認證
 */
export function requireEmailVerified(ctx: AuthContext): void {
  if (!ctx.emailVerified) {
    throw new AppError('EMAIL_NOT_VERIFIED', '請先完成電子郵件驗證後再使用此功能。');
  }
}

/**
 * 確保當前登入者具備有效租戶 ID（防範 SYS_ADMIN 或異常憑證誤入商家租戶查詢）
 */
export function requireTenantId(ctx: AuthContext): string {
  if (!ctx.tenantId) {
    throw new AppError('FORBIDDEN', '此操作僅限綁定商家的帳號使用。');
  }
  return ctx.tenantId;
}

/**
 * 檢查密碼強度（對齊 docs/SDD_SECURITY.md §2.1）
 * 條件：長度 12–128 字元，且必須同時包含大寫、小寫、數字與特殊符號。
 */
export function isStrongPassword(password: string): boolean {
  if (password.length < 12 || password.length > 128) {
    return false;
  }
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasDigit = /[0-9]/.test(password);
  const hasSpecial = /[^A-Za-z0-9]/.test(password);
  return hasUpper && hasLower && hasDigit && hasSpecial;
}

/**
 * 強制驗證密碼強度，不符即拋出 400 WEAK_PASSWORD
 */
export function assertStrongPassword(password: string): void {
  if (!isStrongPassword(password)) {
    throw new AppError(
      'WEAK_PASSWORD',
      '密碼長度須介於 12 至 128 字元，且同時包含大寫英文字母、小寫英文字母、數字與特殊符號。',
    );
  }
}

/**
 * 從 Request 擷取客戶端來源 IP（支援反向代理標頭）
 */
export function getClientIp(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) {
      return first.slice(0, 64);
    }
  }
  const realIp = req.headers.get('x-real-ip')?.trim();
  if (realIp) {
    return realIp.slice(0, 64);
  }
  return '127.0.0.1';
}

/**
 * 從 Cookie 標頭擷取 Refresh Token（hibi_rt）
 */
export function extractRefreshTokenFromRequest(req: Request): string | null {
  const cookieHeader = req.headers.get('cookie');
  if (!cookieHeader) {
    return null;
  }

  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const eqIndex = pair.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const name = pair.slice(0, eqIndex).trim();
    if (name === REFRESH_COOKIE_NAME) {
      const value = pair.slice(eqIndex + 1).trim();
      return value ? decodeURIComponent(value) : null;
    }
  }
  return null;
}

/**
 * 組合安全的 Refresh Token Set-Cookie 字串
 * 屬性：HttpOnly; Secure (production); SameSite=Strict; Path=/api/v1/auth; Max-Age=604800
 */
export function buildRefreshTokenCookie(token: string): string {
  const isProd = process.env.NODE_ENV === 'production';
  const segments = [
    `${REFRESH_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/api/v1/auth',
    `Max-Age=${REFRESH_TOKEN_TTL_SECONDS}`,
  ];
  if (isProd) {
    segments.push('Secure');
  }
  return segments.join('; ');
}

/**
 * 組合清除 Refresh Token Cookie 的 Set-Cookie 字串
 */
export function buildClearRefreshTokenCookie(): string {
  const isProd = process.env.NODE_ENV === 'production';
  const segments = [
    `${REFRESH_COOKIE_NAME}=`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/api/v1/auth',
    'Max-Age=0',
  ];
  if (isProd) {
    segments.push('Secure');
  }
  return segments.join('; ');
}

export interface WriteAuditLogParams {
  tenantId?: string | null;
  actorUserId?: string | null;
  actorRole: string;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  severity: AuditSeverity;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
  status?: 'SUCCESS' | 'FAILURE' | 'DENIED';
  requestId?: string | null;
  httpMethod?: string | null;
  endpoint?: string | null;
  userAgent?: string | null;
}

/**
 * 寫入不可竄改系統與資安審計日誌（audit_logs，Append-Only）
 * 嚴禁於 metadata 傳入明文密碼、Token 或買家原始 PII。
 */
export async function writeAuditLog(params: WriteAuditLogParams): Promise<void> {
  const allowedActorRoles = new Set([
    'MERCHANT_OWNER',
    'MERCHANT_STAFF',
    'SYS_ADMIN',
    'SYSTEM',
    'PUBLIC_BUYER',
  ]);
  const normalizedRole = allowedActorRoles.has(params.actorRole) ? params.actorRole : 'SYSTEM';

  const contextJson: Prisma.InputJsonObject = {
    source_ip: params.ipAddress ?? 'unknown',
    user_agent: params.userAgent ?? null,
    request_id: params.requestId ?? null,
    http_method: params.httpMethod ?? null,
    endpoint: params.endpoint ?? null,
  };

  const detailsJson = (params.metadata ?? {}) as Prisma.InputJsonObject;

  try {
    await prisma.auditLog.create({
      data: {
        tenantId: params.tenantId || null,
        actorUserId: params.actorUserId || null,
        actorRole: normalizedRole,
        severity: params.severity,
        action: params.action.slice(0, 64),
        status: params.status ?? 'SUCCESS',
        resourceType: params.resourceType.slice(0, 32),
        resourceId: params.resourceId ? params.resourceId.slice(0, 64) : null,
        contextJson,
        detailsJson,
      },
    });
  } catch (err) {
    // 審計寫入異常時記錄至結構化日誌，避免掩蓋原始業務或資安回應
    logger.error(
      {
        err,
        auditAction: params.action,
        resourceType: params.resourceType,
      },
      '寫入 audit_logs 資料表失敗',
    );
  }
}
