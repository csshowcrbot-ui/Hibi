'use client';

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { useToast } from './toast';

interface CopyButtonProps {
  readonly text: string;
  readonly label?: string;
  readonly copiedLabel?: string;
  readonly variant?: 'primary' | 'secondary' | 'ghost';
  readonly className?: string;
  readonly fullWidth?: boolean;
}

/**
 * 一鍵複製按鈕（完整支援 LINE / IG 內建瀏覽器三層降級策略）
 * 1. navigator.clipboard.writeText()
 * 2. 隱藏 textarea + document.execCommand('copy')
 * 3. 若皆遭瀏覽器阻擋，展開可手動全選文字框並提示「請長按下方文字複製」
 */
export function CopyButton({
  text,
  label = '一鍵複製',
  copiedLabel = '已複製',
  variant = 'secondary',
  className = '',
  fullWidth = false,
}: CopyButtonProps) {
  const { showToast } = useToast();
  const [copied, setCopied] = useState(false);
  const [fallbackOpen, setFallbackOpen] = useState(false);

  const handleCopy = async () => {
    let success = false;

    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        success = true;
      } catch {
        success = false;
      }
    }

    if (!success && typeof document !== 'undefined') {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.setAttribute('readonly', 'true');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        textarea.style.left = '-9999px';
        document.body.appendChild(textarea);
        textarea.select();
        textarea.setSelectionRange(0, text.length);
        success = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        success = false;
      }
    }

    if (success) {
      setCopied(true);
      setFallbackOpen(false);
      showToast({ variant: 'success', title: '已複製到剪貼簿' });
      setTimeout(() => setCopied(false), 2000);
    } else {
      setFallbackOpen(true);
      showToast({
        variant: 'warning',
        title: '目前瀏覽器限制自動複製',
        description: '請長按下方文字框手動全選複製。',
      });
    }
  };

  const variantClasses: Record<'primary' | 'secondary' | 'ghost', string> = {
    primary: 'bg-[#E85D2A] text-white hover:bg-[#C94A1C] border border-transparent',
    secondary: 'bg-white text-slate-800 hover:bg-slate-50 border border-slate-300',
    ghost: 'bg-transparent text-slate-700 hover:bg-slate-100 border border-transparent',
  };

  return (
    <div className={fullWidth ? 'w-full' : 'inline-flex flex-col'}>
      <button
        type="button"
        onClick={handleCopy}
        className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E85D2A] ${variantClasses[variant]} ${fullWidth ? 'w-full' : ''} ${className}`}
      >
        {copied ? (
          <>
            <Check className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            <span>{copiedLabel}</span>
          </>
        ) : (
          <>
            <Copy className="h-4 w-4" aria-hidden="true" />
            <span>{label}</span>
          </>
        )}
      </button>

      {fallbackOpen ? (
        <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-left">
          <p className="mb-1.5 text-xs font-medium text-amber-900">
            請長按下方文字複製：
          </p>
          <textarea
            readOnly
            value={text}
            rows={Math.min(5, Math.max(2, text.split('\n').length))}
            onFocus={(e) => e.currentTarget.select()}
            className="w-full rounded-lg border border-amber-300 bg-white p-2 text-base text-slate-900 focus:outline-none"
          />
        </div>
      ) : null}
    </div>
  );
}
