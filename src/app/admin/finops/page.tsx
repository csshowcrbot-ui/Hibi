'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Clock,
  Cpu,
  DollarSign,
  LogOut,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Target,
  TrendingUp,
  Users,
} from 'lucide-react';
import type {
  AdminFinopsOverviewResponse,
  AdminTopTenantUsageDto,
  FinopsKillSwitchMode,
  PlanTier,
} from '@contracts/types/api';
import { useAuth } from '@/components/auth/auth-context';
import { ConfirmModal } from '@/components/ui/confirm-modal';
import { StateContainer, type ViewState } from '@/components/ui/state-container';
import { StatusBadge } from '@/components/ui/status-badge';
import { useToast } from '@/components/ui/toast';
import { formatDateTime, formatTwd, formatUsd } from '@/components/ui/format';
import { apiClient, isApiClientError } from '@/lib/api-client';

const KILL_SWITCH_OPTIONS: readonly {
  readonly mode: FinopsKillSwitchMode;
  readonly title: string;
  readonly description: string;
  readonly activeBorder: string;
  readonly activeBg: string;
}[] = [
  {
    mode: 'NORMAL',
    title: '正常運作（NORMAL）',
    description: '所有方案租戶皆可依配額正常呼叫 AI 文案、客服與喊單解析。',
    activeBorder: 'border-emerald-500 ring-2 ring-emerald-500/15',
    activeBg: 'bg-emerald-50/60',
  },
  {
    mode: 'PAUSE_FREE',
    title: '暫停免費版 AI（PAUSE_FREE）',
    description: '僅暫停 Free 租戶之 AI 生成；付費方案與所有開團對帳 100% 正常運作。',
    activeBorder: 'border-amber-500 ring-2 ring-amber-500/20',
    activeBg: 'bg-amber-50/70',
  },
  {
    mode: 'GLOBAL_PAUSE',
    title: '全站 AI 熔斷（GLOBAL_PAUSE）',
    description: '緊急暫停全站所有 AI 呼叫以阻斷成本外溢；非 AI 開團下單與對帳不受影響。',
    activeBorder: 'border-red-600 ring-2 ring-red-600/20',
    activeBg: 'bg-red-50/70',
  },
];

const KILL_SWITCH_LABELS: Record<FinopsKillSwitchMode, string> = {
  NORMAL: '正常運作（NORMAL）',
  PAUSE_FREE: '暫停免費版 AI（PAUSE_FREE）',
  GLOBAL_PAUSE: '全站 AI 熔斷（GLOBAL_PAUSE）',
};

const PLAN_TIER_LABELS: Record<PlanTier, string> = {
  FREE: 'Free',
  STARTER: 'Starter',
  PRO: 'Pro',
};

const THROTTLE_PRESETS: readonly { readonly minutes: number; readonly label: string }[] = [
  { minutes: 15, label: '15 分鐘' },
  { minutes: 60, label: '1 小時' },
  { minutes: 360, label: '6 小時' },
  { minutes: 1440, label: '24 小時' },
  { minutes: 10080, label: '7 天上限' },
];

const MIN_THROTTLE_MINUTES = 15;
const MAX_THROTTLE_MINUTES = 10080;

function FinopsSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="載入 FinOps 監控資料中">
      <div className="h-36 animate-pulse rounded-2xl bg-slate-200/80" />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-32 animate-pulse rounded-2xl bg-slate-200/80" />
        ))}
      </div>
      <div className="h-64 animate-pulse rounded-2xl bg-slate-200/80" />
      <div className="h-64 animate-pulse rounded-2xl bg-slate-200/80" />
    </div>
  );
}

export default function AdminFinopsPage() {
  const { user, isHydrating, logout } = useAuth();
  const { showToast } = useToast();

  const [viewState, setViewState] = useState<ViewState>('loading');
  const [data, setData] = useState<AdminFinopsOverviewResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | undefined>();
  const [forbiddenMessage, setForbiddenMessage] = useState<string | null>(null);

  // 全域設定表單草稿
  const [draftMode, setDraftMode] = useState<FinopsKillSwitchMode>('NORMAL');
  const [draftWarnCap, setDraftWarnCap] = useState<string>('15');
  const [draftEmergencyCap, setDraftEmergencyCap] = useState<string>('30');
  const [configModalOpen, setConfigModalOpen] = useState<boolean>(false);
  const [isSavingConfig, setIsSavingConfig] = useState<boolean>(false);

  // 單一租戶限流狀態
  const [throttleTarget, setThrottleTarget] = useState<AdminTopTenantUsageDto | null>(null);
  const [throttleMinutesInput, setThrottleMinutesInput] = useState<string>('60');
  const [isThrottling, setIsThrottling] = useState<boolean>(false);

  const loadOverview = useCallback(async () => {
    setViewState('loading');
    setErrorMessage(undefined);
    setForbiddenMessage(null);
    try {
      const res = await apiClient.adminFinops.getOverview();
      setData(res.data);
      setDraftMode(res.data.killSwitchMode);
      setDraftWarnCap(String(res.data.aiCostToday.dailyWarnCapUsd));
      setDraftEmergencyCap(String(res.data.aiCostToday.dailyEmergencyCapUsd));
      setViewState('normal');
    } catch (err) {
      if (isApiClientError(err) && (err.status === 403 || err.code === 'FORBIDDEN')) {
        setForbiddenMessage(err.message || '此監控台僅限系統管理員（SYS_ADMIN）存取。');
        setViewState('error');
        return;
      }
      setErrorMessage(
        isApiClientError(err) ? err.message : '無法載入 FinOps 營運監控資料，請稍後再試。',
      );
      setViewState('error');
    }
  }, []);

  useEffect(() => {
    if (isHydrating) return;
    if (user && user.role !== 'SYS_ADMIN') {
      setForbiddenMessage('您目前的帳號權限無法檢視系統管理員 FinOps 監控台。');
      setViewState('error');
      return;
    }
    void loadOverview();
  }, [isHydrating, user, loadOverview]);

  const parsedWarnCap = Number(draftWarnCap);
  const parsedEmergencyCap = Number(draftEmergencyCap);
  const capsValid =
    Number.isFinite(parsedWarnCap) &&
    Number.isFinite(parsedEmergencyCap) &&
    parsedWarnCap > 0 &&
    parsedEmergencyCap > 0 &&
    parsedEmergencyCap >= parsedWarnCap;

  const hasConfigChanges = useMemo(() => {
    if (!data) return false;
    return (
      draftMode !== data.killSwitchMode ||
      parsedWarnCap !== data.aiCostToday.dailyWarnCapUsd ||
      parsedEmergencyCap !== data.aiCostToday.dailyEmergencyCapUsd
    );
  }, [data, draftMode, parsedWarnCap, parsedEmergencyCap]);

  const parsedThrottleMinutes = Math.round(Number(throttleMinutesInput));
  const throttleMinutesValid =
    Number.isFinite(parsedThrottleMinutes) &&
    parsedThrottleMinutes >= MIN_THROTTLE_MINUTES &&
    parsedThrottleMinutes <= MAX_THROTTLE_MINUTES;

  const handleConfirmUpdateConfig = useCallback(
    async (payload: { confirmKeyword?: 'CONFIRM'; reason?: string }) => {
      if (!data || !capsValid || !payload.confirmKeyword || !payload.reason) return;
      setIsSavingConfig(true);
      try {
        const res = await apiClient.adminFinops.updateConfig({
          killSwitchMode: draftMode,
          dailyWarnCapUsd: Number(parsedWarnCap.toFixed(2)),
          dailyEmergencyCapUsd: Number(parsedEmergencyCap.toFixed(2)),
          confirmKeyword: payload.confirmKeyword,
          reason: payload.reason,
        });
        showToast({
          variant: 'success',
          title: 'FinOps 全域設定已更新',
          description: `稽核編號：${res.data.auditEventId}`,
        });
        setConfigModalOpen(false);
        await loadOverview();
      } catch (err) {
        showToast({
          variant: 'error',
          title: '更新 FinOps 設定失敗',
          description: isApiClientError(err) ? err.message : '請稍後再試。',
        });
      } finally {
        setIsSavingConfig(false);
      }
    },
    [capsValid, data, draftMode, loadOverview, parsedEmergencyCap, parsedWarnCap, showToast],
  );

  const handleConfirmThrottle = useCallback(
    async (payload: { confirmKeyword?: 'CONFIRM'; reason?: string }) => {
      if (!throttleTarget || !throttleMinutesValid || !payload.confirmKeyword || !payload.reason) {
        return;
      }
      setIsThrottling(true);
      try {
        const res = await apiClient.adminFinops.throttleTenant(throttleTarget.tenantId, {
          durationMinutes: parsedThrottleMinutes,
          confirmKeyword: payload.confirmKeyword,
          reason: payload.reason,
        });
        showToast({
          variant: 'success',
          title: '已對高耗用租戶套用暫時限流',
          description: `解除時間：${formatDateTime(res.data.aiThrottledUntil)}（稽核：${res.data.auditEventId}）`,
        });
        setThrottleTarget(null);
        await loadOverview();
      } catch (err) {
        showToast({
          variant: 'error',
          title: '套用租戶限流失敗',
          description: isApiClientError(err) ? err.message : '請稍後再試。',
        });
      } finally {
        setIsThrottling(false);
      }
    },
    [loadOverview, parsedThrottleMinutes, showToast, throttleMinutesValid, throttleTarget],
  );

  const debtPercentClamped = Math.min(100, Math.max(0, data?.debtProgress.percent ?? 0));
  const totalPaidTenants = data
    ? data.financial.paidTenants.starter +
      data.financial.paidTenants.pro +
      data.financial.paidTenants.earlyBird
    : 0;

  const aiEmergencyCap = Math.max(0.01, data?.aiCostToday.dailyEmergencyCapUsd ?? 1);
  const aiCostPercent = data
    ? Math.min(100, Math.round((data.aiCostToday.usd / aiEmergencyCap) * 100))
    : 0;
  const aiWarnMarkerPercent = data
    ? Math.min(100, Math.round((data.aiCostToday.dailyWarnCapUsd / aiEmergencyCap) * 100))
    : 50;
  const aiCostLevel: 'normal' | 'warn' | 'emergency' = !data
    ? 'normal'
    : data.aiCostToday.usd >= data.aiCostToday.dailyEmergencyCapUsd
      ? 'emergency'
      : data.aiCostToday.usd >= data.aiCostToday.dailyWarnCapUsd
        ? 'warn'
        : 'normal';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* 頂部系統管理列 */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white">
              <Activity className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-base font-bold text-slate-900 sm:text-lg">
                  Hibi FinOps 與百萬償債毛利監控台
                </h1>
                <span className="rounded-full bg-slate-900 px-2 py-0.5 text-[11px] font-bold text-white">
                  SYS_ADMIN
                </span>
                {data ? <StatusBadge status={data.killSwitchMode} /> : null}
              </div>
              <p className="text-xs text-slate-500">
                去識別化財務毛利與 AI 算力熔斷控制台（嚴格零買家個資）
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadOverview()}
              disabled={viewState === 'loading'}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-4 w-4 ${viewState === 'loading' ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>重新整理</span>
            </button>
            <Link
              href="/app/dashboard"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>工作台</span>
            </Link>
            <button
              type="button"
              onClick={() => void logout()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-red-50 hover:text-red-700"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>登出</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {forbiddenMessage ? (
          <div
            role="alert"
            className="flex flex-col items-center justify-center rounded-2xl border border-red-200 bg-white px-6 py-14 text-center shadow-2xs"
          >
            <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-red-100 text-red-700">
              <ShieldAlert className="h-7 w-7" aria-hidden="true" />
            </div>
            <h2 className="text-lg font-bold text-slate-900">存取權限不足</h2>
            <p className="mt-1.5 max-w-md text-sm text-slate-600">{forbiddenMessage}</p>
            <Link
              href="/app/dashboard"
              className="mt-5 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#E85D2A] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#C94A1C]"
            >
              返回商家工作台
            </Link>
          </div>
        ) : (
          <StateContainer
            state={viewState}
            loadingSkeleton={<FinopsSkeleton />}
            errorTitle="無法載入 FinOps 監控資料"
            errorMessage={errorMessage}
            onRetry={() => void loadOverview()}
          >
            {data ? (
              <div className="space-y-6">
                {/* 1. 百萬償債進度條 */}
                <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1">
                      <p className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#E85D2A]">
                        <Target className="h-4 w-4" aria-hidden="true" />
                        百萬償債淨利目標進度
                      </p>
                      <h2 className="text-2xl font-extrabold tabular-nums text-slate-900 sm:text-3xl">
                        {formatTwd(data.debtProgress.cumulativeNetProfitTwd)}
                        <span className="ml-2 text-base font-medium text-slate-500">
                          / 目標 {formatTwd(data.debtProgress.targetTwd)}
                        </span>
                      </h2>
                    </div>

                    <div className="rounded-xl bg-[#FFF3EE] px-4 py-2 text-right">
                      <p className="text-xs font-semibold text-[#8F2D0B]">目標達成率</p>
                      <p className="text-2xl font-extrabold tabular-nums text-[#E85D2A]">
                        {data.debtProgress.percent.toFixed(2)}%
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 space-y-2">
                    <div
                      role="progressbar"
                      aria-valuenow={Math.round(debtPercentClamped)}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label={`百萬償債目標達成率 ${data.debtProgress.percent.toFixed(2)}%`}
                      className="h-4 w-full overflow-hidden rounded-full bg-slate-200"
                    >
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#E85D2A] to-amber-500 transition-all duration-500"
                        style={{ width: `${debtPercentClamped}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 tabular-nums">
                      <span>
                        尚餘目標距離：
                        {formatTwd(
                          Math.max(
                            0,
                            data.debtProgress.targetTwd -
                              data.debtProgress.cumulativeNetProfitTwd,
                          ),
                        )}
                      </span>
                      <span>以扣除金流手續費與 AI 算力成本後之累計淨利計算</span>
                    </div>
                  </div>
                </section>

                {/* 2. 核心財務與付費商家分佈 */}
                <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  {/* MRR */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-semibold text-slate-600">月經常性營收（MRR）</p>
                      <DollarSign className="h-5 w-5 text-[#E85D2A]" aria-hidden="true" />
                    </div>
                    <p className="mt-2 text-3xl font-extrabold tabular-nums text-slate-900">
                      {formatTwd(data.financial.mrrTwd)}
                    </p>
                    <p className="mt-1.5 text-xs text-slate-500">
                      含月繳、年繳攤提與早鳥年繳折算月營收
                    </p>
                  </div>

                  {/* 毛利率 */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-semibold text-slate-600">即時毛利率</p>
                      <TrendingUp className="h-5 w-5 text-emerald-600" aria-hidden="true" />
                    </div>
                    <p
                      className={`mt-2 text-3xl font-extrabold tabular-nums ${
                        data.financial.grossMarginPercent >= 70
                          ? 'text-emerald-700'
                          : data.financial.grossMarginPercent >= 50
                            ? 'text-amber-700'
                            : 'text-red-700'
                      }`}
                    >
                      {data.financial.grossMarginPercent.toFixed(1)}%
                    </p>
                    <p className="mt-1.5 text-xs text-slate-500">
                      安全警戒線建議維持 ≥ 70%（防 AI 成本侵蝕毛利）
                    </p>
                  </div>

                  {/* 付費商家分佈 */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-semibold text-slate-600">付費商家分佈</p>
                      <Users className="h-5 w-5 text-slate-600" aria-hidden="true" />
                    </div>
                    <p className="mt-2 text-3xl font-extrabold tabular-nums text-slate-900">
                      {totalPaidTenants.toLocaleString('zh-TW')}
                      <span className="ml-1 text-sm font-medium text-slate-500">家</span>
                    </p>
                    <div className="mt-2.5 grid grid-cols-3 gap-2 border-t border-slate-100 pt-2.5 text-center text-xs tabular-nums">
                      <div className="rounded-lg bg-slate-50 px-2 py-1.5">
                        <p className="text-slate-500">Starter</p>
                        <p className="mt-0.5 font-bold text-slate-900">
                          {data.financial.paidTenants.starter}
                        </p>
                      </div>
                      <div className="rounded-lg bg-slate-50 px-2 py-1.5">
                        <p className="text-slate-500">Pro</p>
                        <p className="mt-0.5 font-bold text-slate-900">
                          {data.financial.paidTenants.pro}
                        </p>
                      </div>
                      <div className="rounded-lg bg-[#FFF3EE] px-2 py-1.5">
                        <p className="text-[#8F2D0B]">早鳥年繳</p>
                        <p className="mt-0.5 font-bold text-[#E85D2A]">
                          {data.financial.paidTenants.earlyBird}
                        </p>
                      </div>
                    </div>
                  </div>
                </section>

                {/* 3. 今日 AI 成本與警戒／緊急上限監控 */}
                <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
                        <Cpu className="h-5 w-5 text-[#E85D2A]" aria-hidden="true" />
                        <span>今日 AI 算力成本監控（UTC 日切）</span>
                      </h2>
                      <p className="mt-0.5 text-xs text-slate-500">
                        當日支出達警戒上限應評估限流，達緊急上限可即時觸發 Kill-Switch 止血。
                      </p>
                    </div>
                    <div className="text-right tabular-nums">
                      <p className="text-2xl font-extrabold text-slate-900">
                        {formatUsd(data.aiCostToday.usd)}
                      </p>
                      <p className="text-sm font-semibold text-slate-600">
                        約 {formatTwd(data.aiCostToday.twd)}
                      </p>
                    </div>
                  </div>

                  {/* 成本進度條與警戒線標記 */}
                  <div className="mt-4 space-y-2">
                    <div className="relative">
                      <div
                        role="progressbar"
                        aria-valuenow={aiCostPercent}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-label={`今日 AI 成本佔緊急上限 ${aiCostPercent}%`}
                        className="h-3.5 w-full overflow-hidden rounded-full bg-slate-200"
                      >
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            aiCostLevel === 'emergency'
                              ? 'bg-red-600'
                              : aiCostLevel === 'warn'
                                ? 'bg-amber-500'
                                : 'bg-emerald-600'
                          }`}
                          style={{ width: `${aiCostPercent}%` }}
                        />
                      </div>
                      {/* 警戒線垂直標記 */}
                      <div
                        aria-hidden="true"
                        title={`警戒上限 ${formatUsd(data.aiCostToday.dailyWarnCapUsd)}`}
                        className="absolute top-0 h-3.5 w-0.5 bg-amber-800"
                        style={{ left: `${aiWarnMarkerPercent}%` }}
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                      <span className="font-medium text-slate-600">
                        使用率：{aiCostPercent}%（相對於緊急上限）
                      </span>
                      <div className="flex flex-wrap items-center gap-4">
                        <span className="font-semibold text-amber-800">
                          警戒上限：{formatUsd(data.aiCostToday.dailyWarnCapUsd)}
                        </span>
                        <span className="font-semibold text-red-700">
                          緊急上限：{formatUsd(data.aiCostToday.dailyEmergencyCapUsd)}
                        </span>
                      </div>
                    </div>
                  </div>
                </section>

                {/* 4. 全域 Kill-Switch 切換與預算上限調整表單 */}
                <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <div>
                      <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
                        <Sliders className="h-5 w-5 text-slate-700" aria-hidden="true" />
                        <span>全域 Kill-Switch 與每日成本上限設定</span>
                      </h2>
                      <p className="mt-0.5 text-xs text-slate-500">
                        任何變更皆屬高風險營運操作，須於二次確認彈窗輸入大寫 CONFIRM 並填寫稽核原因。
                      </p>
                    </div>
                    <StatusBadge status={data.killSwitchMode} />
                  </div>

                  {/* 三段式 Kill-Switch 選擇 */}
                  <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
                    {KILL_SWITCH_OPTIONS.map((opt) => {
                      const selected = draftMode === opt.mode;
                      return (
                        <button
                          key={opt.mode}
                          type="button"
                          onClick={() => setDraftMode(opt.mode)}
                          aria-pressed={selected}
                          className={`min-h-[88px] rounded-xl border p-4 text-left transition ${
                            selected
                              ? `${opt.activeBorder} ${opt.activeBg}`
                              : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-bold text-slate-900">{opt.title}</span>
                            {selected ? (
                              <ShieldCheck
                                className="h-4 w-4 shrink-0 text-slate-900"
                                aria-hidden="true"
                              />
                            ) : null}
                          </div>
                          <p className="mt-1.5 text-xs leading-5 text-slate-600">
                            {opt.description}
                          </p>
                        </button>
                      );
                    })}
                  </div>

                  {/* 預算上限表單 */}
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="finops-warn-cap"
                        className="mb-1.5 block text-sm font-semibold text-slate-800"
                      >
                        每日警戒上限（USD）
                      </label>
                      <input
                        id="finops-warn-cap"
                        type="number"
                        inputMode="decimal"
                        step="0.5"
                        min="0.5"
                        value={draftWarnCap}
                        onChange={(e) => setDraftWarnCap(e.target.value)}
                        className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-base tabular-nums text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="finops-emergency-cap"
                        className="mb-1.5 block text-sm font-semibold text-slate-800"
                      >
                        每日緊急熔斷上限（USD）
                      </label>
                      <input
                        id="finops-emergency-cap"
                        type="number"
                        inputMode="decimal"
                        step="0.5"
                        min="0.5"
                        value={draftEmergencyCap}
                        onChange={(e) => setDraftEmergencyCap(e.target.value)}
                        className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-base tabular-nums text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
                      />
                    </div>
                  </div>

                  {!capsValid ? (
                    <p role="alert" className="text-xs font-semibold text-red-700">
                      請輸入大於 0 的有效金額，且每日緊急熔斷上限須大於或等於警戒上限。
                    </p>
                  ) : null}

                  <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 pt-4">
                    <button
                      type="button"
                      disabled={!hasConfigChanges || isSavingConfig}
                      onClick={() => {
                        setDraftMode(data.killSwitchMode);
                        setDraftWarnCap(String(data.aiCostToday.dailyWarnCapUsd));
                        setDraftEmergencyCap(String(data.aiCostToday.dailyEmergencyCapUsd));
                      }}
                      className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      還原變更
                    </button>
                    <button
                      type="button"
                      disabled={!hasConfigChanges || !capsValid || isSavingConfig}
                      onClick={() => setConfigModalOpen(true)}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-red-700 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                      <span>套用全域設定（需二次確認）</span>
                    </button>
                  </div>
                </section>

                {/* 5. Top 10 今日高耗用租戶清單（去識別化，嚴禁任何買家 PII） */}
                <section className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-lg font-bold text-slate-900">
                        Top 10 今日 AI 高耗用租戶
                      </h2>
                      <p className="text-xs text-slate-500">
                        僅顯示去識別化租戶 ID 與算力指標，嚴格隔離商家與買家個資。
                      </p>
                    </div>
                    <span className="text-xs font-medium text-slate-500 tabular-nums">
                      共 {data.topTenantsToday.length} 筆
                    </span>
                  </div>

                  <StateContainer
                    state={data.topTenantsToday.length === 0 ? 'empty' : 'normal'}
                    emptyTitle="今日尚無 AI 耗用紀錄"
                    emptyDescription="當租戶呼叫 AI 文案、客服或喊單解析後，系統將即時彙總前 10 名高耗用清單。"
                  >
                    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[720px] border-collapse text-left text-sm">
                          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                            <tr>
                              <th className="px-4 py-3">排名</th>
                              <th className="px-4 py-3">租戶識別碼（Tenant ID）</th>
                              <th className="px-4 py-3">方案</th>
                              <th className="px-4 py-3 text-right">今日呼叫次數</th>
                              <th className="px-4 py-3 text-right">今日成本（USD）</th>
                              <th className="px-4 py-3">限流狀態</th>
                              <th className="px-4 py-3 text-right">保護操作</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {data.topTenantsToday.map((tenant, idx) => (
                              <tr key={tenant.tenantId} className="hover:bg-slate-50/70">
                                <td className="px-4 py-3.5 font-bold tabular-nums text-slate-500">
                                  #{idx + 1}
                                </td>
                                <td className="px-4 py-3.5 font-mono text-xs text-slate-800">
                                  {tenant.tenantId}
                                </td>
                                <td className="px-4 py-3.5">
                                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                                    {PLAN_TIER_LABELS[tenant.planTier]}
                                  </span>
                                </td>
                                <td className="px-4 py-3.5 text-right font-semibold tabular-nums text-slate-900">
                                  {tenant.callCount.toLocaleString('zh-TW')} 次
                                </td>
                                <td className="px-4 py-3.5 text-right font-bold tabular-nums text-slate-900">
                                  {formatUsd(tenant.costUsd)}
                                </td>
                                <td className="px-4 py-3.5">
                                  {tenant.isThrottled ? (
                                    <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-800 tabular-nums">
                                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                                      <span>
                                        限流至 {formatDateTime(tenant.aiThrottledUntil)}
                                      </span>
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800">
                                      正常放行
                                    </span>
                                  )}
                                </td>
                                <td className="px-4 py-3.5 text-right">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setThrottleMinutesInput('60');
                                      setThrottleTarget(tenant);
                                    }}
                                    className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-red-300 bg-white px-3.5 py-2 text-xs font-bold text-red-700 transition hover:bg-red-50"
                                  >
                                    {tenant.isThrottled ? '延長／調整限流' : '暫時限流'}
                                  </button>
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
        )}
      </main>

      {/* 全域 Kill-Switch 與預算設定二次確認彈窗 */}
      <ConfirmModal
        open={configModalOpen}
        mode="danger"
        title="確認套用 FinOps 全域熔斷與預算設定"
        description="此操作將立即影響全站 AI 服務通道與每日預算警戒門檻，並永久寫入系統審計日誌。"
        confirmLabel="確認寫入並生效"
        requireKeyword="CONFIRM"
        requireReason
        reasonPlaceholder="例如：今日 AI 呼叫異常激增，先切換為 PAUSE_FREE 並調降警戒上限觀察。"
        loading={isSavingConfig}
        onCancel={() => {
          if (!isSavingConfig) setConfigModalOpen(false);
        }}
        onConfirm={handleConfirmUpdateConfig}
        details={
          data ? (
            <dl className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500">Kill-Switch 模式</dt>
                <dd className="font-semibold text-slate-900">
                  {KILL_SWITCH_LABELS[data.killSwitchMode]} →{' '}
                  <span className="text-red-700">{KILL_SWITCH_LABELS[draftMode]}</span>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2 tabular-nums">
                <dt className="text-slate-500">每日警戒上限</dt>
                <dd className="font-semibold text-slate-900">
                  {formatUsd(data.aiCostToday.dailyWarnCapUsd)} →{' '}
                  <span className="text-red-700">
                    {capsValid ? formatUsd(parsedWarnCap) : '—'}
                  </span>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2 tabular-nums">
                <dt className="text-slate-500">每日緊急上限</dt>
                <dd className="font-semibold text-slate-900">
                  {formatUsd(data.aiCostToday.dailyEmergencyCapUsd)} →{' '}
                  <span className="text-red-700">
                    {capsValid ? formatUsd(parsedEmergencyCap) : '—'}
                  </span>
                </dd>
              </div>
            </dl>
          ) : null
        }
      />

      {/* 單一租戶暫時限流二次確認彈窗 */}
      <ConfirmModal
        open={throttleTarget !== null}
        mode="danger"
        title="確認對指定租戶執行 AI 暫時限流"
        description="限流期間該租戶將暫時無法呼叫 AI 模組（其開團下單、訂單查詢與末五碼對帳仍維持正常）。"
        confirmLabel="確認套用限流"
        requireKeyword="CONFIRM"
        requireReason
        reasonPlaceholder="例如：偵測到短時間異常高頻呼叫，先行限流 60 分鐘以保護系統成本。"
        loading={isThrottling}
        onCancel={() => {
          if (!isThrottling) setThrottleTarget(null);
        }}
        onConfirm={handleConfirmThrottle}
        details={
          throttleTarget ? (
            <div className="space-y-3 text-xs">
              <div className="space-y-1">
                <p className="text-slate-500">目標租戶識別碼（去識別化）</p>
                <p className="font-mono font-bold text-slate-900">{throttleTarget.tenantId}</p>
                <p className="text-slate-600 tabular-nums">
                  方案：{PLAN_TIER_LABELS[throttleTarget.planTier]} ｜ 今日呼叫{' '}
                  {throttleTarget.callCount.toLocaleString('zh-TW')} 次 ｜ 今日成本{' '}
                  {formatUsd(throttleTarget.costUsd)}
                </p>
              </div>

              <div className="space-y-2 border-t border-slate-200 pt-3">
                <label
                  htmlFor="throttle-duration-minutes"
                  className="block text-sm font-semibold text-slate-800"
                >
                  限流時長（分鐘，允許範圍 {MIN_THROTTLE_MINUTES} – {MAX_THROTTLE_MINUTES} 分鐘）
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {THROTTLE_PRESETS.map((preset) => (
                    <button
                      key={preset.minutes}
                      type="button"
                      onClick={() => setThrottleMinutesInput(String(preset.minutes))}
                      className={`min-h-[36px] rounded-lg border px-2.5 text-xs font-semibold transition ${
                        parsedThrottleMinutes === preset.minutes
                          ? 'border-red-600 bg-red-50 text-red-800'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <input
                  id="throttle-duration-minutes"
                  type="number"
                  inputMode="numeric"
                  min={MIN_THROTTLE_MINUTES}
                  max={MAX_THROTTLE_MINUTES}
                  value={throttleMinutesInput}
                  onChange={(e) => setThrottleMinutesInput(e.target.value)}
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base tabular-nums text-slate-900 focus:border-red-500 focus:outline-none focus:ring-2 focus:ring-red-500/20"
                />
                {!throttleMinutesValid ? (
                  <p role="alert" className="font-semibold text-red-700">
                    請輸入 {MIN_THROTTLE_MINUTES} 至 {MAX_THROTTLE_MINUTES} 之間的整數分鐘數。
                  </p>
                ) : null}
              </div>
            </div>
          ) : null
        }
      />
    </div>
  );
}
