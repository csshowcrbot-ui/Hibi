'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  CreditCard,
  Loader2,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import type {
  BillingCycle,
  CheckoutStatusResponse,
  PlanTier,
  TransactionStatus,
} from '@contracts/types/api';
import { QuotaBar } from '@/components/ui/quota-bar';
import { StateContainer, type ViewState } from '@/components/ui/state-container';
import { StatusBadge } from '@/components/ui/status-badge';
import { formatDate } from '@/components/ui/format';
import { apiClient, isApiClientError } from '@/lib/api-client';

const POLL_INTERVAL_MS = 2000;
const MAX_POLL_ATTEMPTS = 15;

type ResultDisplayStatus = TransactionStatus | 'EXPIRED';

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

function ResultSkeleton() {
  return (
    <div
      className="mx-auto max-w-2xl space-y-5"
      aria-busy="true"
      aria-label="載入結帳結果中"
    >
      <div className="h-56 animate-pulse rounded-2xl bg-slate-200/80" />
      <div className="h-36 animate-pulse rounded-2xl bg-slate-200/80" />
    </div>
  );
}

function BillingResultContent() {
  const searchParams = useSearchParams();
  const transactionId =
    searchParams.get('transactionId')?.trim() || searchParams.get('tx')?.trim() || '';

  const [viewState, setViewState] = useState<ViewState>(() =>
    transactionId ? 'loading' : 'empty',
  );
  const [displayStatus, setDisplayStatus] = useState<ResultDisplayStatus>('PENDING');
  const [resultData, setResultData] = useState<CheckoutStatusResponse | null>(null);
  const [pollCount, setPollCount] = useState<number>(0);
  const [errorMessage, setErrorMessage] = useState<string | undefined>();
  const [retryTrigger, setRetryTrigger] = useState<number>(0);

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearPollTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const handleRestartPolling = useCallback(() => {
    clearPollTimer();
    setResultData(null);
    setDisplayStatus('PENDING');
    setPollCount(0);
    setErrorMessage(undefined);
    setViewState(transactionId ? 'loading' : 'empty');
    setRetryTrigger((prev) => prev + 1);
  }, [clearPollTimer, transactionId]);

  useEffect(() => {
    if (!transactionId) {
      clearPollTimer();
      setViewState('empty');
      return;
    }

    let cancelled = false;
    let attempt = 0;

    const pollOnce = async () => {
      if (cancelled) return;
      attempt += 1;
      setPollCount(attempt);

      try {
        const res = await apiClient.billing.getCheckoutStatus(transactionId);
        if (cancelled) return;

        setResultData(res.data);
        setViewState('normal');

        if (res.data.status === 'PENDING') {
          if (attempt >= MAX_POLL_ATTEMPTS) {
            setDisplayStatus('EXPIRED');
            return;
          }
          setDisplayStatus('PENDING');
          timerRef.current = setTimeout(() => {
            void pollOnce();
          }, POLL_INTERVAL_MS);
          return;
        }

        // PAID / FAILED / REFUNDED：終止輪詢
        setDisplayStatus(res.data.status);
      } catch (err) {
        if (cancelled) return;
        setErrorMessage(
          isApiClientError(err)
            ? err.message
            : '無法查詢金流結帳狀態，請檢查網路連線後再試。',
        );
        setViewState('error');
      }
    };

    void pollOnce();

    return () => {
      cancelled = true;
      clearPollTimer();
    };
  }, [transactionId, retryTrigger, clearPollTimer]);

  const pollProgressPercent = Math.min(
    100,
    Math.round((pollCount / MAX_POLL_ATTEMPTS) * 100),
  );

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-bold leading-[30px] text-slate-900 lg:text-[28px] lg:leading-9">
            付款結果確認
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            系統將自動與金流服務核對入帳結果，完成後立即開通您的方案與配額。
          </p>
        </div>
        <Link
          href="/app/billing"
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>返回方案頁</span>
        </Link>
      </div>

      <StateContainer
        state={viewState}
        loadingSkeleton={<ResultSkeleton />}
        emptyTitle="缺少交易編號"
        emptyDescription="網址未包含有效的結帳交易編號（transactionId）。若您剛完成付款，請至方案與計費頁面查看歷史交易紀錄。"
        emptyAction={
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/app/billing"
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#E85D2A] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#C94A1C]"
            >
              前往方案訂閱頁
            </Link>
            <Link
              href="/app/dashboard"
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              返回工作台
            </Link>
          </div>
        }
        errorTitle="無法取得交易狀態"
        errorMessage={errorMessage}
        onRetry={handleRestartPolling}
      >
        <div className="space-y-5">
          {/* PENDING：輪詢確認中 */}
          {displayStatus === 'PENDING' ? (
            <section
              role="status"
              aria-live="polite"
              className="rounded-2xl border border-amber-200 bg-white p-6 text-center shadow-2xs"
            >
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-50 text-amber-600">
                <Loader2 className="h-7 w-7 animate-spin" aria-hidden="true" />
              </div>
              <div className="mt-4 flex justify-center">
                <StatusBadge status="PENDING" customLabel="金流核對中" />
              </div>
              <h2 className="mt-3 text-xl font-bold text-slate-900">
                正在確認您的付款結果，請稍候...
              </h2>
              <p className="mt-1.5 text-sm leading-6 text-slate-600">
                請勿關閉此視窗，系統每 2 秒自動向金流端確認入帳狀態。
              </p>

              <div className="mx-auto mt-5 max-w-sm space-y-2">
                <div className="flex items-center justify-between text-xs font-medium text-slate-600 tabular-nums">
                  <span>自動確認進度</span>
                  <span>
                    第 {pollCount} / {MAX_POLL_ATTEMPTS} 次
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-valuenow={pollProgressPercent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={`確認進度第 ${pollCount} 次，共 ${MAX_POLL_ATTEMPTS} 次`}
                  className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200"
                >
                  <div
                    className="h-full rounded-full bg-[#E85D2A] transition-all duration-300"
                    style={{ width: `${pollProgressPercent}%` }}
                  />
                </div>
              </div>

              <p className="mt-4 font-mono text-xs text-slate-500">
                交易編號：{transactionId}
              </p>
            </section>
          ) : null}

          {/* PAID：付款成功 */}
          {displayStatus === 'PAID' ? (
            <section className="space-y-5">
              <div
                role="status"
                className="rounded-2xl border border-emerald-200 bg-white p-6 text-center shadow-2xs"
              >
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                  <CheckCircle2 className="h-8 w-8" aria-hidden="true" />
                </div>
                <div className="mt-4 flex justify-center">
                  <StatusBadge status="PAID" customLabel="付款成功，已立即開通" />
                </div>
                <h2 className="mt-3 text-xl font-bold text-slate-900">
                  感謝您的訂閱！配額已即時入帳
                </h2>
                <p className="mt-1.5 text-sm leading-6 text-slate-600">
                  您的方案權益與 AI 生成額度已同步更新，現在即可返回工作台繼續開團與使用 AI 功能。
                </p>
                <p className="mt-3 font-mono text-xs text-slate-500">
                  交易編號：{transactionId}
                </p>

                <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
                  <Link
                    href="/app/dashboard"
                    className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#E85D2A] px-6 py-2.5 text-sm font-bold text-white transition hover:bg-[#C94A1C]"
                  >
                    返回工作台
                  </Link>
                  <Link
                    href="/app/billing"
                    className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-300 bg-white px-6 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
                  >
                    查看收據與計費紀錄
                  </Link>
                </div>
              </div>

              {/* 更新後的訂閱與配額詳情 */}
              {resultData?.subscription || resultData?.updatedQuota ? (
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <h3 className="text-base font-bold text-slate-900">最新方案與配額狀態</h3>
                    {resultData.subscription ? (
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="rounded-full bg-[#FFF3EE] px-2.5 py-1 font-bold text-[#C94A1C]">
                          {PLAN_LABELS[resultData.subscription.planTier]}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-700">
                          {CYCLE_LABELS[resultData.subscription.billingCycle]}
                        </span>
                        {resultData.subscription.currentPeriodEnd ? (
                          <span className="text-slate-500 tabular-nums">
                            有效期至 {formatDate(resultData.subscription.currentPeriodEnd)}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </div>

                  {resultData.updatedQuota ? (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                      <QuotaBar
                        label="本月方案 AI 配額"
                        used={resultData.updatedQuota.aiUsed}
                        limit={resultData.updatedQuota.aiLimit}
                        unit="次"
                        extraLabel={
                          resultData.updatedQuota.addonCredits > 0
                            ? `加值包 +${resultData.updatedQuota.addonCredits.toLocaleString('zh-TW')}`
                            : undefined
                        }
                        showUpgradeLink={false}
                      />
                      <QuotaBar
                        label="進行中開團"
                        used={resultData.updatedQuota.activeCampaigns}
                        limit={resultData.updatedQuota.campaignLimit}
                        unit="檔"
                        showUpgradeLink={false}
                      />
                      <QuotaBar
                        label="本月訂單"
                        used={resultData.updatedQuota.monthlyOrders}
                        limit={resultData.updatedQuota.monthlyOrderLimit}
                        unit="筆"
                        showUpgradeLink={false}
                      />
                    </div>
                  ) : null}
                </div>
              ) : null}
            </section>
          ) : null}

          {/* FAILED / REFUNDED：付款失敗或已退款 */}
          {displayStatus === 'FAILED' || displayStatus === 'REFUNDED' ? (
            <section
              role="alert"
              className="rounded-2xl border border-red-200 bg-white p-6 text-center shadow-2xs"
            >
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-red-100 text-red-700">
                <XCircle className="h-8 w-8" aria-hidden="true" />
              </div>
              <div className="mt-4 flex justify-center">
                <StatusBadge status={displayStatus} />
              </div>
              <h2 className="mt-3 text-xl font-bold text-slate-900">
                {displayStatus === 'REFUNDED' ? '此筆交易已辦理退款' : '付款未完成或遭發卡行拒絕'}
              </h2>
              <p className="mt-1.5 text-sm leading-6 text-slate-600">
                {displayStatus === 'REFUNDED'
                  ? '此筆付款款項已退回原付款方式，您的方案未進行變更。'
                  : '本次結帳未能完成扣款，請確認卡片額度與驗證資訊後重新結帳。'}
              </p>
              <p className="mt-3 font-mono text-xs text-slate-500">
                交易編號：{transactionId}
              </p>

              <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
                <Link
                  href="/app/billing"
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#E85D2A] px-6 py-2.5 text-sm font-bold text-white transition hover:bg-[#C94A1C]"
                >
                  <CreditCard className="h-4 w-4" aria-hidden="true" />
                  <span>重新結帳</span>
                </Link>
                <Link
                  href="/app/dashboard"
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-300 bg-white px-6 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  返回工作台
                </Link>
              </div>
            </section>
          ) : null}

          {/* EXPIRED：輪詢逾時仍為 PENDING */}
          {displayStatus === 'EXPIRED' ? (
            <section
              role="status"
              className="rounded-2xl border border-amber-300 bg-white p-6 text-center shadow-2xs"
            >
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-100 text-amber-800">
                <AlertTriangle className="h-8 w-8" aria-hidden="true" />
              </div>
              <div className="mt-4 flex justify-center">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900">
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>確認逾時（尚未收到入帳通知）</span>
                </span>
              </div>
              <h2 className="mt-3 text-xl font-bold text-slate-900">
                金流回報仍在處理中，或結帳已逾時取消
              </h2>
              <p className="mt-1.5 text-sm leading-6 text-slate-600">
                我們已連續查詢 {MAX_POLL_ATTEMPTS} 次（約 30 秒）仍未收到金流完成通知。
                若您已完成刷卡，系統會在收到通知後自動補發配額，無需重複下單；您也可以點擊下方按鈕重新確認。
              </p>
              <p className="mt-3 font-mono text-xs text-slate-500">
                交易編號：{transactionId}
              </p>

              <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
                <button
                  type="button"
                  onClick={handleRestartPolling}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#E85D2A] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-[#C94A1C]"
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  <span>重新查詢狀態</span>
                </button>
                <Link
                  href="/app/billing"
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  重新結帳
                </Link>
                <Link
                  href="/app/dashboard"
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  返回工作台
                </Link>
              </div>
            </section>
          ) : null}
        </div>
      </StateContainer>
    </div>
  );
}

export default function BillingResultPage() {
  return (
    <Suspense fallback={<ResultSkeleton />}>
      <BillingResultContent />
    </Suspense>
  );
}
