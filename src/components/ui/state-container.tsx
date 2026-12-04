'use client';

import type { ReactNode } from 'react';
import { AlertCircle, Inbox, RefreshCw } from 'lucide-react';

export type ViewState = 'normal' | 'loading' | 'empty' | 'error';

interface StateContainerProps {
  readonly state: ViewState;
  readonly children: ReactNode;
  readonly loadingSkeleton?: ReactNode;
  readonly emptyTitle?: string;
  readonly emptyDescription?: string;
  readonly emptyAction?: ReactNode;
  readonly errorTitle?: string;
  readonly errorMessage?: string;
  readonly onRetry?: () => void;
}

/**
 * 全站統一四態容器（Normal / Loading / Empty / Error）
 * 嚴格對齊 docs/SDD_UI.md §5.2
 */
export function StateContainer({
  state,
  children,
  loadingSkeleton,
  emptyTitle = '目前尚無資料',
  emptyDescription = '建立第一筆紀錄後，將會顯示在這裡。',
  emptyAction,
  errorTitle = '資料載入失敗',
  errorMessage = '無法取得最新資料，請檢查網路連線後重試。',
  onRetry,
}: StateContainerProps) {
  if (state === 'loading') {
    if (loadingSkeleton) {
      return <>{loadingSkeleton}</>;
    }
    return (
      <div className="space-y-4" aria-busy="true" aria-label="載入中">
        <div className="h-24 animate-pulse rounded-xl bg-slate-200/80" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="h-32 animate-pulse rounded-xl bg-slate-200/80" />
          <div className="h-32 animate-pulse rounded-xl bg-slate-200/80" />
        </div>
      </div>
    );
  }

  if (state === 'error') {
    return (
      <div
        role="alert"
        className="flex flex-col items-center justify-center rounded-xl border border-red-200 bg-red-50/70 px-6 py-10 text-center"
      >
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-red-100 text-red-700">
          <AlertCircle className="h-6 w-6" aria-hidden="true" />
        </div>
        <h3 className="text-base font-bold text-red-900">{errorTitle}</h3>
        <p className="mt-1.5 max-w-md text-sm text-red-800">{errorMessage}</p>
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-red-700 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-red-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E85D2A]"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>重新整理</span>
          </button>
        ) : null}
      </div>
    );
  }

  if (state === 'empty') {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-500">
          <Inbox className="h-6 w-6" aria-hidden="true" />
        </div>
        <h3 className="text-base font-bold text-slate-900">{emptyTitle}</h3>
        <p className="mt-1.5 max-w-md text-sm text-slate-600">{emptyDescription}</p>
        {emptyAction ? <div className="mt-5">{emptyAction}</div> : null}
      </div>
    );
  }

  return <>{children}</>;
}
