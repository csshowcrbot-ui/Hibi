'use client';

import Link from 'next/link';
import { AlertTriangle, ShieldAlert, Sparkles, X, Zap } from 'lucide-react';
import type { FinopsKillSwitchMode } from '@contracts/types/api';

interface PaywallModalProps {
  readonly open: boolean;
  readonly reason: 'AI_QUOTA' | 'CAMPAIGN_LIMIT' | 'ORDER_LIMIT' | 'PRO_BRANDING';
  readonly savedHoursEstimate?: number;
  readonly onClose: () => void;
}

const REASON_COPY: Record<
  PaywallModalProps['reason'],
  { title: string; subtitle: string }
> = {
  AI_QUOTA: {
    title: '您的 AI 額度已用完',
    subtitle: '升級 Starter 方案立即享每月 150 次 AI 生成，或加購 NT$ 290（+200 次不定期限）。',
  },
  CAMPAIGN_LIMIT: {
    title: '已達同時進行中開團數上限',
    subtitle: '升級 Starter 方案可同時開啟最多 10 檔開團，Pro 方案更享無上限開團與 3,000 筆月訂單！',
  },
  ORDER_LIMIT: {
    title: '本月訂單額度即將或已達上限',
    subtitle: '升級方案讓您的爆單不中斷，所有歷史訂單皆完整保留不遺失。',
  },
  PRO_BRANDING: {
    title: '隱藏品牌浮水印為 Pro 方案專屬功能',
    subtitle: '升級 Pro 方案（NT$ 1,490/月）即可隱藏公開下單頁底部的 Powered by Hibi 標籤，打造專屬品牌形象。',
  },
};

export function PaywallModal({
  open,
  reason,
  savedHoursEstimate = 3.5,
  onClose,
}: PaywallModalProps) {
  if (!open) return null;
  const copy = REASON_COPY[reason];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="paywall-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-[1px]"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#FFF3EE] text-[#E85D2A]">
              <Sparkles className="h-6 w-6" aria-hidden="true" />
            </div>
            <div>
              <h2 id="paywall-modal-title" className="text-lg font-bold text-slate-900">
                {copy.title}
              </h2>
              <p className="text-xs font-medium text-[#8F2D0B]">
                目前累計已為您省下約 {savedHoursEstimate.toFixed(1)} 小時人工整理時間！
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="關閉視窗"
            className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <p className="mt-3 text-sm leading-6 text-slate-600">{copy.subtitle}</p>

        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-xl border-2 border-[#E85D2A] bg-[#FFF3EE]/60 p-4">
            <span className="inline-block rounded-full bg-[#E85D2A] px-2.5 py-0.5 text-xs font-bold text-white">
              最受歡迎
            </span>
            <p className="mt-2 text-base font-bold text-slate-900">Starter 方案</p>
            <p className="mt-0.5 text-xl font-bold text-[#E85D2A] tabular-nums">
              NT$ 590 <span className="text-xs font-normal text-slate-600">/ 月</span>
            </p>
            <p className="mt-1 text-xs text-slate-600">
              150 次 AI／10 檔開團／300 筆月訂單
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-200 px-2.5 py-0.5 text-xs font-bold text-slate-700">
              <Zap className="h-3 w-3" aria-hidden="true" />
              臨時加購
            </span>
            <p className="mt-2 text-base font-bold text-slate-900">AI 算力加值包</p>
            <p className="mt-0.5 text-xl font-bold text-slate-900 tabular-nums">
              NT$ 290 <span className="text-xs font-normal text-slate-600">/ +200 次</span>
            </p>
            <p className="mt-1 text-xs text-slate-600">
              不定期限，優先消耗方案額度後才扣加值包
            </p>
          </div>
        </div>

        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            稍後再說
          </button>
          <Link
            href="/app/billing"
            onClick={onClose}
            className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[#E85D2A] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#C94A1C]"
          >
            前往升級／加值
          </Link>
        </div>
      </div>
    </div>
  );
}

interface FinopsBannerProps {
  readonly mode: FinopsKillSwitchMode;
  readonly compact?: boolean;
}

/**
 * FinOps 三層熔斷降級橫幅（明確強調非 AI 功能 100% 正常運作）
 */
export function FinopsBanner({ mode, compact = false }: FinopsBannerProps) {
  if (mode === 'NORMAL') return null;

  if (mode === 'PAUSE_FREE') {
    return (
      <div
        role="status"
        className={`flex flex-col gap-2 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 sm:flex-row sm:items-center sm:justify-between ${
          compact ? 'px-3.5 py-2.5 text-xs' : 'px-4 py-3.5 text-sm'
        }`}
      >
        <div className="flex items-start gap-2.5">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
          <p className="leading-5">
            <strong>免費體驗通道流量較高：</strong>
            目前暫時停止免費版 AI 生成。升級 Starter 方案即可立即享有專屬穩定額度，您的開團下單與手動對帳皆 100% 正常運作。
          </p>
        </div>
        <Link
          href="/app/billing"
          className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg bg-amber-700 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-800"
        >
          升級享專屬額度
        </Link>
      </div>
    );
  }

  return (
    <div
      role="alert"
      className={`flex items-start gap-2.5 rounded-xl border border-red-300 bg-red-50 text-red-950 ${
        compact ? 'px-3.5 py-2.5 text-xs' : 'px-4 py-3.5 text-sm'
      }`}
    >
      <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-700" aria-hidden="true" />
      <p className="leading-5">
        <strong>AI 算力模組成本保護維護中：</strong>
        目前暫停 AI 文案生成與喊單解析；
        <strong>您的開團下單連結、訂單查詢與手動末五碼對帳功能皆 100% 正常運作</strong>。
      </p>
    </div>
  );
}
