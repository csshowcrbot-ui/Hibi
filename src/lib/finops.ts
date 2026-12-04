import crypto from 'node:crypto';
import type {
  FinopsKillSwitchMode,
  PlanTier,
  RemainingAiQuotaDto,
} from '@contracts/types/api';
import type { Prisma } from '@prisma/client';
import { prisma } from './db';
import { AppError } from './errors';
import { logger } from './logger';
import { getRedis } from './redis';

/**
 * FinOps 設定快取鍵與預設常數（對齊 ADR-004 與 docs/SDD_SECURITY.md §5.3）
 */
export const FINOPS_CONFIG_CACHE_KEY = 'finops:config:cache';
const FINOPS_CONFIG_CACHE_TTL_SECONDS = 30;
const AI_INFLIGHT_LOCK_TTL_SECONDS = 30;
const DAILY_COST_KEY_TTL_SECONDS = 60 * 60 * 48; // 保留 48 小時

export interface FinopsConfigSnapshot {
  killSwitchMode: FinopsKillSwitchMode;
  dailyWarnCapUsd: number;
  dailyEmergencyCapUsd: number;
  debtTargetTwd: number;
  usdToTwdRate: number;
  earlyBirdCap: number;
  updatedAt: string;
}

const DEFAULT_FINOPS_CONFIG: Omit<FinopsConfigSnapshot, 'updatedAt'> = {
  killSwitchMode: 'NORMAL',
  dailyWarnCapUsd: 5.0,
  dailyEmergencyCapUsd: 15.0,
  debtTargetTwd: 1_000_000,
  usdToTwdRate: 32.0,
  earlyBirdCap: 30,
};

interface TierRateLimitConfig {
  perMinute: number;
  perDay: number;
  maxConcurrent: number;
}

const AI_TIER_LIMITS: Record<PlanTier, TierRateLimitConfig> = {
  FREE: { perMinute: 3, perDay: 10, maxConcurrent: 1 },
  STARTER: { perMinute: 10, perDay: 60, maxConcurrent: 1 },
  PRO: { perMinute: 20, perDay: 200, maxConcurrent: 2 },
};

function parseKillSwitchMode(raw: string): FinopsKillSwitchMode {
  if (raw === 'PAUSE_FREE' || raw === 'GLOBAL_PAUSE') {
    return raw;
  }
  return 'NORMAL';
}

function parsePlanTier(raw: string | undefined | null): PlanTier {
  if (raw === 'STARTER' || raw === 'PRO') {
    return raw;
  }
  return 'FREE';
}

/**
 * 取得 UTC 日期鍵值（YYYY-MM-DD）
 */
export function getUtcDateKey(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

/**
 * 取得每日 AI 成本 Redis Key
 */
export function getDailyCostRedisKey(dateKey: string = getUtcDateKey()): string {
  return `finops:daily_cost:${dateKey}`;
}

/**
 * 清除全站 FinOps 設定快取（於 SYS_ADMIN 更新後立即生效）
 */
export async function invalidateFinopsConfigCache(): Promise<void> {
  const redis = getRedis();
  await redis.del(FINOPS_CONFIG_CACHE_KEY);
}

/**
 * 讀取全域 FinOps 熔斷設定（優先讀 Redis 快取，未命中則查 DB 單例並回填）
 */
export async function getFinopsConfig(): Promise<FinopsConfigSnapshot> {
  const redis = getRedis();
  const cached = await redis.get(FINOPS_CONFIG_CACHE_KEY);
  if (cached) {
    try {
      const parsed = JSON.parse(cached) as Partial<FinopsConfigSnapshot>;
      if (
        typeof parsed.killSwitchMode === 'string' &&
        typeof parsed.dailyWarnCapUsd === 'number' &&
        typeof parsed.dailyEmergencyCapUsd === 'number'
      ) {
        return {
          killSwitchMode: parseKillSwitchMode(parsed.killSwitchMode),
          dailyWarnCapUsd: parsed.dailyWarnCapUsd,
          dailyEmergencyCapUsd: parsed.dailyEmergencyCapUsd,
          debtTargetTwd: parsed.debtTargetTwd ?? DEFAULT_FINOPS_CONFIG.debtTargetTwd,
          usdToTwdRate: parsed.usdToTwdRate ?? DEFAULT_FINOPS_CONFIG.usdToTwdRate,
          earlyBirdCap: parsed.earlyBirdCap ?? DEFAULT_FINOPS_CONFIG.earlyBirdCap,
          updatedAt: parsed.updatedAt ?? new Date().toISOString(),
        };
      }
    } catch (err) {
      logger.warn({ err }, 'FinOps 快取 JSON 解析失敗，改由資料庫重新載入');
    }
  }

  let row = await prisma.finopsConfig.findUnique({ where: { id: 1 } });
  if (!row) {
    row = await prisma.finopsConfig.upsert({
      where: { id: 1 },
      update: {},
      create: {
        id: 1,
        killSwitchMode: DEFAULT_FINOPS_CONFIG.killSwitchMode,
        dailyWarnCapUsd: DEFAULT_FINOPS_CONFIG.dailyWarnCapUsd,
        dailyEmergencyCapUsd: DEFAULT_FINOPS_CONFIG.dailyEmergencyCapUsd,
        debtTargetTwd: DEFAULT_FINOPS_CONFIG.debtTargetTwd,
        usdToTwdRate: DEFAULT_FINOPS_CONFIG.usdToTwdRate,
        earlyBirdCap: DEFAULT_FINOPS_CONFIG.earlyBirdCap,
      },
    });
  }

  const snapshot: FinopsConfigSnapshot = {
    killSwitchMode: parseKillSwitchMode(row.killSwitchMode),
    dailyWarnCapUsd: Number(row.dailyWarnCapUsd),
    dailyEmergencyCapUsd: Number(row.dailyEmergencyCapUsd),
    debtTargetTwd: row.debtTargetTwd,
    usdToTwdRate: Number(row.usdToTwdRate),
    earlyBirdCap: row.earlyBirdCap,
    updatedAt: row.updatedAt.toISOString(),
  };

  await redis.set(FINOPS_CONFIG_CACHE_KEY, JSON.stringify(snapshot), {
    ex: FINOPS_CONFIG_CACHE_TTL_SECONDS,
  });

  return snapshot;
}

/**
 * 查詢指定 UTC 日期的累積 AI 成本（USD）
 */
export async function getDailyAiCostUsd(dateKey: string = getUtcDateKey()): Promise<number> {
  const redis = getRedis();
  const key = getDailyCostRedisKey(dateKey);
  const raw = await redis.get(key);
  if (raw !== null) {
    const parsed = Number.parseFloat(raw);
    if (!Number.isNaN(parsed)) {
      return Number(parsed.toFixed(6));
    }
  }

  const startOfDay = new Date(`${dateKey}T00:00:00.000Z`);
  const endOfDay = new Date(startOfDay.getTime() + 24 * 60 * 60 * 1000);

  const agg = await prisma.aiGeneration.aggregate({
    _sum: { estimatedCostUsd: true },
    where: {
      createdAt: {
        gte: startOfDay,
        lt: endOfDay,
      },
    },
  });

  const totalUsd = Number(agg._sum.estimatedCostUsd ?? 0);
  await redis.set(key, totalUsd.toFixed(6), { ex: DAILY_COST_KEY_TTL_SECONDS });
  return Number(totalUsd.toFixed(6));
}

/**
 * 累加當日 AI 成本並檢核 L3 全域自動熔斷閾值
 */
export async function recordDailyAiCostAndCheckCircuitBreaker(
  costUsd: number,
  dateKey: string = getUtcDateKey(),
): Promise<{ totalDailyCostUsd: number; triggeredMode: FinopsKillSwitchMode | null }> {
  const safeCost = Math.max(0, Number(costUsd.toFixed(6)));
  const redis = getRedis();
  const key = getDailyCostRedisKey(dateKey);

  const totalDailyCostUsd = await redis.incrByFloat(key, safeCost);
  await redis.expire(key, DAILY_COST_KEY_TTL_SECONDS);

  const config = await getFinopsConfig();
  let nextMode: FinopsKillSwitchMode | null = null;

  if (
    totalDailyCostUsd >= config.dailyEmergencyCapUsd &&
    config.killSwitchMode !== 'GLOBAL_PAUSE'
  ) {
    nextMode = 'GLOBAL_PAUSE';
  } else if (
    totalDailyCostUsd >= config.dailyWarnCapUsd &&
    config.killSwitchMode === 'NORMAL'
  ) {
    nextMode = 'PAUSE_FREE';
  }

  if (nextMode) {
    const reason =
      nextMode === 'GLOBAL_PAUSE'
        ? `日成本達 US$${totalDailyCostUsd.toFixed(4)}（超過緊急上限 US$${config.dailyEmergencyCapUsd}），自動觸發全域熔斷`
        : `日成本達 US$${totalDailyCostUsd.toFixed(4)}（超過警戒上限 US$${config.dailyWarnCapUsd}），自動暫停免費方案 AI`;

    await prisma.$transaction(async (tx) => {
      await tx.finopsConfig.upsert({
        where: { id: 1 },
        update: {
          killSwitchMode: nextMode,
          updatedReason: reason.slice(0, 200),
        },
        create: {
          id: 1,
          killSwitchMode: nextMode,
          dailyWarnCapUsd: config.dailyWarnCapUsd,
          dailyEmergencyCapUsd: config.dailyEmergencyCapUsd,
          debtTargetTwd: config.debtTargetTwd,
          usdToTwdRate: config.usdToTwdRate,
          earlyBirdCap: config.earlyBirdCap,
          updatedReason: reason.slice(0, 200),
        },
      });

      await tx.auditLog.create({
        data: {
          actorRole: 'SYSTEM',
          severity: 'CRITICAL',
          action: 'FINOPS_KILL_SWITCH_CHANGED',
          status: 'SUCCESS',
          resourceType: 'FINOPS_CONFIG',
          resourceId: '1',
          contextJson: {
            source: 'finops_auto_breaker',
            dateKey,
          },
          detailsJson: {
            before: config.killSwitchMode,
            after: nextMode,
            totalDailyCostUsd,
            reason,
          },
        },
      });
    });

    await invalidateFinopsConfigCache();
    logger.warn(
      { before: config.killSwitchMode, after: nextMode, totalDailyCostUsd },
      'FinOps L3 全域自動熔斷已觸發',
    );
  }

  return { totalDailyCostUsd, triggeredMode: nextMode };
}

export interface AiGuardContext {
  tenantId: string;
  userId: string;
  emailVerified: boolean;
  requestId: string;
}

export interface AcquiredAiGuard {
  planTier: PlanTier;
  lockKey: string;
  lockToken: string;
  release: () => Promise<void>;
}

/**
 * 執行 AI 請求前置 L2/L3 FinOps 守衛：
 * 1. L3 全域熔斷檢查（GLOBAL_PAUSE / PAUSE_FREE）
 * 2. 單戶暫時限流檢查（ai_throttled_until）與 Free 帳號 Email 驗證檢查
 * 3. L2 租戶級分級速率限制（每分鐘 / 每日）
 * 4. 唯讀預檢點數餘額（確保 >= 1，避免無餘額仍呼叫外部 LLM）
 * 5. 取得 Redis ai_inflight 併發互斥鎖（防併發競態繞過餘額）
 */
export async function acquireAiExecutionGuard(
  ctx: AiGuardContext,
): Promise<AcquiredAiGuard> {
  const config = await getFinopsConfig();
  if (config.killSwitchMode === 'GLOBAL_PAUSE') {
    throw new AppError(
      'FINOPS_GLOBAL_PAUSED',
      'AI 服務目前進入系統維護保護模式，開團下單與手動對帳功能均正常運作。',
    );
  }

  const [tenant, subscription, quotaBalance] = await Promise.all([
    prisma.tenant.findUnique({
      where: { id: ctx.tenantId },
      select: { id: true, aiThrottledUntil: true },
    }),
    prisma.subscription.findUnique({
      where: { tenantId: ctx.tenantId },
      select: { planTier: true, status: true },
    }),
    prisma.quotaBalance.findUnique({
      where: { tenantId: ctx.tenantId },
      select: { planAiRemaining: true, addonAiRemaining: true },
    }),
  ]);

  if (!tenant) {
    throw new AppError('NOT_FOUND', '找不到所屬商家租戶資料。');
  }

  // 檢查單戶暫時限流
  if (tenant.aiThrottledUntil && tenant.aiThrottledUntil.getTime() > Date.now()) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((tenant.aiThrottledUntil.getTime() - Date.now()) / 1000),
    );
    throw new AppError(
      'RATE_LIMITED',
      '您的帳號目前處於系統安全限流保護期間，請稍後再試或聯繫客服。',
      { details: { retryAfterSeconds } },
    );
  }

  const planTier = parsePlanTier(subscription?.planTier);

  if (config.killSwitchMode === 'PAUSE_FREE' && planTier === 'FREE') {
    throw new AppError(
      'FINOPS_FREE_PAUSED',
      '免費方案 AI 體驗目前因系統尖峰保護暫停中，升級付費方案即可立即享有優先算力。',
    );
  }

  // Free 帳號強制 Email 驗證防免洗帳號薅羊毛
  if (planTier === 'FREE' && !ctx.emailVerified) {
    throw new AppError(
      'EMAIL_NOT_VERIFIED',
      '請先完成電子郵件驗證，即可解鎖 10 次免費 AI 體驗額度。',
    );
  }

  // L2 租戶速率限制
  const redis = getRedis();
  const tierLimits = AI_TIER_LIMITS[planTier];
  const minuteLimit = await redis.checkRateLimit(
    `ratelimit:ai:min:${ctx.tenantId}`,
    tierLimits.perMinute,
    60,
  );
  if (!minuteLimit.allowed) {
    throw new AppError('RATE_LIMITED', 'AI 生成操作過於頻繁，請稍候再試。', {
      details: { retryAfterSeconds: minuteLimit.retryAfterSeconds },
    });
  }

  const dayKey = getUtcDateKey();
  const dayLimit = await redis.checkRateLimit(
    `ratelimit:ai:day:${ctx.tenantId}:${dayKey}`,
    tierLimits.perDay,
    86400,
  );
  if (!dayLimit.allowed) {
    throw new AppError('RATE_LIMITED', '今日 AI 生成次數已達安全上限，請明日再試。', {
      details: { retryAfterSeconds: dayLimit.retryAfterSeconds },
    });
  }

  // 唯讀預檢餘額
  const planRemaining = quotaBalance?.planAiRemaining ?? 0;
  const addonRemaining = quotaBalance?.addonAiRemaining ?? 0;
  if (planRemaining + addonRemaining < 1) {
    throw new AppError(
      'QUOTA_EXCEEDED',
      '您的 AI 點數額度已用罄，請升級方案或購買點數加值包。',
    );
  }

  // 取得 Redis ai_inflight 併發互斥鎖
  const lockToken = `${ctx.requestId}:${crypto.randomBytes(6).toString('hex')}`;
  let acquiredKey: string | null = null;

  for (let slot = 0; slot < tierLimits.maxConcurrent; slot += 1) {
    const slotKey = `ai_inflight:${ctx.tenantId}:${slot}`;
    const ok = await redis.acquireLock(slotKey, lockToken, AI_INFLIGHT_LOCK_TTL_SECONDS);
    if (ok) {
      acquiredKey = slotKey;
      break;
    }
  }

  if (!acquiredKey) {
    throw new AppError(
      'AI_CONCURRENT_LIMIT',
      '您目前已有進行中的 AI 生成任務，請等待完成後再送出下一次請求。',
      { details: { retryAfterSeconds: 5 } },
    );
  }

  let released = false;
  const finalLockKey = acquiredKey;
  return {
    planTier,
    lockKey: finalLockKey,
    lockToken,
    release: async () => {
      if (released) {
        return;
      }
      released = true;
      await redis.releaseLock(finalLockKey, lockToken);
    },
  };
}

interface LockedQuotaBalanceRow {
  tenant_id: string;
  plan_ai_remaining: number;
  addon_ai_remaining: number;
}

export interface DeductAiQuotaParams {
  tenantId: string;
  userId: string;
  campaignId?: string | null;
  featureType: 'COPYWRITING' | 'CS_REPLY' | 'LINE_PARSE';
  modelName: string;
  inputSummary: string;
  outputJson: Prisma.InputJsonValue;
  promptTokens: number;
  completionTokens: number;
  estimatedCostUsd: number;
  latencyMs: number;
  idempotencyKey?: string | null;
}

export interface DeductAiQuotaResult {
  generationId: string;
  remainingQuota: RemainingAiQuotaDto;
}

/**
 * 僅於 LLM 推論成功且通過 Zod 輸出白名單驗證後呼叫：
 * 於 PostgreSQL ACID 交易內以 `SELECT ... FOR UPDATE` 鎖定 `quota_balances`，
 * 優先扣除 `plan_ai_remaining`，再扣除 `addon_ai_remaining`，
 * 並同步寫入 `ai_generations` 與 Append-Only `quota_ledger`。
 */
export async function commitSuccessfulAiGenerationAndDeductQuota(
  params: DeductAiQuotaParams,
): Promise<DeductAiQuotaResult> {
  const result = await prisma.$transaction(async (tx) => {
    const lockedRows = await tx.$queryRaw<LockedQuotaBalanceRow[]>`
      SELECT tenant_id, plan_ai_remaining, addon_ai_remaining
      FROM hibi_quota_balances
      WHERE tenant_id = ${params.tenantId}::uuid
      FOR UPDATE
    `;

    const balance = lockedRows[0];
    if (!balance) {
      throw new AppError('QUOTA_EXCEEDED', '找不到租戶配額帳戶，無法扣除點數。');
    }

    const currentPlan = Number(balance.plan_ai_remaining);
    const currentAddon = Number(balance.addon_ai_remaining);

    if (currentPlan + currentAddon < 1) {
      throw new AppError(
        'QUOTA_EXCEEDED',
        '您的 AI 點數額度不足，請升級方案或購買點數加值包。',
      );
    }

    let nextPlan = currentPlan;
    let nextAddon = currentAddon;
    let poolType: 'PLAN' | 'ADDON';
    let balanceAfter: number;

    if (currentPlan >= 1) {
      nextPlan = currentPlan - 1;
      poolType = 'PLAN';
      balanceAfter = nextPlan;
    } else {
      nextAddon = currentAddon - 1;
      poolType = 'ADDON';
      balanceAfter = nextAddon;
    }

    await tx.quotaBalance.update({
      where: { tenantId: params.tenantId },
      data: {
        planAiRemaining: nextPlan,
        addonAiRemaining: nextAddon,
      },
    });

    const generation = await tx.aiGeneration.create({
      data: {
        tenantId: params.tenantId,
        userId: params.userId,
        campaignId: params.campaignId ?? null,
        featureType: params.featureType,
        modelName: params.modelName,
        status: 'SUCCESS',
        inputSummary: params.inputSummary.slice(0, 200),
        outputJson: params.outputJson,
        promptTokens: Math.max(0, Math.round(params.promptTokens)),
        completionTokens: Math.max(0, Math.round(params.completionTokens)),
        estimatedCostUsd: Math.max(0, Number(params.estimatedCostUsd.toFixed(6))),
        latencyMs: Math.max(0, Math.round(params.latencyMs)),
      },
      select: { id: true },
    });

    const ledgerIdempotencyKey =
      params.idempotencyKey && params.idempotencyKey.trim().length > 0
        ? `ai:${params.tenantId}:${params.idempotencyKey.trim().slice(0, 80)}`
        : `ai:${params.tenantId}:${generation.id}`;

    await tx.quotaLedger.create({
      data: {
        tenantId: params.tenantId,
        poolType,
        entryType: 'AI_CONSUME',
        delta: -1,
        balanceAfter,
        refId: generation.id,
        idempotencyKey: ledgerIdempotencyKey,
      },
    });

    return {
      generationId: generation.id,
      remainingQuota: {
        plan: nextPlan,
        addon: nextAddon,
      },
    };
  });

  // 非阻塞累加當日費用並檢核自動熔斷（不影響已完成的用戶回應）
  try {
    await recordDailyAiCostAndCheckCircuitBreaker(params.estimatedCostUsd);
  } catch (err) {
    logger.error({ err, tenantId: params.tenantId }, '累加每日 AI 成本失敗');
  }

  return result;
}

export interface RecordFailedAiGenerationParams {
  tenantId: string;
  userId: string;
  campaignId?: string | null;
  featureType: 'COPYWRITING' | 'CS_REPLY' | 'LINE_PARSE';
  modelName: string;
  status: 'TIMEOUT' | 'SCHEMA_ERROR' | 'PROVIDER_ERROR';
  inputSummary: string;
  latencyMs: number;
}

/**
 * 記錄失敗／逾時之 AI 呼叫紀錄（保證零扣點、絕不寫入 quota_ledger）
 */
export async function recordFailedAiGenerationNoCharge(
  params: RecordFailedAiGenerationParams,
): Promise<void> {
  try {
    await prisma.aiGeneration.create({
      data: {
        tenantId: params.tenantId,
        userId: params.userId,
        campaignId: params.campaignId ?? null,
        featureType: params.featureType,
        modelName: params.modelName,
        status: params.status,
        inputSummary: params.inputSummary.slice(0, 200),
        promptTokens: 0,
        completionTokens: 0,
        estimatedCostUsd: 0,
        latencyMs: Math.max(0, Math.round(params.latencyMs)),
      },
    });
  } catch (err) {
    logger.error(
      { err, tenantId: params.tenantId, status: params.status },
      '寫入 AI 失敗紀錄時發生資料庫錯誤',
    );
  }
}
