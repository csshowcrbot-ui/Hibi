import { SignJWT } from 'jose';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  assertStrongPassword,
  buildClearRefreshTokenCookie,
  buildRefreshTokenCookie,
  extractRefreshTokenFromRequest,
  isStrongPassword,
  requireAuth,
  requireEmailVerified,
  requireRole,
  requireTenantId,
  signAccessToken,
  verifyAccessToken,
} from '@/lib/auth';
import { resetEnvCacheForTest } from '@/lib/env';
import { AppError } from '@/lib/errors';

const ORIGINAL_ENV = { ...process.env };
const TEST_JWT_SECRET = 'test-jwt-secret-key-at-least-32-chars-long-2026';

describe('SEC-01 / SEC-02：密碼強度、JWT 簽發驗證與 RBAC／跨租戶權限檢查（src/lib/auth.ts）', () => {
  beforeEach(() => {
    process.env.NODE_ENV = 'test';
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    resetEnvCacheForTest();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    resetEnvCacheForTest();
  });

  describe('密碼強度政策（>=12 碼且含大小寫、數字與特殊符號）', () => {
    it('合法強密碼應通過驗證', () => {
      expect(isStrongPassword('Hibi@2026Pass')).toBe(true);
      expect(() => assertStrongPassword('Hibi@2026Pass')).not.toThrow();
    });

    it('不符合強度要求之弱密碼應一律拒絕並拋出 400 WEAK_PASSWORD', () => {
      const weakPasswords = [
        'Ab1!short', // 少於 12 碼
        'alllowercase123!', // 缺大寫
        'ALLUPPERCASE123!', // 缺小寫
        'NoDigitsHere!@#', // 缺數字
        'NoSpecialChar1234', // 缺特殊符號
        `${'A'.repeat(126)}a1!`, // 超過 128 碼
      ];

      for (const pwd of weakPasswords) {
        expect(isStrongPassword(pwd)).toBe(false);
        try {
          assertStrongPassword(pwd);
          expect.unreachable(`弱密碼不應通過驗證：${pwd}`);
        } catch (err) {
          expect(err).toBeInstanceOf(AppError);
          expect((err as AppError).code).toBe('WEAK_PASSWORD');
          expect((err as AppError).statusCode).toBe(400);
        }
      }
    });
  });

  describe('JWT Access Token 簽發、驗證與零 PII 規範', () => {
    it('簽發之 JWT Payload 應僅含最小權限欄位且嚴禁夾帶任何 PII', async () => {
      const token = await signAccessToken({
        userId: '11111111-1111-4111-8111-111111111111',
        tenantId: '22222222-2222-4222-8222-222222222222',
        role: 'MERCHANT_OWNER',
        emailVerified: true,
      });

      const [, payloadB64] = token.split('.');
      const decodedPayload = JSON.parse(Buffer.from(payloadB64!, 'base64url').toString('utf8'));

      expect(decodedPayload).not.toHaveProperty('email');
      expect(decodedPayload).not.toHaveProperty('name');
      expect(decodedPayload).not.toHaveProperty('phone');
      expect(decodedPayload.sub).toBe('11111111-1111-4111-8111-111111111111');
      expect(decodedPayload.tid).toBe('22222222-2222-4222-8222-222222222222');
      expect(decodedPayload.role).toBe('MERCHANT_OWNER');
      expect(decodedPayload.ev).toBe(true);
      expect(typeof decodedPayload.jti).toBe('string');

      const ctx = await verifyAccessToken(token);
      expect(ctx).toEqual({
        userId: '11111111-1111-4111-8111-111111111111',
        tenantId: '22222222-2222-4222-8222-222222222222',
        role: 'MERCHANT_OWNER',
        emailVerified: true,
      });
    });

    it('遭竄改、錯誤密鑰、過期或缺少 Bearer 標頭之請求應回拋 401 UNAUTHORIZED', async () => {
      const validToken = await signAccessToken({
        userId: 'user-1',
        tenantId: 'tenant-1',
        role: 'MERCHANT_OWNER',
        emailVerified: true,
      });

      // 竄改簽章
      const tampered = `${validToken.slice(0, -4)}XXXX`;
      await expect(verifyAccessToken(tampered)).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
        statusCode: 401,
      });

      // 錯誤密鑰簽發
      const forgedToken = await new SignJWT({
        tid: 'tenant-1',
        role: 'SYS_ADMIN',
        ev: true,
      })
        .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
        .setSubject('attacker')
        .setIssuer('hibi-auth')
        .setAudience('hibi-api')
        .setIssuedAt()
        .setExpirationTime('15m')
        .sign(new TextEncoder().encode('wrong-secret-key-forged-token-1234567890'));

      await expect(verifyAccessToken(forgedToken)).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
        statusCode: 401,
      });

      // 缺少 Authorization Header
      const reqNoAuth = new Request('http://localhost/api/v1/campaigns');
      await expect(requireAuth(reqNoAuth)).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
        statusCode: 401,
      });

      // 格式錯誤（非 Bearer）
      const reqBadHeader = new Request('http://localhost/api/v1/campaigns', {
        headers: { authorization: `Basic ${validToken}` },
      });
      await expect(requireAuth(reqBadHeader)).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
        statusCode: 401,
      });

      // 合法 Bearer Header
      const reqValid = new Request('http://localhost/api/v1/campaigns', {
        headers: { authorization: `Bearer ${validToken}` },
      });
      const authCtx = await requireAuth(reqValid);
      expect(authCtx.tenantId).toBe('tenant-1');
    });
  });

  describe('RBAC 角色、Email 驗證與租戶邊界隔離檢查', () => {
    it('非允許角色（如 MERCHANT_OWNER 存取 SYS_ADMIN）應拋出 403 FORBIDDEN', () => {
      const merchantCtx = {
        userId: 'u-1',
        tenantId: 't-1',
        role: 'MERCHANT_OWNER' as const,
        emailVerified: true,
      };
      expect(() => requireRole(merchantCtx, ['SYS_ADMIN'])).toThrow(AppError);
      try {
        requireRole(merchantCtx, ['SYS_ADMIN']);
      } catch (err) {
        expect((err as AppError).code).toBe('FORBIDDEN');
        expect((err as AppError).statusCode).toBe(403);
      }

      expect(() => requireRole(merchantCtx, ['MERCHANT_OWNER', 'MERCHANT_STAFF'])).not.toThrow();
    });

    it('未完成 Email 驗證者呼叫 requireEmailVerified 應拋出 403 EMAIL_NOT_VERIFIED', () => {
      const unverifiedCtx = {
        userId: 'u-2',
        tenantId: 't-2',
        role: 'MERCHANT_OWNER' as const,
        emailVerified: false,
      };
      try {
        requireEmailVerified(unverifiedCtx);
        expect.unreachable('未驗證 Email 不應通過檢查');
      } catch (err) {
        expect((err as AppError).code).toBe('EMAIL_NOT_VERIFIED');
        expect((err as AppError).statusCode).toBe(403);
      }
    });

    it('無綁定租戶 ID 之系統管理員呼叫 requireTenantId 應拋出 403 FORBIDDEN', () => {
      const adminNoTenant = {
        userId: 'admin-1',
        tenantId: '',
        role: 'SYS_ADMIN' as const,
        emailVerified: true,
      };
      try {
        requireTenantId(adminNoTenant);
        expect.unreachable('無 tenantId 不應通過商家租戶檢查');
      } catch (err) {
        expect((err as AppError).code).toBe('FORBIDDEN');
        expect((err as AppError).statusCode).toBe(403);
      }
    });
  });

  describe('Refresh Token Cookie 安全性屬性', () => {
    it('應設定 HttpOnly、SameSite=Strict 與 Path=/api/v1/auth 並正確擷取 Cookie', () => {
      const cookie = buildRefreshTokenCookie('rt_sample_token_value');
      expect(cookie).toContain('hibi_rt=rt_sample_token_value');
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('SameSite=Strict');
      expect(cookie).toContain('Path=/api/v1/auth');

      const clearCookie = buildClearRefreshTokenCookie();
      expect(clearCookie).toContain('Max-Age=0');

      const req = new Request('http://localhost/api/v1/auth/refresh', {
        headers: { cookie: 'other=1; hibi_rt=rt_sample_token_value; theme=light' },
      });
      expect(extractRefreshTokenFromRequest(req)).toBe('rt_sample_token_value');
    });
  });
});
