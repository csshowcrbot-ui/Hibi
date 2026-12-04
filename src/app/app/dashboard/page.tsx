'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Circle, ClipboardCheck, Link2, MessageSquareText, Sparkles } from 'lucide-react';
import type { DashboardSummaryResponse } from '@contracts/types/api';
import { StateContainer, type ViewState } from '@/components/ui/state-container';
import { QuotaBar } from '@/components/ui/quota-bar';
import { CopyButton } from '@/components/ui/copy-button';
import { FinopsBanner } from '@/components/ui/paywall-modal';
import { buildPublicCampaignUrl, formatCountdown, formatTwd } from '@/components/ui/format';
import { apiClient, isApiClientError } from '@/lib/api-client';

function DashboardSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="載入中">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-24 animate-pulse rounded-xl bg-slate-200/80" />
        ))}
      </div>
      <div className="h-24 animate-pulse rounded-xl bg-slate-200/80" />
      <div className="h-48 animate-pulse rounded-xl bg-slate-200/80" />
    </div>
  );
}

export default function DashboardPage() {
  const [state, setState] = useState<ViewState>('loading');
  const [data, setData] = useState<DashboardSummaryResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | undefined>();

  const load = useCallback(async () => {
    setState('loading');
    try {
      const res = await apiClient.dashboard.getSummary();
      setData(res.data);
      setState('normal');
    } catch (err) {
      setErrorMessage(isApiClientError(err) ? err.message : undefined);
      setState('error');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const isNewbie =
    data !== null && data.summary.totalOrders === 0 && data.activeCampaignList.length === 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[22px] font-bold leading-[30px] text-slate-900 lg:text-[28px] lg:leading-9">
          歡迎回來
        </h1>
        <Link
          href="/app/campaigns/new"
          className="inline-flex min-h-[44px] items-center rounded-lg bg-[#E85D2A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#C94A1C]"
        >
          + 快速建立開團
        </Link>
      </div>

      {data?.subscriptionStatus === 'PAST_DUE' ? (
        <div role="status" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          續費扣款失敗，請儘速更新付款方式，逾期將自動降級為 Free（歷史訂單保留唯讀 90 天不刪除）。{' '}
          <Link href="/app/billing" className="font-semibold text-[#E85D2A] underline">
            前往處理
          </Link>
        </div>
      ) : null}
      {data ? <FinopsBanner mode={data.finopsMode} compact /> : null}

      <StateContainer
        state={state}
        loadingSkeleton={<DashboardSkeleton />}
        errorTitle="無法載入營收統計"
        errorMessage={errorMessage ?? '請檢查網路連線後重新整理。側邊導覽仍可正常使用。'}
        onRetry={() => void load()}
      >
        {data ? (
          <div className="space-y-5">
            {/* KPI */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[
                { label: '總訂單數', value: `${data.summary.totalOrders.toLocaleString('zh-TW')} 筆` },
                { label: '預估總營收', value: formatTwd(data.summary.estimatedRevenueTwd) },
                { label: '已核銷實收', value: formatTwd(data.summary.reconciledRevenueTwd) },
                { label: '待催款金額', value: formatTwd(data.summary.pendingCollectionTwd) },
              ].map((kpi) => (
                <div key={kpi.label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
                  <p className="text-xs font-medium text-slate-500">{kpi.label}</p>
                  <p className="mt-1.5 text-2xl font-bold tabular-nums text-slate-900 lg:text-[30px]">
                    {kpi.value}
                  </p>
                </div>
              ))}
            </div>

            {/* 配額 */}
            <section className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs md:grid-cols-3">
              <div className="md:col-span-3 flex items-center justify-between">
                <p className="text-sm font-bold text-slate-900">
                  方案：<span className="text-[#E85D2A]">{data.quota.planTier}</span>
                </p>
                <Link href="/app/billing" className="text-sm font-semibold text-[#E85D2A] hover:underline">
                  加值／升級
                </Link>
              </div>
              <QuotaBar
                label="AI 額度"
                used={data.quota.aiUsed}
                limit={data.quota.aiLimit}
                extraLabel={data.quota.addonCredits > 0 ? `加值 +${data.quota.addonCredits}` : undefined}
              />
              <QuotaBar label="進行中開團" used={data.quota.activeCampaigns} limit={data.quota.campaignLimit} unit="檔" />
              <QuotaBar label="本月訂單" used={data.quota.monthlyOrders} limit={data.quota.monthlyOrderLimit} unit="筆" />
            </section>

            {/* 新手引導 */}
            {isNewbie ? (
              <section className="rounded-xl border border-[#E85D2A]/30 bg-[#FFF3EE] p-5">
                <h2 className="text-lg font-bold text-slate-900">3 步快速上手</h2>
                <ol className="mt-3 space-y-2.5 text-sm text-slate-800">
                  {[
                    { label: '設定收款指引', href: '/app/settings' },
                    { label: '用 AI 寫第一篇團購文案', href: '/app/ai-studio' },
                    { label: '建立首檔開團連結', href: '/app/campaigns/new' },
                  ].map((step, idx) => (
                    <li key={step.href} className="flex items-center gap-2.5">
                      <Circle className="h-5 w-5 text-[#E85D2A]" aria-hidden="true" />
                      <Link href={step.href} className="font-semibold hover:underline">
                        {idx + 1}. {step.label}
                      </Link>
                    </li>
                  ))}
                </ol>
                <Link
                  href="/app/campaigns/new"
                  className="mt-4 inline-flex min-h-[48px] items-center rounded-xl bg-[#E85D2A] px-6 py-3 text-base font-bold text-white hover:bg-[#C94A1C]"
                >
                  3 分鐘建立第一個開團連結
                </Link>
              </section>
            ) : null}

            {/* 快速捷徑 */}
            <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[
                { href: '/app/ai-studio', label: 'AI 寫文案', icon: Sparkles },
                { href: '/app/campaigns/new', label: '新開團連結', icon: Link2 },
                { href: '/app/campaigns', label: '解析 +1 喊單', icon: MessageSquareText },
                { href: '/app/campaigns', label: '末五碼對帳', icon: ClipboardCheck },
              ].map((s) => {
                const Icon = s.icon;
                return (
                  <Link
                    key={s.label}
                    href={s.href}
                    className="flex min-h-[72px] flex-col items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white p-3 text-sm font-semibold text-slate-800 shadow-2xs hover:border-[#E85D2A]"
                  >
                    <Icon className="h-5 w-5 text-[#E85D2A]" aria-hidden="true" />
                    {s.label}
                  </Link>
                );
              })}
            </section>

            {/* 進行中開團 */}
            <section className="space-y-3">
              <h2 className="text-lg font-bold text-slate-900">進行中的開團活動</h2>
              {data.activeCampaignList.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-600">
                  目前沒有進行中的開團活動。
                </p>
              ) : (
                data.activeCampaignList.map((c) => (
                  <div
                    key={c.id}
                    className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-base font-bold text-slate-900">{c.title}</p>
                      <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                        {formatCountdown(c.closesAt) ?? '未設定結單時間'}｜訂單 {c.orderCount}｜待核銷 {c.pendingReconcileCount}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <CopyButton text={buildPublicCampaignUrl(c.slug)} label="複製連結" />
                      <Link
                        href={`/app/campaigns/${encodeURIComponent(c.id)}`}
                        className="inline-flex min-h-[44px] items-center rounded-lg bg-[#E85D2A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#C94A1C]"
                      >
                        進入管理
                      </Link>
                    </div>
                  </div>
                ))
              )}
            </section>
          </div>
        ) : null}
      </StateContainer>
      <span className="sr-only">
        <CheckCircle2 aria-hidden="true" />
      </span>
    </div>
  );
}
