'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { AlertTriangle, ShieldCheck, X } from 'lucide-react';

interface ConfirmModalProps {
  readonly open: boolean;
  readonly mode?: 'standard' | 'danger';
  readonly title: string;
  readonly description: string;
  readonly details?: ReactNode;
  readonly confirmLabel?: string;
  readonly cancelLabel?: string;
  readonly requireKeyword?: 'CONFIRM';
  readonly requireReason?: boolean;
  readonly reasonLabel?: string;
  readonly reasonPlaceholder?: string;
  readonly reasonMinLength?: number;
  readonly reasonMaxLength?: number;
  readonly loading?: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: (payload: { confirmKeyword?: 'CONFIRM'; reason?: string }) => void | Promise<void>;
}

/**
 * 敏感操作二次確認彈窗（嚴禁使用 window.confirm / window.prompt）
 * 支援：
 * - standard：一般批次核銷確認
 * - danger：高風險操作（強制輸入 CONFIRM 與 5–200 字稽核原因）
 */
export function ConfirmModal({
  open,
  mode = 'standard',
  title,
  description,
  details,
  confirmLabel = '確認執行',
  cancelLabel = '取消',
  requireKeyword,
  requireReason = false,
  reasonLabel = '操作原因（將寫入系統審計日誌，必填 5–200 字）',
  reasonPlaceholder = '請說明執行此操作的原因...',
  reasonMinLength = 5,
  reasonMaxLength = 200,
  loading = false,
  onCancel,
  onConfirm,
}: ConfirmModalProps) {
  const [keyword, setKeyword] = useState('');
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (!open) {
      setKeyword('');
      setReason('');
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !loading) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, loading, onCancel]);

  if (!open) return null;

  const trimmedReason = reason.trim();
  const keywordOk = !requireKeyword || keyword === requireKeyword;
  const reasonOk =
    !requireReason ||
    (trimmedReason.length >= reasonMinLength && trimmedReason.length <= reasonMaxLength);
  const canSubmit = keywordOk && reasonOk && !loading;

  const handleSubmit = async () => {
    if (!canSubmit) return;
    await onConfirm({
      confirmKeyword: requireKeyword ? 'CONFIRM' : undefined,
      reason: requireReason ? trimmedReason : undefined,
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-[1px]"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
                mode === 'danger' ? 'bg-red-100 text-red-700' : 'bg-[#FFF3EE] text-[#E85D2A]'
              }`}
            >
              {mode === 'danger' ? (
                <AlertTriangle className="h-5 w-5" aria-hidden="true" />
              ) : (
                <ShieldCheck className="h-5 w-5" aria-hidden="true" />
              )}
            </div>
            <div>
              <h2 id="confirm-modal-title" className="text-lg font-bold text-slate-900">
                {title}
              </h2>
              <p className="mt-1 text-sm leading-6 text-slate-600">{description}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={onCancel}
            aria-label="關閉視窗"
            className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {details ? (
          <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-sm text-slate-700">
            {details}
          </div>
        ) : null}

        <div className="mt-4 space-y-4">
          {requireReason ? (
            <div>
              <label
                htmlFor="confirm-modal-reason"
                className="mb-1.5 block text-sm font-semibold text-slate-800"
              >
                {reasonLabel}
              </label>
              <textarea
                id="confirm-modal-reason"
                rows={3}
                maxLength={reasonMaxLength}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={reasonPlaceholder}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
              />
              <div className="mt-1 flex items-center justify-between text-xs">
                <span className={reasonOk ? 'text-emerald-700' : 'text-slate-500'}>
                  需輸入 {reasonMinLength} 至 {reasonMaxLength} 字元
                </span>
                <span className="tabular-nums text-slate-500">
                  {trimmedReason.length} / {reasonMaxLength}
                </span>
              </div>
            </div>
          ) : null}

          {requireKeyword ? (
            <div>
              <label
                htmlFor="confirm-modal-keyword"
                className="mb-1.5 block text-sm font-semibold text-slate-800"
              >
                請手動輸入大寫 <code className="rounded bg-red-50 px-1.5 py-0.5 font-mono text-red-700">{requireKeyword}</code> 以確認執行
              </label>
              <input
                id="confirm-modal-keyword"
                type="text"
                autoComplete="off"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder={`請輸入 ${requireKeyword}`}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-base text-slate-900 focus:border-red-500 focus:outline-none focus:ring-2 focus:ring-red-500/20"
              />
            </div>
          ) : null}
        </div>

        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            disabled={loading}
            onClick={onCancel}
            className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={handleSubmit}
            className={`min-h-[44px] rounded-lg px-5 py-2.5 text-sm font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-50 ${
              mode === 'danger'
                ? 'bg-red-700 hover:bg-red-800'
                : 'bg-[#E85D2A] hover:bg-[#C94A1C]'
            }`}
          >
            {loading ? '處理中...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
