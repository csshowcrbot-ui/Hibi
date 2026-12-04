'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Check,
  Clock,
  CreditCard,
  Crown,
  Flame,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import type {
  BillingCycle,
  BillingItemType,
  BillingOverviewResponse,
  PlanTier,
  SubscriptionStatus,
} from '@contracts/types/api';
import { QuotaBar } from '@/components/ui/quota-bar';
import { StateContainer, type ViewState } from '@/components/ui/state-container';
import { StatusBadge } from '@/components/ui/status-badge';
import { useToast } from '@/components/ui/toast';
import { formatDate, formatDateTime, formatTwd } from '@/components/ui/format';
import { apiClient, generateIdempotencyKey, isApiClientError } from '@/lib/api-client';

const EARLY_BIRD_TOTAL_CAP = 30;
const EARLY_BIRD_PRICE_TWD = 3990;
const EARLY_BIRD_ORIGINAL_TWD = 14900;
const ADDON_PRICE_TWD = 290;
const ADDON_CREDITS = 200;

const PLAN_LABELS: Record<PlanTier, string> = {
  FREE: 'Free 體驗版',
  STARTER: 'Starter 輕量版',
  PRO: 'Pro 專業版',
};

const CYCLE_LABELS: Record<BillingCycle, string> = {
  NONE: '免費方案',
  MONTHLY: '月繳',
  YEARLY: '年繳',
  EARLY_BIRD: '創始早鳥年繳',
};

const SUBSCRIPTION_STATUS_LABELS: Record<
  SubscriptionStatus,
  { label: string; className: string }
> = {
  ACTIVE: {
    label: '使用中',
    className: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  },
  PAST_DUE: {
    label: '扣款逾期',
    className: 'border-amber-300 bg-amber-50 text-amber-900',
  },
  CANCELLED: {
    label: '已取消',
    className: 'border-slate-200 bg-slate-100 text-slate-700',
  },
};

const ITEM_TYPE_LABELS: Record<BillingItemType, string> = {
  STARTER_MONTHLY: 'Starter 輕量月繳方案',
  STARTER_YEARLY: 'Starter 輕量年繳方案',
  PRO_MONTHLY: 'Pro 專業月繳方案',
  PRO_YEARLY: 'Pro 專業年繳方案',
  EARLY_BIRD_YEARLY: '創始早鳥 Pro 年繳方案',
  ADDON_200: 'AI 點數加值包（+200 次）',
};

interface PlanCardConfig {
  readonly tier: PlanTier;
  readonly name: string;
  readonly tagline: string;
  readonly monthlyPriceTwd: number;
  readonly yearlyPriceTwd: number;
  readonly monthlyItemType: BillingItemType | null;
  readonly yearlyItemType: BillingItemType | null;
  readonly highlight?: boolean;
  readonly badge?: string;
  readonly features: readonly string[];
}

const PLAN_CARDS: readonly PlanCardConfig[] = [
  {
    tier: 'FREE',
    name: 'Free 體驗版',
    tagline: '適合剛起步測試團購流程的微商賣家',
    monthlyPriceTwd: 0,
    yearlyPriceTwd: 0,
    monthlyItemType: null,
    yearlyItemType: null,
    features: [
      '每月 10 次 AI 文案／客服／喊單解析',
      '同時進行中開團上限 1 檔',
      '每月訂單上限 30 筆',
      '免登入公開下單連結與末五碼對帳',
      '公開頁面顯示 Hibi 品牌標示',
    ],
  },
  {
    tier: 'STARTER',
    name: 'Starter 輕量版',
    tagline: '高 CP 值主力方案，告別熬夜人工抄單與對帳',
    monthlyPriceTwd: 590,
    yearlyPriceTwd: 5900,
    monthlyItemType: 'STARTER_MONTHLY',
    yearlyItemType: 'STARTER_YEARLY',
    highlight: true,
    badge: '最受歡迎',
    features: [
      '每月 100 次 AI 文案／客服／+1 喊單解析',
      '同時進行中開團上限 5 檔',
      '每月訂單上限 500 筆',
      '完整末五碼智慧對帳與一鍵催款範本',
      '支援隨時加購 AI 點數加值包',
    ],
  },
  {
    tier: 'PRO',
    name: 'Pro 專業版',
    tagline: '專為高流量團爸團媽與多檔並開團隊打造',
    monthlyPriceTwd: 1490,
    yearlyPriceTwd: 14900,
    monthlyItemType: 'PRO_MONTHLY',
    yearlyItemType: 'PRO_YEARLY',
    badge: '品牌去標',
    features: [
      '每月 400 次 AI 文案／客服／+1 喊單解析',
      '同時進行中開團高達 999 檔',
      '每月訂單上限 5,000 筆',
      '可隱藏公開下單頁 Hibi 品牌浮水印',
      '優先算力通道與完整稽核保護',
    ],
  },
];

/**
 * 驗證金流導轉網址安全性（嚴格排除 javascript: / data: 等危險協議）
 */
function isSafeCheckoutUrl(rawUrl: string): boolean {
  if (rawUrl.startsWith('/') && !rawUrl.startsWith('//')) {
    return true;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'https:') {
      return true;
    }
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function BillingSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="載入訂閱與計費資訊中">
      <div className="h-44 animate-pulse rounded-2xl bg-slate-200/80" />
      <div className="h-32 animate-pulse rounded-2xl bg-slate-200/80" />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {[0, 1, 2].map((idx) => (
          <div key={idx} className="h-80 animate-pulse rounded-2xl bg-slate-200/80" />
        ))}
      </div>
      <div className="h-48 animate-pulse rounded-2xl bg-slate-200/80" />
    </div>
  );
}

export default function BillingPage() {
  const { showToast } = useToast();
  const [viewState, setViewState] = useState<ViewState>('loading');
  const [data, setData] = useState<BillingOverviewResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | undefined>();
  const [billingPeriod, setBillingPeriod] = useState<'MONTHLY' | 'YEARLY'>('MONTHLY');
  const [checkingOutItem, setCheckingOutItem] = useState<BillingItemType | null>(null);

  const loadOverview = useCallback(async () => {
    setViewState('loading');
    setErrorMessage(undefined);
    try {
      const res = await apiClient.billing.getOverview();
      setData(res.data);
      setViewState('normal');
    } catch (err) {
      setErrorMessage(
        isApiClientError(err) ? err.message : '無法載入方案與計費資訊，請稍後再試。',
      );
      setViewState('error');
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleCheckout = useCallback(
    async (itemType: BillingItemType) => {
      if (checkingOutItem !== null) return;
      setCheckingOutItem(itemType);
      const idempotencyKey = generateIdempotencyKey();

      try {
        const res = await apiClient.billing.createCheckout({ itemType }, idempotencyKey);
        const { checkoutUrl } = res.data;

        if (!isSafeCheckoutUrl(checkoutUrl)) {
          showToast({
            variant: 'error',
            title: '結帳連結驗證失敗',
            description: '系統偵測到無效的導轉網址，請聯繫客服或稍後重試。',
          });
          setCheckingOutItem(null);
          return;
        }

        showToast({
          variant: 'info',
          title: '正在前往安全結帳頁面',
          description: `品項：${ITEM_TYPE_LABELS[itemType]}`,
        });
        window.location.assign(checkoutUrl);
      } catch (err) {
        if (isApiClientError(err)) {
          showToast({
            variant: 'error',
            title: '建立結帳失敗',
            description: err.message,
          });
          if (err.code === 'EARLY_BIRD_SOLD_OUT') {
            void loadOverview();
          }
        } else {
          showToast({
            variant: 'error',
            title: '無法連線至金流服務',
            description: '請檢查網路狀態後再試一次。',
          });
        }
        setCheckingOutItem(null);
      }
    },
    [checkingOutItem, loadOverview, showToast],
  );

  const earlyBirdRemaining = data?.earlyBirdRemaining ?? 0;
  const earlyBirdSold = Math.max(0, EARLY_BIRD_TOTAL_CAP - earlyBirdRemaining);
  const earlyBirdSoldPercent = Math.min(
    100,
    Math.round((earlyBirdSold / EARLY_BIRD_TOTAL_CAP) * 100),
  );

  return (
    <div className="space-y-6">
      {/* 頁首 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-bold leading-[30px] text-slate-900 lg:text-[28px] lg:leading-9">
            方案訂閱與點數加值
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            管理您的訂閱等級、AI 配額使用量與歷史交易收據，所有方案皆以新台幣計價。
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={viewState === 'loading' || checkingOutItem !== null}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw
            className={`h-4 w-4 ${viewState === 'loading' ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>重新整理</span>
        </button>
      </div>

      <StateContainer
        state={viewState}
        loadingSkeleton={<BillingSkeleton />}
        errorTitle="無法載入訂閱與計費資料"
        errorMessage={errorMessage}
        onRetry={() => void loadOverview()}
      >
        {data ? (
          <div className="space-y-6">
            {/* 逾期警示橫幅 */}
            {data.subscription.status === 'PAST_DUE' ? (
              <div
                role="alert"
                className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
              >
                <AlertTriangle
                  className="mt-0.5 h-5 w-5 shrink-0 text-amber-700"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <p className="font-bold">續費扣款失敗，請儘速重新完成付款</p>
                  <p className="leading-6">
                    {data.subscription.gracePeriodEndsAt
                      ? `寬限期將於 ${formatDateTime(data.subscription.gracePeriodEndsAt)} 結束，`
                      : ''}
                    逾期後將自動降級為 Free 體驗版（既有歷史訂單將完整保留唯讀 90 天不刪除）。
                  </p>
                </div>
              </div>
            ) : null}

            {/* 目前訂閱狀態與配額使用量 */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-lg font-bold text-slate-900">
                      <Crown className="h-5 w-5 text-[#E85D2A]" aria-hidden="true" />
                      {PLAN_LABELS[data.subscription.planTier]}
                    </span>
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${SUBSCRIPTION_STATUS_LABELS[data.subscription.status].className}`}
                    >
                      {SUBSCRIPTION_STATUS_LABELS[data.subscription.status].label}
                    </span>
                    <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                      {CYCLE_LABELS[data.subscription.billingCycle]}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 tabular-nums">
                    {data.subscription.currentPeriodEnd
                      ? `目前週期到期日：${formatDate(data.subscription.currentPeriodEnd)}`
                      : '目前使用免費體驗方案，隨時可升級解鎖更高額度。'}
                    {data.quota.periodResetAt
                      ? ` ｜ AI 月配額下次重置：${formatDate(data.quota.periodResetAt)}`
                      : ''}
                  </p>
                  {data.subscription.cancelAtPeriodEnd ? (
                    <p className="text-xs font-medium text-amber-700">
                      已設定於本期結束後不自動續訂，到期後將轉為 Free 方案。
                    </p>
                  ) : null}
                </div>

                <div className="rounded-xl border border-[#E85D2A]/20 bg-[#FFF3EE] px-4 py-2.5 text-right">
                  <p className="text-xs font-medium text-[#8F2D0B]">剩餘可用 AI 總次數</p>
                  <p className="text-2xl font-bold tabular-nums text-[#E85D2A]">
                    {(data.quota.planAiRemaining + data.quota.addonCredits).toLocaleString('zh-TW')}
                    <span className="ml-1 text-xs font-semibold text-slate-600">次</span>
                  </p>
                  <p className="text-[11px] text-slate-600 tabular-nums">
                    方案剩餘 {data.quota.planAiRemaining.toLocaleString('zh-TW')} ＋ 加值包{' '}
                    {data.quota.addonCredits.toLocaleString('zh-TW')}
                  </p>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
                <QuotaBar
                  label="本月方案 AI 配額"
                  used={data.quota.aiUsed}
                  limit={data.quota.aiLimit}
                  unit="次"
                  extraLabel={
                    data.quota.addonCredits > 0
                      ? `加值包 +${data.quota.addonCredits.toLocaleString('zh-TW')}`
                      : undefined
                  }
                  showUpgradeLink={false}
                />
                <QuotaBar
                  label="進行中開團活動"
                  used={data.quota.activeCampaigns}
                  limit={data.quota.campaignLimit}
                  unit="檔"
                  showUpgradeLink={false}
                />
                <QuotaBar
                  label="本月累計訂單"
                  used={data.quota.monthlyOrders}
                  limit={data.quota.monthlyOrderLimit}
                  unit="筆"
                  showUpgradeLink={false}
                />
              </div>
            </section>

            {/* 創始早鳥 Pro 年繳限時倒數橫幅 */}
            <section className="relative overflow-hidden rounded-2xl border-2 border-[#E85D2A] bg-gradient-to-br from-[#FFF3EE] via-white to-amber-50/70 p-5 shadow-2xs">
              <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#E85D2A] px-3 py-1 text-xs font-bold text-white">
                      <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                      創始早鳥限量 30 名
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-xs font-bold tabular-nums text-amber-950">
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                      {earlyBirdRemaining > 0
                        ? `僅剩 ${earlyBirdRemaining} 個名額`
                        : '限量名額已全數售罄'}
                    </span>
                  </div>

                  <h2 className="text-xl font-bold text-slate-900">
                    創始早鳥 Pro 年繳方案 — 完整 Pro 規格一次鎖定一年
                  </h2>
                  <p className="text-sm leading-6 text-slate-700">
                    享有每月 400 次 AI 額度、999 檔同時開團、5,000 筆月訂單與隱藏品牌浮水印，
                    平均每月只要{' '}
                    <strong className="tabular-nums text-[#C94A1C]">
                      {formatTwd(Math.round(EARLY_BIRD_PRICE_TWD / 12))}
                    </strong>
                    。
                  </p>

                  {/* 名額進度條 */}
                  <div className="max-w-md space-y-1 pt-1">
                    <div className="flex items-center justify-between text-xs font-semibold text-slate-700 tabular-nums">
                      <span>
                        已搶購 {earlyBirdSold} / {EARLY_BIRD_TOTAL_CAP} 名
                      </span>
                      <span className="text-[#C94A1C]">剩餘 {earlyBirdRemaining} 名</span>
                    </div>
                    <div
                      role="progressbar"
                      aria-valuenow={earlyBirdSoldPercent}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label={`早鳥名額已售出 ${earlyBirdSoldPercent}%`}
                      className="h-2.5 w-full overflow-hidden rounded-full bg-amber-200/80"
                    >
                      <div
                        className="h-full rounded-full bg-[#E85D2A] transition-all duration-300"
                        style={{ width: `${earlyBirdSoldPercent}%` }}
                      />
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 flex-col items-start gap-2 rounded-xl border border-[#E85D2A]/20 bg-white/90 p-4 lg:items-end">
                  <p className="text-xs text-slate-500 line-through tabular-nums">
                    原價 {formatTwd(EARLY_BIRD_ORIGINAL_TWD)} / 年
                  </p>
                  <p className="text-3xl font-extrabold tabular-nums text-[#E85D2A]">
                    {formatTwd(EARLY_BIRD_PRICE_TWD)}
                    <span className="ml-1 text-sm font-semibold text-slate-600">/ 年</span>
                  </p>
                  <button
                    type="button"
                    disabled={earlyBirdRemaining <= 0 || checkingOutItem !== null}
                    onClick={() => void handleCheckout('EARLY_BIRD_YEARLY')}
                    className="mt-1 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#E85D2A] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-[#C94A1C] disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600 lg:w-auto"
                  >
                    <Sparkles className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {checkingOutItem === 'EARLY_BIRD_YEARLY'
                        ? '正在前往結帳...'
                        : earlyBirdRemaining > 0
                          ? '立即搶購早鳥年繳'
                          : '早鳥名額已售罄'}
                    </span>
                  </button>
                </div>
              </div>
            </section>

            {/* 方案比較卡片區 */}
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">選擇最適合您的方案</h2>
                  <p className="text-sm text-slate-600">
                    升級立即生效，配額即時入帳；選擇年繳再省 2 個月費用。
                  </p>
                </div>

                {/* 月繳 / 年繳切換 */}
                <div
                  role="group"
                  aria-label="計費週期切換"
                  className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1"
                >
                  <button
                    type="button"
                    onClick={() => setBillingPeriod('MONTHLY')}
                    className={`min-h-[44px] rounded-lg px-4 text-sm font-semibold transition ${
                      billingPeriod === 'MONTHLY'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    月繳方案
                  </button>
                  <button
                    type="button"
                    onClick={() => setBillingPeriod('YEARLY')}
                    className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-4 text-sm font-semibold transition ${
                      billingPeriod === 'YEARLY'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span>年繳方案</span>
                    <span className="rounded-full bg-[#FFF3EE] px-2 py-0.5 text-[11px] font-bold text-[#C94A1C]">
                      省 2 個月
                    </span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                {PLAN_CARDS.map((plan) => {
                  const isCurrentTier = data.subscription.planTier === plan.tier;
                  const priceTwd =
                    billingPeriod === 'YEARLY' ? plan.yearlyPriceTwd : plan.monthlyPriceTwd;
                  const targetItemType =
                    billingPeriod === 'YEARLY' ? plan.yearlyItemType : plan.monthlyItemType;
                  const isSubmittingThis =
                    targetItemType !== null && checkingOutItem === targetItemType;

                  return (
                    <div
                      key={plan.tier}
                      className={`flex flex-col justify-between rounded-2xl border bg-white p-5 shadow-2xs ${
                        plan.highlight
                          ? 'border-2 border-[#E85D2A] ring-2 ring-[#E85D2A]/10'
                          : 'border-slate-200'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-lg font-bold text-slate-900">{plan.name}</h3>
                          {plan.badge ? (
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                                plan.highlight
                                  ? 'bg-[#E85D2A] text-white'
                                  : 'bg-slate-900 text-white'
                              }`}
                            >
                              {plan.badge}
                            </span>
                          ) : isCurrentTier ? (
                            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                              目前方案
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-1.5 text-xs leading-5 text-slate-600">{plan.tagline}</p>

                        <div className="mt-4 border-b border-slate-100 pb-4">
                          <p className="text-3xl font-extrabold tabular-nums text-slate-900">
                            {formatTwd(priceTwd)}
                            <span className="ml-1 text-sm font-medium text-slate-500">
                              {plan.tier === 'FREE'
                                ? '/ 永久免費'
                                : billingPeriod === 'YEARLY'
                                  ? '/ 年'
                                  : '/ 月'}
                            </span>
                          </p>
                          {plan.tier !== 'FREE' && billingPeriod === 'YEARLY' ? (
                            <p className="mt-1 text-xs font-medium text-emerald-700 tabular-nums">
                              折合每月約 {formatTwd(Math.round(priceTwd / 12))}（已現省{' '}
                              {formatTwd(plan.monthlyPriceTwd * 2)}）
                            </p>
                          ) : (
                            <p className="mt-1 text-xs text-slate-500">
                              {plan.tier === 'FREE'
                                ? '免綁信用卡，隨時可依需求升級'
                                : '可隨時升級，不綁定長期合約'}
                            </p>
                          )}
                        </div>

                        <ul className="mt-4 space-y-2.5 text-sm text-slate-700">
                          {plan.features.map((feat) => (
                            <li key={feat} className="flex items-start gap-2">
                              <Check
                                className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600"
                                aria-hidden="true"
                              />
                              <span className="leading-5">{feat}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      <div className="mt-6">
                        {targetItemType === null ? (
                          <button
                            type="button"
                            disabled
                            className="min-h-[44px] w-full cursor-default rounded-xl border border-slate-200 bg-slate-100 px-4 py-2.5 text-sm font-semibold text-slate-500"
                          >
                            {isCurrentTier ? '目前使用中' : '免費預設方案'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={checkingOutItem !== null}
                            onClick={() => void handleCheckout(targetItemType)}
                            className={`inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                              plan.highlight
                                ? 'bg-[#E85D2A] text-white hover:bg-[#C94A1C]'
                                : 'bg-slate-900 text-white hover:bg-slate-800'
                            }`}
                          >
                            <CreditCard className="h-4 w-4" aria-hidden="true" />
                            <span>
                              {isSubmittingThis
                                ? '正在前往結帳...'
                                : isCurrentTier
                                  ? `續訂／變更為${billingPeriod === 'YEARLY' ? '年繳' : '月繳'}`
                                  : `立即訂閱 ${plan.name}`}
                            </span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* AI 點數加值包 */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3.5">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#FFF3EE] text-[#E85D2A]">
                    <Zap className="h-6 w-6" aria-hidden="true" />
                  </div>
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-bold text-slate-900">
                        AI 點數加值包（+{ADDON_CREDITS} 次）
                      </h2>
                      <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                        永不過期
                      </span>
                    </div>
                    <p className="text-sm leading-6 text-slate-600">
                      臨時爆單、大檔期文案不夠用？單次加購即可獲得{' '}
                      <strong className="tabular-nums text-slate-900">+{ADDON_CREDITS} 次</strong>{' '}
                      AI 生成額度，系統會優先扣除每月方案配額，用完後才會動用加值包。
                    </p>
                    <p className="text-xs font-medium text-slate-500 tabular-nums">
                      您目前的加值包餘額：{data.quota.addonCredits.toLocaleString('zh-TW')} 次
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
                  <p className="text-2xl font-extrabold tabular-nums text-slate-900">
                    {formatTwd(ADDON_PRICE_TWD)}
                    <span className="ml-1 text-xs font-medium text-slate-500">
                      / +{ADDON_CREDITS} 次
                    </span>
                  </p>
                  <button
                    type="button"
                    disabled={checkingOutItem !== null}
                    onClick={() => void handleCheckout('ADDON_200')}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#E85D2A] bg-white px-5 py-2.5 text-sm font-bold text-[#E85D2A] transition hover:bg-[#FFF3EE] disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
                  >
                    <Zap className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {checkingOutItem === 'ADDON_200' ? '正在前往結帳...' : '加購 AI 點數包'}
                    </span>
                  </button>
                </div>
              </div>
            </section>

            {/* 安全結帳說明 */}
            <div className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
              <span>
                所有交易皆透過加密第三方金流處理，Hibi 不會儲存您的信用卡卡號。完成付款後將自動產生報稅收據編號。
              </span>
            </div>

            {/* 歷史交易紀錄 */}
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
                  <Receipt className="h-5 w-5 text-slate-600" aria-hidden="true" />
                  <span>歷史交易紀錄</span>
                </h2>
                <span className="text-xs text-slate-500 tabular-nums">
                  共 {data.transactions.length} 筆
                </span>
              </div>

              <StateContainer
                state={data.transactions.length === 0 ? 'empty' : 'normal'}
                emptyTitle="尚無任何交易紀錄"
                emptyDescription="完成方案升級或 AI 點數加購後，系統會自動在此保存您的交易明細與收據編號。"
              >
                <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[640px] border-collapse text-left text-sm">
                      <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                        <tr>
                          <th className="px-4 py-3">收據編號</th>
                          <th className="px-4 py-3">購買品項</th>
                          <th className="px-4 py-3 text-right">金額</th>
                          <th className="px-4 py-3">狀態</th>
                          <th className="px-4 py-3">時間</th>
                          <th className="px-4 py-3 text-right">操作</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.transactions.map((tx) => (
                          <tr key={tx.id} className="hover:bg-slate-50/70">
                            <td className="px-4 py-3.5 font-mono text-xs font-semibold text-slate-800">
                              {tx.receiptNumber}
                            </td>
                            <td className="px-4 py-3.5 font-medium text-slate-900">
                              {ITEM_TYPE_LABELS[tx.itemType]}
                            </td>
                            <td className="px-4 py-3.5 text-right font-semibold tabular-nums text-slate-900">
                              {formatTwd(tx.amountTwd)}
                            </td>
                            <td className="px-4 py-3.5">
                              <StatusBadge
                                status={tx.status}
                                customLabel={tx.status === 'PAID' ? '已付款' : undefined}
                              />
                            </td>
                            <td className="px-4 py-3.5 text-xs tabular-nums text-slate-600">
                              {formatDateTime(tx.paidAt ?? tx.createdAt)}
                            </td>
                            <td className="px-4 py-3.5 text-right">
                              <Link
                                href={`/app/billing/result?transactionId=${encodeURIComponent(tx.id)}`}
                                className="inline-flex min-h-[36px] items-center rounded-lg px-2.5 text-xs font-semibold text-[#E85D2A] hover:bg-[#FFF3EE]"
                              >
                                查看狀態
                              </Link>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </StateContainer>
            </section>
          </div>
        ) : null}
      </StateContainer>
    </div>
  );
}
