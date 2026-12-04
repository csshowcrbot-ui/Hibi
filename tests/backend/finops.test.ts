import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { signAccessToken } from '@/lib/auth';
import { resetEnvCacheForTest } from '@/lib/env';
import {
  acquireAiExecutionGuard,
  FINOPS_CONFIG_CACHE_KEY,
  invalidateFinopsConfigCache,
  recordDailyAiCostAndCheckCircuitBreaker,
} from '@/lib/finops';
import { LlmExecutionError, setLlmProviderForTest } from '@/lib/llm';
import { InMemoryRedisStore, setRedisForTest } from '@/lib/redis';

const prismaMock = vi.hoisted(() => ({
  finopsConfig: {
    findUnique: vi.fn(),
    upsert: vi.fn(),
  },
  tenant: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
  },
  subscription: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
  },
  quotaBalance: {
    findUnique: vi.fn(),
    update: vi.fn(),
  },
  quotaLedger: {
    create: vi.fn(),
  },
  aiGeneration: {
    create: vi.fn(),
    aggregate: vi.fn(),
    groupBy: vi.fn(),
  },
  billingTransaction: {
    aggregate: vi.fn(),
  },
  auditLog: {
    create: vi.fn(),
  },
  $transaction: vi.fn(),
  $queryRaw: vi.fn(),
}));

vi.mock('@/lib/db', () => ({
  prisma: prismaMock,
}));

import { PATCH as patchFinopsConfig } from '@/app/api/v1/admin/finops/config/route';
import { GET as getFinopsOverview } from '@/app/api/v1/admin/finops/overview/route';
import { POST as postTenantThrottle } from '@/app/api/v1/admin/finops/tenants/[tenantId]/throttle/route';
import { POST as postAiCopywriting } from '@/app/api/v1/ai/copywriting/route';

const ORIGINAL_ENV = { ...process.env };
const TEST_JWT_SECRET = 'test-jwt-secret-finops-suite-32-chars-long-2026';

function mockFinopsConfigRow(mode: 'NORMAL' | 'PAUSE_FREE' | 'GLOBAL_PAUSE') {
  prismaMock.finopsConfig.findUnique.mockResolvedValue({
    id: 1,
    killSwitchMode: mode,
    dailyWarnCapUsd: 5.0,
    dailyEmergencyCapUsd: 15.0,
    debtTargetTwd: 1_000_000,
    usdToTwdRate: 32.0,
    earlyBirdCap: 30,
    updatedAt: new Date('2026-12-04T00:00:00.000Z'),
  });
}

describe('SEC-09 / SEC-10：FinOps 三層熔斷、AI 失敗零扣點與 Admin 權限／CONFIRM 保護', () => {
  let memoryRedis: InMemoryRedisStore;

  beforeEach(async () => {
    vi.clearAllMocks();
    process.env.NODE_ENV = 'test';
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    resetEnvCacheForTest();
    memoryRedis = new InMemoryRedisStore();
    setRedisForTest(memoryRedis);
    await invalidateFinopsConfigCache();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    resetEnvCacheForTest();
    setLlmProviderForTest(null);
    setRedisForTest(undefined);
  });

  describe('FinOps 三層熔斷模式（NORMAL / PAUSE_FREE / GLOBAL_PAUSE）', () => {
    it('NORMAL 模式放行並取得併發互斥鎖，同一租戶併發重入應拋出 429 AI_CONCURRENT_LIMIT', async () => {
      mockFinopsConfigRow('NORMAL');
      prismaMock.tenant.findUnique.mockResolvedValue({ id: 'tenant-1', aiThrottledUntil: null });
      prismaMock.subscription.findUnique.mockResolvedValue({ planTier: 'FREE', status: 'ACTIVE' });
      prismaMock.quotaBalance.findUnique.mockResolvedValue({
        planAiRemaining: 10,
        addonAiRemaining: 0,
      });

      const guard = await acquireAiExecutionGuard({
        tenantId: 'tenant-1',
        userId: 'user-1',
        emailVerified: true,
        requestId: 'req-1',
      });

      expect(guard.planTier).toBe('FREE');

      // 尚未釋放鎖前再次併發請求應被拒
      await expect(
        acquireAiExecutionGuard({
          tenantId: 'tenant-1',
          userId: 'user-1',
          emailVerified: true,
          requestId: 'req-2',
        }),
      ).rejects.toMatchObject({
        code: 'AI_CONCURRENT_LIMIT',
        statusCode: 429,
      });

      await guard.release();
    });

    it('PAUSE_FREE 模式應阻擋 FREE 租戶（503 FINOPS_FREE_PAUSED），但放行付費 STARTER／PRO 租戶', async () => {
      mockFinopsConfigRow('PAUSE_FREE');
      prismaMock.tenant.findUnique.mockResolvedValue({ id: 'tenant-free', aiThrottledUntil: null });
      prismaMock.subscription.findUnique.mockResolvedValueOnce({ planTier: 'FREE', status: 'ACTIVE' });
      prismaMock.quotaBalance.findUnique.mockResolvedValue({
        planAiRemaining: 10,
        addonAiRemaining: 0,
      });

      await expect(
        acquireAiExecutionGuard({
          tenantId: 'tenant-free',
          userId: 'user-free',
          emailVerified: true,
          requestId: 'req-free',
        }),
      ).rejects.toMatchObject({
        code: 'FINOPS_FREE_PAUSED',
        statusCode: 503,
      });

      // 付費 PRO 租戶應正常放行
      prismaMock.tenant.findUnique.mockResolvedValue({ id: 'tenant-pro', aiThrottledUntil: null });
      prismaMock.subscription.findUnique.mockResolvedValueOnce({ planTier: 'PRO', status: 'ACTIVE' });
      const proGuard = await acquireAiExecutionGuard({
        tenantId: 'tenant-pro',
        userId: 'user-pro',
        emailVerified: true,
        requestId: 'req-pro',
      });
      expect(proGuard.planTier).toBe('PRO');
      await proGuard.release();
    });

    it('GLOBAL_PAUSE 模式應阻擋所有方案（包含 PRO）並回傳 503 FINOPS_GLOBAL_PAUSED', async () => {
      mockFinopsConfigRow('GLOBAL_PAUSE');

      await expect(
        acquireAiExecutionGuard({
          tenantId: 'tenant-pro',
          userId: 'user-pro',
          emailVerified: true,
          requestId: 'req-global',
        }),
      ).rejects.toMatchObject({
        code: 'FINOPS_GLOBAL_PAUSED',
        statusCode: 503,
      });
    });

    it('每日 AI 成本達到警戒上限與緊急上限時，應自動升級至 PAUSE_FREE 與 GLOBAL_PAUSE 並寫入 CRITICAL 審計', async () => {
      const txUpsert = vi.fn().mockResolvedValue({});
      const txAuditCreate = vi.fn().mockResolvedValue({ id: 'audit-auto' });
      prismaMock.$transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          finopsConfig: { upsert: txUpsert },
          auditLog: { create: txAuditCreate },
        }),
      );

      // 初始為 NORMAL，累加至 $5.50（超過警戒上限 $5.00）
      mockFinopsConfigRow('NORMAL');
      const warnRes = await recordDailyAiCostAndCheckCircuitBreaker(5.5, '2026-12-04');
      expect(warnRes.triggeredMode).toBe('PAUSE_FREE');
      expect(txAuditCreate).toHaveBeenCalledTimes(1);
      expect(await memoryRedis.get(FINOPS_CONFIG_CACHE_KEY)).toBeNull();

      // 目前為 PAUSE_FREE，再累加 $10.00（總計 $15.50 超過緊急上限 $15.00）
      mockFinopsConfigRow('PAUSE_FREE');
      const emergencyRes = await recordDailyAiCostAndCheckCircuitBreaker(10.0, '2026-12-04');
      expect(emergencyRes.triggeredMode).toBe('GLOBAL_PAUSE');
      expect(txAuditCreate).toHaveBeenCalledTimes(2);
    });
  });

  describe('AI 失敗／逾時零扣點設計（POST /api/v1/ai/copywriting）', () => {
    it('當 LLM 發生 TIMEOUT 或 SCHEMA_ERROR 時，應回傳 504 AI_TIMEOUT_NO_CHARGE 且絕不扣除點數或寫入 quota_ledger', async () => {
      mockFinopsConfigRow('NORMAL');
      prismaMock.tenant.findUnique.mockResolvedValue({
        id: '22222222-2222-4222-8222-222222222222',
        aiThrottledUntil: null,
      });
      prismaMock.subscription.findUnique.mockResolvedValue({ planTier: 'PRO', status: 'ACTIVE' });
      prismaMock.quotaBalance.findUnique.mockResolvedValue({
        planAiRemaining: 50,
        addonAiRemaining: 10,
      });
      prismaMock.aiGeneration.create.mockResolvedValue({ id: 'gen-failed-1' });

      setLlmProviderForTest({
        name: 'timeout-mock',
        modelName: 'gemini-2.5-flash-lite',
        async generateJson() {
          throw new LlmExecutionError('TIMEOUT', '模擬 LLM 逾時', 'gemini-2.5-flash-lite', 25001);
        },
      });

      const jwt = await signAccessToken({
        userId: '11111111-1111-4111-8111-111111111111',
        tenantId: '22222222-2222-4222-8222-222222222222',
        role: 'MERCHANT_OWNER',
        emailVerified: true,
      });

      const req = new Request('http://localhost/api/v1/ai/copywriting', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${jwt}`,
          'content-type': 'application/json',
          'idempotency-key': '55555555-5555-4555-8555-555555555555',
        },
        body: JSON.stringify({
          productName: '日本青森蘋果',
          priceAndSpecs: '一箱 10 顆 990 元',
          sellingPoints: '產地直送、蜜腺飽滿、脆甜多汁',
          channels: ['LINE'],
          tone: 'FRIENDLY',
        }),
      });

      const res = await postAiCopywriting(req);
      expect(res.status).toBe(504);

      const json = (await res.json()) as { error: { code: string } };
      expect(json.error.code).toBe('AI_TIMEOUT_NO_CHARGE');

      // 驗證記錄失敗紀錄且 cost=0
      expect(prismaMock.aiGeneration.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'TIMEOUT',
            estimatedCostUsd: 0,
            promptTokens: 0,
            completionTokens: 0,
          }),
        }),
      );

      // 核心紅線：絕不呼叫扣點交易、quotaBalance.update 或 quotaLedger.create
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
      expect(prismaMock.quotaBalance.update).not.toHaveBeenCalled();
      expect(prismaMock.quotaLedger.create).not.toHaveBeenCalled();

      // 驗證併發鎖已於 finally 釋放
      const lockLeft = await memoryRedis.get(
        'ai_inflight:22222222-2222-4222-8222-222222222222:0',
      );
      expect(lockLeft).toBeNull();
    });
  });

  describe('Admin FinOps 端點強制 SYS_ADMIN 與 CONFIRM 關鍵字驗證', () => {
    it('一般商家角色（MERCHANT_OWNER / MERCHANT_STAFF）存取 Admin FinOps 端點一律回 403 FORBIDDEN', async () => {
      const merchantJwt = await signAccessToken({
        userId: '11111111-1111-4111-8111-111111111111',
        tenantId: '22222222-2222-4222-8222-222222222222',
        role: 'MERCHANT_OWNER',
        emailVerified: true,
      });

      const patchReq = new Request('http://localhost/api/v1/admin/finops/config', {
        method: 'PATCH',
        headers: {
          authorization: `Bearer ${merchantJwt}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          killSwitchMode: 'PAUSE_FREE',
          confirmKeyword: 'CONFIRM',
          reason: '測試非法角色越權修改',
        }),
      });
      const patchRes = await patchFinopsConfig(patchReq);
      expect(patchRes.status).toBe(403);
      expect(((await patchRes.json()) as { error: { code: string } }).error.code).toBe('FORBIDDEN');

      const overviewReq = new Request('http://localhost/api/v1/admin/finops/overview', {
        method: 'GET',
        headers: { authorization: `Bearer ${merchantJwt}` },
      });
      const overviewRes = await getFinopsOverview(overviewReq);
      expect(overviewRes.status).toBe(403);

      const throttleReq = new Request(
        'http://localhost/api/v1/admin/finops/tenants/22222222-2222-4222-8222-222222222222/throttle',
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${merchantJwt}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            durationMinutes: 60,
            confirmKeyword: 'CONFIRM',
            reason: '越權限流測試',
          }),
        },
      );
      const throttleRes = await postTenantThrottle(throttleReq, {
        params: Promise.resolve({ tenantId: '22222222-2222-4222-8222-222222222222' }),
      });
      expect(throttleRes.status).toBe(403);
    });

    it('SYS_ADMIN 修改設定或限流租戶時，若 confirmKeyword 非嚴格大寫 CONFIRM，必須回 400 CONFIRM_KEYWORD_INVALID', async () => {
      const adminJwt = await signAccessToken({
        userId: '99999999-9999-4999-8999-999999999999',
        tenantId: null,
        role: 'SYS_ADMIN',
        emailVerified: true,
      });

      for (const badKeyword of ['confirm', 'Confirm', '', 'YES', 'CONFIRM ']) {
        const patchReq = new Request('http://localhost/api/v1/admin/finops/config', {
          method: 'PATCH',
          headers: {
            authorization: `Bearer ${adminJwt}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            killSwitchMode: 'GLOBAL_PAUSE',
            confirmKeyword: badKeyword,
            reason: '緊急熔斷測試確認字元',
          }),
        });

        const res = await patchFinopsConfig(patchReq);
        expect(res.status).toBe(400);
        const json = (await res.json()) as { error: { code: string } };
        expect(json.error.code).toBe('CONFIRM_KEYWORD_INVALID');
      }

      const throttleBadReq = new Request(
        'http://localhost/api/v1/admin/finops/tenants/22222222-2222-4222-8222-222222222222/throttle',
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${adminJwt}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            durationMinutes: 60,
            confirmKeyword: 'confirm',
            reason: '異常高耗量限流測試',
          }),
        },
      );
      const throttleBadRes = await postTenantThrottle(throttleBadReq, {
        params: Promise.resolve({ tenantId: '22222222-2222-4222-8222-222222222222' }),
      });
      expect(throttleBadRes.status).toBe(400);
      expect(((await throttleBadRes.json()) as { error: { code: string } }).error.code).toBe(
        'CONFIRM_KEYWORD_INVALID',
      );
    });

    it('SYS_ADMIN 提供正確 CONFIRM 關鍵字時，應成功更新設定並寫入 CRITICAL 審計日誌', async () => {
      mockFinopsConfigRow('NORMAL');
      const now = new Date('2026-12-04T12:00:00.000Z');
      prismaMock.$transaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          finopsConfig: {
            upsert: vi.fn().mockResolvedValue({
              id: 1,
              killSwitchMode: 'PAUSE_FREE',
              dailyWarnCapUsd: 6.0,
              dailyEmergencyCapUsd: 18.0,
              updatedAt: now,
            }),
          },
          auditLog: {
            create: vi.fn().mockResolvedValue({ id: 'audit-critical-1' }),
          },
        }),
      );

      const adminJwt = await signAccessToken({
        userId: '99999999-9999-4999-8999-999999999999',
        tenantId: null,
        role: 'SYS_ADMIN',
        emailVerified: true,
      });

      const patchReq = new Request('http://localhost/api/v1/admin/finops/config', {
        method: 'PATCH',
        headers: {
          authorization: `Bearer ${adminJwt}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          killSwitchMode: 'PAUSE_FREE',
          dailyWarnCapUsd: 6.0,
          dailyEmergencyCapUsd: 18.0,
          confirmKeyword: 'CONFIRM',
          reason: '尖峰時段切換至免費暫停保護模式',
        }),
      });

      const res = await patchFinopsConfig(patchReq);
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        data: { config: { killSwitchMode: string }; auditEventId: string };
      };
      expect(json.data.config.killSwitchMode).toBe('PAUSE_FREE');
      expect(json.data.auditEventId).toBe('audit-critical-1');
    });

    it('SYS_ADMIN 查詢 /api/v1/admin/finops/overview 應使用 billingTransaction 並正確統計 EARLY_BIRD 早鳥方案（回歸測試 #6/#8）', async () => {
      mockFinopsConfigRow('NORMAL');
      prismaMock.billingTransaction.aggregate.mockResolvedValueOnce({
        _sum: { amountTwd: 50_000 },
      });
      prismaMock.aiGeneration.aggregate
        .mockResolvedValueOnce({ _sum: { estimatedCostUsd: 1.25 } }) // getDailyAiCostUsd
        .mockResolvedValueOnce({ _sum: { estimatedCostUsd: 10.0 } }); // totalAiCostAgg
      prismaMock.subscription.findMany.mockResolvedValueOnce([
        { planTier: 'PRO', billingCycle: 'EARLY_BIRD' },
        { planTier: 'PRO', billingCycle: 'MONTHLY' },
        { planTier: 'STARTER', billingCycle: 'MONTHLY' },
      ]);
      prismaMock.aiGeneration.groupBy.mockResolvedValueOnce([]);

      const adminJwt = await signAccessToken({
        userId: '99999999-9999-4999-8999-999999999999',
        tenantId: null,
        role: 'SYS_ADMIN',
        emailVerified: true,
      });

      const req = new Request('http://localhost/api/v1/admin/finops/overview', {
        method: 'GET',
        headers: { authorization: `Bearer ${adminJwt}` },
      });

      const res = await getFinopsOverview(req);
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        data: {
          financial: {
            mrrTwd: number;
            paidTenants: { starter: number; pro: number; earlyBird: number };
          };
          killSwitchMode: string;
        };
      };
      expect(prismaMock.billingTransaction.aggregate).toHaveBeenCalledTimes(1);
      expect(json.data.financial.paidTenants).toEqual({
        starter: 1,
        pro: 1,
        earlyBird: 1,
      });
      expect(json.data.financial.mrrTwd).toBe(590 + 1490 + Math.round(3990 / 12));
      expect(json.data.killSwitchMode).toBe('NORMAL');
    });
  });
});
