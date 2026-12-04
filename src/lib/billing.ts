import crypto from 'node:crypto';
import type {
  BillingCycle,
  BillingItemType,
  PlanTier,
  QuotaSummaryDto,
  SubscriptionDto,
  SubscriptionStatus,
  WebhookAckResponse,
  WebhookProvider,
} from '@contracts/types/api';
import Stripe from 'stripe';
import { prisma } from './db';
import { getEnv } from './env';
import { AppError } from './errors';
import { getFinopsConfig } from './finops';
import { logger } from './logger';

/**
 * 100% 後端權威定價與方案配額常數表（對齊 PRD 與 docs/SDD_SECURITY.md §6.1）
 * 絕對不信任前端傳入的任何金額或點數數量。
 */
export interface BillingItemSpec {
  itemType: BillingItemType;
  displayName: string;
  amountTwd: number;
  kind: 'SUBSCRIPTION' | 'ADDON';
  planTier?: PlanTier;
  billingCycle?: BillingCycle;
  durationDays?: number;
  planAiLimit?: number;
  activeCampaignLimit?: number;
  monthlyOrderLimit?: number;
  addonCredits?: number;
}

export const BILLING_CATALOG: Record<BillingItemType, BillingItemSpec> = {
  STARTER_MONTHLY: {
    itemType: 'STARTER_MONTHLY',
    displayName: 'Hibi Starter 輕量月繳方案',
    amountTwd: 590,
    kind: 'SUBSCRIPTION',
    planTier: 'STARTER',
    billingCycle: 'MONTHLY',
    durationDays: 30,
    planAiLimit: 100,
    activeCampaignLimit: 5,
    monthlyOrderLimit: 500,
  },
  STARTER_YEARLY: {
    itemType: 'STARTER_YEARLY',
    displayName: 'Hibi Starter 輕量年繳方案',
    amountTwd: 5900,
    kind: 'SUBSCRIPTION',
    planTier: 'STARTER',
    billingCycle: 'YEARLY',
    durationDays: 365,
    planAiLimit: 100,
    activeCampaignLimit: 5,
    monthlyOrderLimit: 500,
  },
  PRO_MONTHLY: {
    itemType: 'PRO_MONTHLY',
    displayName: 'Hibi Pro 專業月繳方案',
    amountTwd: 1490,
    kind: 'SUBSCRIPTION',
    planTier: 'PRO',
    billingCycle: 'MONTHLY',
    durationDays: 30,
    planAiLimit: 400,
    activeCampaignLimit: 999,
    monthlyOrderLimit: 5000,
  },
  PRO_YEARLY: {
    itemType: 'PRO_YEARLY',
    displayName: 'Hibi Pro 專業年繳方案',
    amountTwd: 14900,
    kind: 'SUBSCRIPTION',
    planTier: 'PRO',
    billingCycle: 'YEARLY',
    durationDays: 365,
    planAiLimit: 400,
    activeCampaignLimit: 999,
    monthlyOrderLimit: 5000,
  },
  EARLY_BIRD_YEARLY: {
    itemType: 'EARLY_BIRD_YEARLY',
    displayName: 'Hibi 創始早鳥 Pro 年繳方案（限量 30 名）',
    amountTwd: 3990,
    kind: 'SUBSCRIPTION',
    planTier: 'PRO',
    billingCycle: 'EARLY_BIRD',
    durationDays: 365,
    planAiLimit: 400,
    activeCampaignLimit: 999,
    monthlyOrderLimit: 5000,
  },
  ADDON_200: {
    itemType: 'ADDON_200',
    displayName: 'Hibi AI 點數加值包（+200 次，永不過期）',
    amountTwd: 290,
    kind: 'ADDON',
    addonCredits: 200,
  },
};

export const WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS = 300;

function parsePlanTier(raw: string | undefined | null): PlanTier {
  if (raw === 'STARTER' || raw === 'PRO') {
    return raw;
  }
  return 'FREE';
}

function parseBillingCycle(raw: string | undefined | null): BillingCycle {
  if (raw === 'MONTHLY' || raw === 'YEARLY' || raw === 'EARLY_BIRD') {
    return raw;
  }
  return 'NONE';
}

function parseSubscriptionStatus(raw: string | undefined | null): SubscriptionStatus {
  if (raw === 'PAST_DUE' || raw === 'CANCELLED') {
    return raw;
  }
  return 'ACTIVE';
}

/**
 * 產生唯一報稅收據編號（格式：HB-YYYYMMDD-XXXXXX）
 */
export function generateReceiptNumber(now: Date = new Date()): string {
  const datePart = now.toISOString().slice(0, 10).replaceAll('-', '');
  const randomPart = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `HB-${datePart}-${randomPart}`;
}

/**
 * 查詢租戶訂閱 DTO
 */
export async function getTenantSubscriptionDto(tenantId: string): Promise<SubscriptionDto> {
  const sub = await prisma.subscription.findUnique({ where: { tenantId } });
  return {
    planTier: parsePlanTier(sub?.planTier),
    billingCycle: parseBillingCycle(sub?.billingCycle),
    status: parseSubscriptionStatus(sub?.status),
    currentPeriodStart: sub?.currentPeriodStart ? sub.currentPeriodStart.toISOString() : null,
    currentPeriodEnd: sub?.currentPeriodEnd ? sub.currentPeriodEnd.toISOString() : null,
    gracePeriodEndsAt: sub?.gracePeriodEndsAt ? sub.gracePeriodEndsAt.toISOString() : null,
    cancelAtPeriodEnd: sub?.cancelAtPeriodEnd ?? false,
  };
}

/**
 * 查詢租戶即時配額摘要 DTO
 */
export async function getTenantQuotaSummary(tenantId: string): Promise<QuotaSummaryDto> {
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0));

  const [sub, balance, activeCampaigns, monthlyOrders] = await Promise.all([
    prisma.subscription.findUnique({
      where: { tenantId },
      select: { planTier: true },
    }),
    prisma.quotaBalance.findUnique({ where: { tenantId } }),
    prisma.campaign.count({
      where: { tenantId, status: 'OPEN' },
    }),
    prisma.order.count({
      where: {
        tenantId,
        createdAt: { gte: monthStart },
        status: { not: 'CANCELLED' },
      },
    }),
  ]);

  const aiLimit = balance?.planAiLimit ?? 10;
  const planAiRemaining = balance?.planAiRemaining ?? 10;
  const aiUsed = Math.max(0, aiLimit - planAiRemaining);

  return {
    planTier: parsePlanTier(sub?.planTier),
    aiUsed,
    aiLimit,
    planAiRemaining,
    addonCredits: balance?.addonAiRemaining ?? 0,
    activeCampaigns,
    campaignLimit: balance?.activeCampaignLimit ?? 1,
    monthlyOrders,
    monthlyOrderLimit: balance?.monthlyOrderLimit ?? 30,
    periodResetAt: balance?.periodResetAt ? balance.periodResetAt.toISOString() : null,
  };
}

/**
 * 計算創始早鳥年繳方案剩餘名額
 */
export async function getEarlyBirdRemaining(): Promise<number> {
  const [config, soldCount] = await Promise.all([
    getFinopsConfig(),
    prisma.billingTransaction.count({
      where: {
        itemType: 'EARLY_BIRD_YEARLY',
        status: 'PAID',
      },
    }),
  ]);
  return Math.max(0, config.earlyBirdCap - soldCount);
}

/**
 * 建立合法金流結帳工作階段（100% 後端權威定價）
 */
export async function createCheckoutForTenant(params: {
  tenantId: string;
  itemType: BillingItemType;
}): Promise<{ checkoutUrl: string; transactionId: string }> {
  const spec = BILLING_CATALOG[params.itemType];
  if (!spec) {
    throw new AppError('VALIDATION_ERROR', '不支援的計費項目類型。');
  }

  // 早鳥限量名額防超賣預檢
  if (params.itemType === 'EARLY_BIRD_YEARLY') {
    const remaining = await getEarlyBirdRemaining();
    if (remaining <= 0) {
      throw new AppError(
        'EARLY_BIRD_SOLD_OUT',
        '創始早鳥年繳限量 30 名已全數售罄，歡迎選擇標準 Starter 或 Pro 方案。',
      );
    }
  }

  const env = getEnv();
  const receiptNumber = generateReceiptNumber();

  const txRow = await prisma.billingTransaction.create({
    data: {
      tenantId: params.tenantId,
      receiptNumber,
      itemType: spec.itemType,
      amountTwd: spec.amountTwd,
      feeTwd: 0,
      status: 'PENDING',
      provider: 'STRIPE',
    },
    select: { id: true },
  });

  // 若已設定 Stripe Secret Key，建立真實 Stripe Checkout Session
  if (env.STRIPE_SECRET_KEY) {
    try {
      const stripe = new Stripe(env.STRIPE_SECRET_KEY);
      const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        currency: 'twd',
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: 'twd',
              unit_amount: spec.amountTwd * 100, // Stripe TWD 最小單位為分（* 100）
              product_data: {
                name: spec.displayName,
              },
            },
          },
        ],
        metadata: {
          transactionId: txRow.id,
          tenantId: params.tenantId,
          itemType: spec.itemType,
        },
        success_url: `${env.APP_BASE_URL}/app/billing?tx=${txRow.id}&status=success`,
        cancel_url: `${env.APP_BASE_URL}/app/billing?tx=${txRow.id}&status=cancelled`,
      });

      await prisma.billingTransaction.update({
        where: { id: txRow.id },
        data: { providerTxId: session.id },
      });

      if (!session.url) {
        throw new AppError('PAYMENT_PROVIDER_ERROR', '無法取得金流結帳導轉連結。');
      }

      return {
        checkoutUrl: session.url,
        transactionId: txRow.id,
      };
    } catch (err) {
      if (err instanceof AppError) {
        throw err;
      }
      logger.error({ err, tenantId: params.tenantId }, '建立 Stripe Checkout Session 失敗');
      throw new AppError(
        'PAYMENT_PROVIDER_ERROR',
        '第三方金流服務暫時無法連線，請稍後再試。',
      );
    }
  }

  // 本機無外部 Stripe 金鑰時之安全模擬結帳導轉連結
  return {
    checkoutUrl: `${env.APP_BASE_URL}/app/billing?checkout=simulated&tx=${txRow.id}`,
    transactionId: txRow.id,
  };
}

export interface VerifiedPaymentWebhookEvent {
  provider: WebhookProvider;
  providerEventId: string;
  eventType: string;
  transactionId: string | null;
  providerTxId: string | null;
  tenantId: string | null;
  itemType: BillingItemType | null;
  feeTwd: number;
  isPaymentSucceeded: boolean;
}

function isValidBillingItemType(raw: unknown): raw is BillingItemType {
  return typeof raw === 'string' && Object.prototype.hasOwnProperty.call(BILLING_CATALOG, raw);
}

/**
 * 驗證 Stripe Webhook Raw Body HMAC-SHA256 簽章與 300 秒防重放視窗（對齊 SDD_SECURITY §6.2）
 */
export function verifyStripeWebhookRawBody(
  rawBody: string,
  stripeSignatureHeader: string | null,
): VerifiedPaymentWebhookEvent {
  const env = getEnv();
  const webhookSecret = env.STRIPE_WEBHOOK_SECRET;

  if (!webhookSecret || !stripeSignatureHeader) {
    throw new AppError('INVALID_SIGNATURE', '缺少必要之 Stripe Webhook 簽章或金鑰設定。');
  }

  let event: Stripe.Event;
  try {
    event = Stripe.webhooks.constructEvent(
      rawBody,
      stripeSignatureHeader,
      webhookSecret,
      WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS,
    );
  } catch {
    throw new AppError('INVALID_SIGNATURE', 'Stripe Webhook 簽章無效或時間戳已過期。');
  }

  const dataObj = event.data.object as unknown as Record<string, unknown>;
  const metadata =
    dataObj && typeof dataObj.metadata === 'object' && dataObj.metadata !== null
      ? (dataObj.metadata as Record<string, unknown>)
      : {};

  const transactionId =
    typeof metadata.transactionId === 'string' ? metadata.transactionId : null;
  const tenantId = typeof metadata.tenantId === 'string' ? metadata.tenantId : null;
  const itemType = isValidBillingItemType(metadata.itemType) ? metadata.itemType : null;
  const providerTxId = typeof dataObj.id === 'string' ? dataObj.id : null;

  const isPaymentSucceeded =
    event.type === 'checkout.session.completed' ||
    event.type === 'payment_intent.succeeded' ||
    event.type === 'invoice.paid';

  // 估算 Stripe 台灣信用卡手續費（約 3.4% + NT$10，四捨五入為整數）
  const spec = itemType ? BILLING_CATALOG[itemType] : null;
  const feeTwd = spec ? Math.round(spec.amountTwd * 0.034 + 10) : 0;

  return {
    provider: 'stripe',
    providerEventId: event.id,
    eventType: event.type,
    transactionId,
    providerTxId,
    tenantId,
    itemType,
    feeTwd,
    isPaymentSucceeded,
  };
}

interface InsertedWebhookRow {
  id: string;
}

interface LockedQuotaRow {
  tenant_id: string;
  plan_ai_remaining: number;
  addon_ai_remaining: number;
}

/**
 * 處理已驗簽之金流 Webhook 事件：
 * 1. 於單一 ACID 交易內以 `webhook_events (provider, provider_event_id)` 唯一鍵防重入冪等去重。
 * 2. 更新 `billing_transactions`、`subscriptions`、`quota_balances` 並寫入 Append-Only `quota_ledger` 與 `audit_logs`。
 */
export async function processVerifiedWebhookEvent(
  event: VerifiedPaymentWebhookEvent,
  sourceIp?: string | null,
): Promise<WebhookAckResponse> {
  const providerUpper = event.provider.toUpperCase();

  return prisma.$transaction(async (tx) => {
    const inserted = await tx.$queryRaw<InsertedWebhookRow[]>`
      INSERT INTO hibi_webhook_events (provider, provider_event_id, event_type, processing_status)
      VALUES (${providerUpper}, ${event.providerEventId}, ${event.eventType}, 'PROCESSING')
      ON CONFLICT (provider, provider_event_id) DO NOTHING
      RETURNING id
    `;

    // 已處理過之重複推送：冪等忽略
    if (inserted.length === 0) {
      return {
        received: true as const,
        deduplicated: true,
      };
    }

    const webhookEventRowId = inserted[0]?.id;

    if (event.isPaymentSucceeded) {
      // 查出對應交易紀錄
      const billingTx = event.transactionId
        ? await tx.billingTransaction.findUnique({ where: { id: event.transactionId } })
        : event.providerTxId
          ? await tx.billingTransaction.findUnique({ where: { providerTxId: event.providerTxId } })
          : null;

      const resolvedTenantId = billingTx?.tenantId ?? event.tenantId;
      const resolvedItemType =
        billingTx && isValidBillingItemType(billingTx.itemType)
          ? billingTx.itemType
          : event.itemType;

      if (resolvedTenantId && resolvedItemType) {
        const spec = BILLING_CATALOG[resolvedItemType];
        const now = new Date();

        // 若交易尚未標記為 PAID 才執行入帳，避免跨事件重複加點
        if (!billingTx || billingTx.status !== 'PAID') {
          if (billingTx) {
            await tx.billingTransaction.update({
              where: { id: billingTx.id },
              data: {
                status: 'PAID',
                paidAt: now,
                feeTwd: event.feeTwd,
                ...(event.providerTxId && !billingTx.providerTxId
                  ? { providerTxId: event.providerTxId }
                  : {}),
              },
            });
          } else {
            await tx.billingTransaction.create({
              data: {
                tenantId: resolvedTenantId,
                receiptNumber: generateReceiptNumber(now),
                itemType: spec.itemType,
                amountTwd: spec.amountTwd,
                feeTwd: event.feeTwd,
                status: 'PAID',
                provider: providerUpper,
                providerTxId: event.providerTxId ?? event.providerEventId,
                paidAt: now,
              },
            });
          }

          // 確保租戶存在 quota_balances 並鎖定該列
          await tx.quotaBalance.upsert({
            where: { tenantId: resolvedTenantId },
            update: {},
            create: { tenantId: resolvedTenantId },
          });

          const lockedRows = await tx.$queryRaw<LockedQuotaRow[]>`
            SELECT tenant_id, plan_ai_remaining, addon_ai_remaining
            FROM hibi_quota_balances
            WHERE tenant_id = ${resolvedTenantId}::uuid
            FOR UPDATE
          `;

          const currentBalance = lockedRows[0];
          const currentAddon = Number(currentBalance?.addon_ai_remaining ?? 0);
          const ledgerKey = `${providerUpper}:${event.providerEventId}`;

          if (spec.kind === 'ADDON' && spec.addonCredits) {
            const nextAddon = currentAddon + spec.addonCredits;
            await tx.quotaBalance.update({
              where: { tenantId: resolvedTenantId },
              data: { addonAiRemaining: nextAddon },
            });

            await tx.quotaLedger.create({
              data: {
                tenantId: resolvedTenantId,
                poolType: 'ADDON',
                entryType: 'ADDON_PURCHASE',
                delta: spec.addonCredits,
                balanceAfter: nextAddon,
                refId: billingTx?.id ?? null,
                idempotencyKey: ledgerKey,
              },
            });

            await tx.auditLog.create({
              data: {
                tenantId: resolvedTenantId,
                actorRole: 'SYSTEM',
                severity: 'INFO',
                action: 'ADDON_CREDITS_GRANTED',
                status: 'SUCCESS',
                resourceType: 'QUOTA_BALANCE',
                resourceId: resolvedTenantId,
                contextJson: {
                  provider: providerUpper,
                  providerEventId: event.providerEventId,
                  sourceIp: sourceIp ?? null,
                },
                detailsJson: {
                  itemType: spec.itemType,
                  creditsAdded: spec.addonCredits,
                  addonBalanceAfter: nextAddon,
                },
              },
            });
          } else if (
            spec.kind === 'SUBSCRIPTION' &&
            spec.planTier &&
            spec.billingCycle &&
            spec.durationDays &&
            spec.planAiLimit !== undefined &&
            spec.activeCampaignLimit !== undefined &&
            spec.monthlyOrderLimit !== undefined
          ) {
            const periodEnd = new Date(now.getTime() + spec.durationDays * 24 * 60 * 60 * 1000);
            const nextMonthlyReset = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

            await tx.subscription.upsert({
              where: { tenantId: resolvedTenantId },
              update: {
                planTier: spec.planTier,
                billingCycle: spec.billingCycle,
                status: 'ACTIVE',
                provider: providerUpper,
                currentPeriodStart: now,
                currentPeriodEnd: periodEnd,
                gracePeriodEndsAt: null,
                cancelAtPeriodEnd: false,
              },
              create: {
                tenantId: resolvedTenantId,
                planTier: spec.planTier,
                billingCycle: spec.billingCycle,
                status: 'ACTIVE',
                provider: providerUpper,
                currentPeriodStart: now,
                currentPeriodEnd: periodEnd,
                cancelAtPeriodEnd: false,
              },
            });

            await tx.quotaBalance.update({
              where: { tenantId: resolvedTenantId },
              data: {
                planAiLimit: spec.planAiLimit,
                planAiRemaining: spec.planAiLimit,
                activeCampaignLimit: spec.activeCampaignLimit,
                monthlyOrderLimit: spec.monthlyOrderLimit,
                periodResetAt: nextMonthlyReset,
              },
            });

            await tx.quotaLedger.create({
              data: {
                tenantId: resolvedTenantId,
                poolType: 'PLAN',
                entryType: 'PLAN_GRANT',
                delta: spec.planAiLimit,
                balanceAfter: spec.planAiLimit,
                refId: billingTx?.id ?? null,
                idempotencyKey: ledgerKey,
              },
            });

            await tx.auditLog.create({
              data: {
                tenantId: resolvedTenantId,
                actorRole: 'SYSTEM',
                severity: 'INFO',
                action: 'SUBSCRIPTION_ACTIVATED',
                status: 'SUCCESS',
                resourceType: 'SUBSCRIPTION',
                resourceId: resolvedTenantId,
                contextJson: {
                  provider: providerUpper,
                  providerEventId: event.providerEventId,
                  sourceIp: sourceIp ?? null,
                },
                detailsJson: {
                  itemType: spec.itemType,
                  planTier: spec.planTier,
                  billingCycle: spec.billingCycle,
                  amountTwd: spec.amountTwd,
                },
              },
            });
          }
        }
      }
    }

    if (webhookEventRowId) {
      await tx.webhookEvent.update({
        where: { id: webhookEventRowId },
        data: {
          processingStatus: 'PROCESSED',
          processedAt: new Date(),
        },
      });
    }

    return {
      received: true as const,
      deduplicated: false,
    };
  });
}
