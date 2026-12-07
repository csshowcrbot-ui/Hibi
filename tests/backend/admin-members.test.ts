import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { signAccessToken } from '@/lib/auth';
import { resetEnvCacheForTest } from '@/lib/env';

const prismaMock = vi.hoisted(() => ({
  user: {
    count: vi.fn(),
    findMany: vi.fn(),
    findUnique: vi.fn(),
    update: vi.fn(),
  },
  tenant: {
    count: vi.fn(),
    findUnique: vi.fn(),
    update: vi.fn(),
  },
  subscription: {
    groupBy: vi.fn(),
  },
  refreshToken: {
    updateMany: vi.fn(),
  },
  quotaBalance: {
    findUnique: vi.fn(),
    update: vi.fn(),
  },
  quotaLedger: {
    create: vi.fn(),
  },
  auditLog: {
    create: vi.fn(),
  },
  $transaction: vi.fn(),
}));

vi.mock('@/lib/db', () => ({
  prisma: prismaMock,
}));

import { GET as getAdminMembers } from '@/app/api/v1/admin/members/route';
import { PATCH as patchMemberStatus } from '@/app/api/v1/admin/members/[id]/status/route';
import { POST as postVerifyMemberEmail } from '@/app/api/v1/admin/members/[id]/verify-email/route';
import { POST as postAdjustMemberQuota } from '@/app/api/v1/admin/members/[id]/quota/route';
import { POST as postUnthrottleMember } from '@/app/api/v1/admin/members/[id]/unthrottle/route';

const ORIGINAL_ENV = { ...process.env };
const TEST_JWT_SECRET = 'test-jwt-secret-admin-members-suite-32-chars-2026';

const ADMIN_USER_ID = '99999999-9999-4999-8999-999999999999';
const OTHER_ADMIN_USER_ID = '88888888-8888-4888-8888-888888888888';
const MEMBER_USER_ID = '11111111-1111-4111-8111-111111111111';
const TENANT_ID = '22222222-2222-4222-8222-222222222222';

async function createToken(role: 'SYS_ADMIN' | 'MERCHANT_OWNER' | 'MERCHANT_STAFF', userId = ADMIN_USER_ID) {
  return signAccessToken({
    userId,
    tenantId: role === 'SYS_ADMIN' ? null : TENANT_ID,
    role,
    emailVerified: true,
  });
}

describe('Group I：SYS_ADMIN 會員狀態檢視與管理台 API 測試', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NODE_ENV = 'test';
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    resetEnvCacheForTest();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    resetEnvCacheForTest();
  });

  describe('權限控制（RBAC）', () => {
    it('未提供 Authorization Header 時，存取會員管理端點應回傳 401 UNAUTHORIZED', async () => {
      const req = new Request('http://localhost/api/v1/admin/members', { method: 'GET' });
      const res = await getAdminMembers(req);
      expect(res.status).toBe(401);
      const json = (await res.json()) as { error: { code: string } };
      expect(json.error.code).toBe('UNAUTHORIZED');
    });

    it('非 SYS_ADMIN（MERCHANT_OWNER / MERCHANT_STAFF）存取所有會員管理端點一律回 403 FORBIDDEN', async () => {
      for (const role of ['MERCHANT_OWNER', 'MERCHANT_STAFF'] as const) {
        const token = await createToken(role, MEMBER_USER_ID);
        const headers = {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        };

        const listRes = await getAdminMembers(
          new Request('http://localhost/api/v1/admin/members', { method: 'GET', headers }),
        );
        expect(listRes.status).toBe(403);
        expect(((await listRes.json()) as { error: { code: string } }).error.code).toBe('FORBIDDEN');

        const statusRes = await patchMemberStatus(
          new Request(`http://localhost/api/v1/admin/members/${MEMBER_USER_ID}/status`, {
            method: 'PATCH',
            headers,
            body: JSON.stringify({
              isSuspended: true,
              confirmKeyword: 'CONFIRM',
              reason: '非管理員嘗試越權停權',
            }),
          }),
          { params: Promise.resolve({ id: MEMBER_USER_ID }) },
        );
        expect(statusRes.status).toBe(403);

        const verifyRes = await postVerifyMemberEmail(
          new Request(`http://localhost/api/v1/admin/members/${MEMBER_USER_ID}/verify-email`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              confirmKeyword: 'CONFIRM',
              reason: '非管理員嘗試越權驗證信箱',
            }),
          }),
          { params: Promise.resolve({ id: MEMBER_USER_ID }) },
        );
        expect(verifyRes.status).toBe(403);

        const quotaRes = await postAdjustMemberQuota(
          new Request(`http://localhost/api/v1/admin/members/${TENANT_ID}/quota`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              delta: 10,
              confirmKeyword: 'CONFIRM',
              reason: '非管理員嘗試越權補償點數',
            }),
          }),
          { params: Promise.resolve({ id: TENANT_ID }) },
        );
        expect(quotaRes.status).toBe(403);

        const unthrottleRes = await postUnthrottleMember(
          new Request(`http://localhost/api/v1/admin/members/${TENANT_ID}/unthrottle`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              confirmKeyword: 'CONFIRM',
              reason: '非管理員嘗試越權解除限流',
            }),
          }),
          { params: Promise.resolve({ id: TENANT_ID }) },
        );
        expect(unthrottleRes.status).toBe(403);
      }
    });
  });

  describe('GET /api/v1/admin/members（列表查詢、篩選與零 PII 隔離）', () => {
    it('SYS_ADMIN 查詢會員列表應回傳全站 summary、分頁 meta 與正確轉換之會員資料，且不查詢 PII 或網銀資訊', async () => {
      const adminToken = await createToken('SYS_ADMIN');
      const futureThrottle = new Date(Date.now() + 60 * 60 * 1000);
      const createdAt = new Date('2026-12-01T08:00:00.000Z');
      const verifiedAt = new Date('2026-12-01T08:05:00.000Z');

      prismaMock.user.count
        .mockResolvedValueOnce(15) // totalUsers
        .mockResolvedValueOnce(12) // verifiedUsers
        .mockResolvedValueOnce(2) // suspendedUsers
        .mockResolvedValueOnce(1); // filteredTotal
      prismaMock.tenant.count.mockResolvedValueOnce(1); // throttledTenants
      prismaMock.subscription.groupBy.mockResolvedValueOnce([
        { planTier: 'FREE', _count: { _all: 9 } },
        { planTier: 'STARTER', _count: { _all: 4 } },
        { planTier: 'PRO', _count: { _all: 2 } },
      ]);
      prismaMock.user.findMany.mockResolvedValueOnce([
        {
          id: MEMBER_USER_ID,
          email: 'shop@hibi.tw',
          role: 'MERCHANT_OWNER',
          emailVerifiedAt: verifiedAt,
          isSuspended: false,
          createdAt,
          tenantId: TENANT_ID,
          tenant: {
            merchantName: '日々選物社',
            onboardingCompletedAt: createdAt,
            aiThrottledUntil: futureThrottle,
            subscription: {
              planTier: 'PRO',
              billingCycle: 'EARLY_BIRD',
              status: 'ACTIVE',
            },
            quotaBalance: {
              planAiRemaining: 45,
              addonAiRemaining: 120,
            },
            _count: {
              campaigns: 3,
              orders: 28,
            },
          },
        },
      ]);

      const req = new Request(
        'http://localhost/api/v1/admin/members?page=2&pageSize=10&q=shop&role=MERCHANT_OWNER&planTier=PRO&status=ACTIVE&emailVerified=VERIFIED',
        {
          method: 'GET',
          headers: { authorization: `Bearer ${adminToken}` },
        },
      );

      const res = await getAdminMembers(req);
      expect(res.status).toBe(200);

      const json = (await res.json()) as {
        data: {
          summary: {
            totalUsers: number;
            verifiedUsers: number;
            unverifiedUsers: number;
            suspendedUsers: number;
            throttledTenants: number;
            planDistribution: { free: number; starter: number; pro: number };
          };
          items: Array<Record<string, unknown>>;
        };
        meta: { pagination: { page: number; pageSize: number; total: number } };
      };

      expect(json.data.summary).toEqual({
        totalUsers: 15,
        verifiedUsers: 12,
        unverifiedUsers: 3,
        suspendedUsers: 2,
        throttledTenants: 1,
        planDistribution: { free: 9, starter: 4, pro: 2 },
      });
      expect(json.meta.pagination).toEqual({ page: 2, pageSize: 10, total: 1 });
      expect(json.data.items).toHaveLength(1);
      expect(json.data.items[0]).toMatchObject({
        userId: MEMBER_USER_ID,
        email: 'shop@hibi.tw',
        role: 'MERCHANT_OWNER',
        emailVerified: true,
        isSuspended: false,
        tenantId: TENANT_ID,
        merchantName: '日々選物社',
        planTier: 'PRO',
        billingCycle: 'EARLY_BIRD',
        subscriptionStatus: 'ACTIVE',
        onboardingCompleted: true,
        isThrottled: true,
        planAiRemaining: 45,
        addonAiRemaining: 120,
        campaignCount: 3,
        orderCount: 28,
      });

      // 驗證篩選與分頁參數正確傳入 Prisma
      const findManyArg = prismaMock.user.findMany.mock.calls[0]?.[0] as {
        skip: number;
        take: number;
        where: { AND: unknown[] };
        select: Record<string, unknown>;
      };
      expect(findManyArg.skip).toBe(10);
      expect(findManyArg.take).toBe(10);
      expect(findManyArg.where.AND).toHaveLength(5);

      // 資安紅線：嚴禁查詢密碼雜湊、賣家網銀或任何買家 PII 欄位
      const serializedSelect = JSON.stringify(findManyArg.select);
      expect(serializedSelect).not.toContain('passwordHash');
      expect(serializedSelect).not.toContain('paymentInstructions');
      expect(serializedSelect).not.toContain('buyerName');
      expect(serializedSelect).not.toContain('buyerPhone');
      expect(serializedSelect).not.toContain('deliveryInfo');
    });

    it('當關鍵字 q 為合法 UUID 時，應同時加入 tenantId 與 userId 精準比對條件', async () => {
      const adminToken = await createToken('SYS_ADMIN');
      prismaMock.user.count.mockResolvedValue(0);
      prismaMock.tenant.count.mockResolvedValueOnce(0);
      prismaMock.subscription.groupBy.mockResolvedValueOnce([]);
      prismaMock.user.findMany.mockResolvedValueOnce([]);

      const req = new Request(`http://localhost/api/v1/admin/members?q=${TENANT_ID}`, {
        method: 'GET',
        headers: { authorization: `Bearer ${adminToken}` },
      });

      const res = await getAdminMembers(req);
      expect(res.status).toBe(200);

      const findManyArg = prismaMock.user.findMany.mock.calls[0]?.[0] as {
        where: { AND: Array<{ OR?: unknown[] }> };
      };
      const orClauses = findManyArg.where.AND[0]?.OR;
      expect(orClauses).toContainEqual({ tenantId: TENANT_ID });
      expect(orClauses).toContainEqual({ id: TENANT_ID });
    });
  });

  describe('PATCH /api/v1/admin/members/[id]/status（停權／復權與防呆保護）', () => {
    it('confirmKeyword 非嚴格大寫 CONFIRM 時，應回傳 400 CONFIRM_KEYWORD_INVALID', async () => {
      const adminToken = await createToken('SYS_ADMIN');
      const req = new Request(`http://localhost/api/v1/admin/members/${MEMBER_USER_ID}/status`, {
        method: 'PATCH',
        headers: {
          authorization: `Bearer ${adminToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          isSuspended: true,
          confirmKeyword: 'confirm',
          reason: '帳號涉嫌異常群發垃圾訊息',
        }),
      });

      const res = await patchMemberStatus(req, {
        params: Promise.resolve({ id: MEMBER_USER_ID }),
      });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
        'CONFIRM_KEYWORD_INVALID',
      );
    });

    it('禁止 SYS_ADMIN 停權當前登入的自己，應回傳 400 VALIDATION_ERROR', async () => {
      const adminToken = await createToken('SYS_ADMIN', ADMIN_USER_ID);
      const req = new Request(`http://localhost/api/v1/admin/members/${ADMIN_USER_ID}/status`, {
        method: 'PATCH',
        headers: {
          authorization: `Bearer ${adminToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          isSuspended: true,
          confirmKeyword: 'CONFIRM',
          reason: '測試停權自己的防護機制',
        }),
      });

      const res = await patchMemberStatus(req, {
        params: Promise.resolve({ id: ADMIN_USER_ID }),
      });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
        'VALIDATION_ERROR',
      );
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    it('禁止停權最後一位啟用中的 SYS_ADMIN，應回傳 400 VALIDATION_ERROR', async () => {
      const adminToken = await createToken('SYS_ADMIN', ADMIN_USER_ID);
      prismaMock.user.findUnique.mockResolvedValueOnce({
        id: OTHER_ADMIN_USER_ID,
        tenantId: null,
        role: 'SYS_ADMIN',
        isSuspended: false,
      });

      prismaMock.$transaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          user: {
            count: vi.fn().mockResolvedValue(1),
            update: vi.fn(),
          },
          refreshToken: { updateMany: vi.fn() },
          auditLog: { create: vi.fn() },
        }),
      );

      const req = new Request(
        `http://localhost/api/v1/admin/members/${OTHER_ADMIN_USER_ID}/status`,
        {
          method: 'PATCH',
          headers: {
            authorization: `Bearer ${adminToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            isSuspended: true,
            confirmKeyword: 'CONFIRM',
            reason: '嘗試停權最後一位系統管理員',
          }),
        },
      );

      const res = await patchMemberStatus(req, {
        params: Promise.resolve({ id: OTHER_ADMIN_USER_ID }),
      });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
        'VALIDATION_ERROR',
      );
    });

    it('停權一般商家帳號時，應原子更新狀態、撤銷所有有效 RefreshToken 並寫入 CRITICAL 審計日誌', async () => {
      const adminToken = await createToken('SYS_ADMIN', ADMIN_USER_ID);
      prismaMock.user.findUnique.mockResolvedValueOnce({
        id: MEMBER_USER_ID,
        tenantId: TENANT_ID,
        role: 'MERCHANT_OWNER',
        isSuspended: false,
      });

      const txUserUpdate = vi.fn().mockResolvedValue({});
      const txRtUpdateMany = vi.fn().mockResolvedValue({ count: 3 });
      const txAuditCreate = vi.fn().mockResolvedValue({ id: 'audit-suspend-1' });

      prismaMock.$transaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          user: { update: txUserUpdate, count: vi.fn() },
          refreshToken: { updateMany: txRtUpdateMany },
          auditLog: { create: txAuditCreate },
        }),
      );

      const req = new Request(`http://localhost/api/v1/admin/members/${MEMBER_USER_ID}/status`, {
        method: 'PATCH',
        headers: {
          authorization: `Bearer ${adminToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          isSuspended: true,
          confirmKeyword: 'CONFIRM',
          reason: '違反服務條款進行惡意刷單操作',
        }),
      });

      const res = await patchMemberStatus(req, {
        params: Promise.resolve({ id: MEMBER_USER_ID }),
      });
      expect(res.status).toBe(200);

      const json = (await res.json()) as {
        data: {
          userId: string;
          isSuspended: boolean;
          revokedSessionCount: number;
          auditEventId: string;
        };
      };
      expect(json.data).toEqual({
        userId: MEMBER_USER_ID,
        isSuspended: true,
        revokedSessionCount: 3,
        auditEventId: 'audit-suspend-1',
      });
      expect(txUserUpdate).toHaveBeenCalledWith({
        where: { id: MEMBER_USER_ID },
        data: { isSuspended: true },
      });
      expect(txRtUpdateMany).toHaveBeenCalledTimes(1);
      expect(txAuditCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            severity: 'CRITICAL',
            action: 'ADMIN_MEMBER_STATUS_CHANGED',
            resourceType: 'USER',
            resourceId: MEMBER_USER_ID,
            detailsJson: expect.objectContaining({
              before: { isSuspended: false },
              after: { isSuspended: true },
              revokedSessionCount: 3,
              reason: '違反服務條款進行惡意刷單操作',
            }),
          }),
        }),
      );
    });
  });

  describe('POST /api/v1/admin/members/[id]/verify-email（管理員手動驗證 Email）', () => {
    it('帳號已完成驗證時應回傳 400 VALIDATION_ERROR', async () => {
      const adminToken = await createToken('SYS_ADMIN');
      prismaMock.user.findUnique.mockResolvedValueOnce({
        id: MEMBER_USER_ID,
        tenantId: TENANT_ID,
        emailVerifiedAt: new Date('2026-12-01T00:00:00.000Z'),
      });

      const req = new Request(
        `http://localhost/api/v1/admin/members/${MEMBER_USER_ID}/verify-email`,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${adminToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            confirmKeyword: 'CONFIRM',
            reason: '客服協助補驗證信箱',
          }),
        },
      );

      const res = await postVerifyMemberEmail(req, {
        params: Promise.resolve({ id: MEMBER_USER_ID }),
      });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
        'VALIDATION_ERROR',
      );
    });

    it('未驗證帳號應成功更新 emailVerifiedAt、清除驗證 Token 並寫入 CRITICAL 審計日誌', async () => {
      const adminToken = await createToken('SYS_ADMIN');
      prismaMock.user.findUnique.mockResolvedValueOnce({
        id: MEMBER_USER_ID,
        tenantId: TENANT_ID,
        emailVerifiedAt: null,
      });

      const txUserUpdate = vi.fn().mockResolvedValue({});
      const txAuditCreate = vi.fn().mockResolvedValue({ id: 'audit-verify-1' });
      prismaMock.$transaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          user: { update: txUserUpdate },
          auditLog: { create: txAuditCreate },
        }),
      );

      const req = new Request(
        `http://localhost/api/v1/admin/members/${MEMBER_USER_ID}/verify-email`,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${adminToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            confirmKeyword: 'CONFIRM',
            reason: '商家企業信箱擋信，客服核實身份後手動驗證',
          }),
        },
      );

      const res = await postVerifyMemberEmail(req, {
        params: Promise.resolve({ id: MEMBER_USER_ID }),
      });
      expect(res.status).toBe(200);

      const json = (await res.json()) as {
        data: {
          userId: string;
          emailVerified: boolean;
          emailVerifiedAt: string;
          auditEventId: string;
        };
      };
      expect(json.data.userId).toBe(MEMBER_USER_ID);
      expect(json.data.emailVerified).toBe(true);
      expect(json.data.auditEventId).toBe('audit-verify-1');
      expect(txUserUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: MEMBER_USER_ID },
          data: expect.objectContaining({
            emailVerifyTokenHash: null,
            emailVerifyExpiresAt: null,
          }),
        }),
      );
      expect(txAuditCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            severity: 'CRITICAL',
            action: 'ADMIN_MEMBER_EMAIL_VERIFIED',
          }),
        }),
      );
    });
  });

  describe('POST /api/v1/admin/members/[id]/quota（調整／補償 AI 加值配額）', () => {
    it('delta 為 0 時應回傳 400 VALIDATION_ERROR', async () => {
      const adminToken = await createToken('SYS_ADMIN');
      const req = new Request(`http://localhost/api/v1/admin/members/${TENANT_ID}/quota`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${adminToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          delta: 0,
          confirmKeyword: 'CONFIRM',
          reason: '測試輸入零點數',
        }),
      });

      const res = await postAdjustMemberQuota(req, {
        params: Promise.resolve({ id: TENANT_ID }),
      });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
        'VALIDATION_ERROR',
      );
    });

    it('扣減配額導致 addonAiRemaining 小於 0 時，應拒絕並回傳 400 VALIDATION_ERROR', async () => {
      const adminToken = await createToken('SYS_ADMIN');
      const txQuotaUpdate = vi.fn();
      const txLedgerCreate = vi.fn();

      prismaMock.$transaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          quotaBalance: {
            findUnique: vi.fn().mockResolvedValue({
              tenantId: TENANT_ID,
              addonAiRemaining: 5,
            }),
            update: txQuotaUpdate,
          },
          quotaLedger: { create: txLedgerCreate },
          auditLog: { create: vi.fn() },
        }),
      );

      const req = new Request(`http://localhost/api/v1/admin/members/${TENANT_ID}/quota`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${adminToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          delta: -10,
          confirmKeyword: 'CONFIRM',
          reason: '回收誤發的測試點數',
        }),
      });

      const res = await postAdjustMemberQuota(req, {
        params: Promise.resolve({ id: TENANT_ID }),
      });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
        'VALIDATION_ERROR',
      );
      expect(txQuotaUpdate).not.toHaveBeenCalled();
      expect(txLedgerCreate).not.toHaveBeenCalled();
    });

    it('補償 AI 加值配額成功時，應更新餘額並同步寫入 Append-Only quota_ledger 與 CRITICAL 審計日誌', async () => {
      const adminToken = await createToken('SYS_ADMIN');
      const txQuotaUpdate = vi.fn().mockResolvedValue({});
      const txLedgerCreate = vi.fn().mockResolvedValue({ id: 'ledger-entry-1' });
      const txAuditCreate = vi.fn().mockResolvedValue({ id: 'audit-quota-1' });

      prismaMock.$transaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          quotaBalance: {
            findUnique: vi.fn().mockResolvedValue({
              tenantId: TENANT_ID,
              addonAiRemaining: 20,
            }),
            update: txQuotaUpdate,
          },
          quotaLedger: { create: txLedgerCreate },
          auditLog: { create: txAuditCreate },
        }),
      );

      const req = new Request(`http://localhost/api/v1/admin/members/${TENANT_ID}/quota`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${adminToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          delta: 50,
          confirmKeyword: 'CONFIRM',
          reason: '系統短暫異常補償商家 50 點 AI 加值配額',
        }),
      });

      const res = await postAdjustMemberQuota(req, {
        params: Promise.resolve({ id: TENANT_ID }),
      });
      expect(res.status).toBe(200);

      const json = (await res.json()) as {
        data: {
          tenantId: string;
          delta: number;
          addonAiRemainingBefore: number;
          addonAiRemainingAfter: number;
          ledgerEntryId: string;
          auditEventId: string;
        };
      };
      expect(json.data).toEqual({
        tenantId: TENANT_ID,
        delta: 50,
        addonAiRemainingBefore: 20,
        addonAiRemainingAfter: 70,
        ledgerEntryId: 'ledger-entry-1',
        auditEventId: 'audit-quota-1',
      });
      expect(txQuotaUpdate).toHaveBeenCalledWith({
        where: { tenantId: TENANT_ID },
        data: { addonAiRemaining: 70 },
      });
      expect(txLedgerCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            tenantId: TENANT_ID,
            poolType: 'ADDON',
            entryType: 'ADMIN_ADJUST',
            delta: 50,
            balanceAfter: 70,
          }),
        }),
      );
      expect(txAuditCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            severity: 'CRITICAL',
            action: 'ADMIN_MEMBER_QUOTA_ADJUSTED',
            resourceType: 'QUOTA_BALANCE',
          }),
        }),
      );
    });
  });

  describe('POST /api/v1/admin/members/[id]/unthrottle（解除租戶 AI 限流）', () => {
    it('成功解除限流時，應將 aiThrottledUntil 設為 null 並寫入 CRITICAL 審計日誌', async () => {
      const adminToken = await createToken('SYS_ADMIN');
      const prevUntil = new Date('2026-12-07T00:00:00.000Z');
      prismaMock.tenant.findUnique.mockResolvedValueOnce({
        id: TENANT_ID,
        aiThrottledUntil: prevUntil,
      });

      const txTenantUpdate = vi.fn().mockResolvedValue({});
      const txAuditCreate = vi.fn().mockResolvedValue({ id: 'audit-unthrottle-1' });
      prismaMock.$transaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          tenant: { update: txTenantUpdate },
          auditLog: { create: txAuditCreate },
        }),
      );

      const req = new Request(`http://localhost/api/v1/admin/members/${TENANT_ID}/unthrottle`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${adminToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          confirmKeyword: 'CONFIRM',
          reason: '已確認為正常開團尖峰流量，提早解除限流',
        }),
      });

      const res = await postUnthrottleMember(req, {
        params: Promise.resolve({ id: TENANT_ID }),
      });
      expect(res.status).toBe(200);

      const json = (await res.json()) as {
        data: {
          tenantId: string;
          previousThrottledUntil: string | null;
          aiThrottledUntil: null;
          auditEventId: string;
        };
      };
      expect(json.data).toEqual({
        tenantId: TENANT_ID,
        previousThrottledUntil: prevUntil.toISOString(),
        aiThrottledUntil: null,
        auditEventId: 'audit-unthrottle-1',
      });
      expect(txTenantUpdate).toHaveBeenCalledWith({
        where: { id: TENANT_ID },
        data: { aiThrottledUntil: null },
      });
      expect(txAuditCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            severity: 'CRITICAL',
            action: 'ADMIN_TENANT_UNTHROTTLED',
            resourceType: 'TENANT',
          }),
        }),
      );
    });
  });
});
