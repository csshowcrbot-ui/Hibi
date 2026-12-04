'use client';

import Link from 'next/link';
import { AlertCircle, RefreshCw, ShieldAlert } from 'lucide-react';
import type { ApiClientError } from '@/lib/api-client';
import { FinopsBanner } from '@/components/ui/paywall-modal';

interface AiErrorPanelProps {
  readonly error: ApiClientError;
  readonly onRetry?: () => void;
}

/**
 * AI 相關錯誤統一呈現（SDD_UI §5.1）：
 * - FINOPS_FREE_PAUSED / FINOPS_GLOBAL_PAUSED：熔斷降級提示（非 AI 功能照常運作）
 * - 504 / AI_TIMEOUT_NO_CHARGE / 500：逾時未扣點重試
 * - AI_CONCURRENT_LIMIT / RATE_LIMITED：稍後再試
 * 注意：QUOTA_EXCEEDED 由頁面層以 PaywallModal 處理。
 */
export function AiErrorPanel({ error, onRetry }: AiErrorPanelProps) {
  if (error.code === 'FINOPS_FREE_PAUSED') {
    return <FinopsBanner mode="PAUSE_FREE" />;
  }
  if (error.code === 'FINOPS_GLOBAL_PAUSED') {
    return <FinopsBanner mode="GLOBAL_PAUSE" />;
  }

  const isTimeout =
    error.code === 'AI_TIMEOUT_NO_CHARGE' || error.status === 504 || error.status >= 500;

  if (isTimeout) {
    return (
      <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
        <div className="flex items-start gap-2.5">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-700" aria-hidden="true" />
          <p className="leading-6">
            AI 回應逾時或暫時忙碌，<strong>本次失敗未扣除您的任何配額</strong>，請點擊重試。
            您輸入的內容已為您保留。
          </p>
        </div>
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            重新嘗試
          </button>
        ) : null}
      </div>
    );
  }

  if (error.code === 'EMAIL_NOT_VERIFIED') {
    return (
      <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
        <p className="leading-6">
          請先完成 Email 驗證以解鎖免費 AI 體驗額度。{' '}
          <Link href="/auth/verify-email" className="font-semibold text-[#E85D2A] underline">
            前往驗證
          </Link>
        </p>
      </div>
    );
  }

  return (
    <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
      <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-700" aria-hidden="true" />
      <p className="leading-6">{error.message}</p>
    </div>
  );
}
