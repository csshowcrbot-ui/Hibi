'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { ShieldCheck, Sparkles } from 'lucide-react';

interface BuyerPublicLayoutProps {
  readonly merchantName: string;
  readonly contactHandle?: string | null;
  readonly showBranding: boolean;
  readonly plgRef?: string;
  readonly children: ReactNode;
}

/**
 * 買家公開頁殼層（P03 開團下單頁 & P04 查單匯款回報頁）
 * 強制包含：
 * 1. min-h-[100dvh] 適配 LINE / IG 內建瀏覽器
 * 2. 不可關閉之「零二清合規免責微條」
 * 3. 非 Pro 隱藏時顯示底部 Powered by Hibi PLG 導流橫幅
 */
export function BuyerPublicLayout({
  merchantName,
  contactHandle,
  showBranding,
  plgRef,
  children,
}: BuyerPublicLayoutProps) {
  const registerHref = plgRef
    ? `/auth/register?utm_source=order_link&ref=${encodeURIComponent(plgRef)}`
    : '/auth/register?utm_source=order_link';

  return (
    <div className="min-h-[100dvh] bg-[#F8F9FA] text-[#1E293B]">
      {/* 商家識別列 */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[600px] items-center justify-between gap-3 px-4 py-3.5">
          <div className="min-w-0">
            <p className="truncate text-base font-bold text-slate-900">{merchantName}</p>
            {contactHandle ? (
              <p className="truncate text-xs text-slate-500">聯絡方式：{contactHandle}</p>
            ) : null}
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            免登入下單
          </span>
        </div>
      </header>

      {/* 不可關閉零二清合規免責微條 */}
      <div className="border-b border-slate-200 bg-slate-100/90">
        <div className="mx-auto max-w-[600px] px-4 py-2 text-xs leading-5 text-slate-600">
          本團購由 <strong className="font-semibold text-slate-800">{merchantName}</strong>{' '}
          直接收款與出貨，Hibi 僅提供下單與對帳工具，不經手買家貨款。
        </div>
      </div>

      {/* 主內容容器（單欄置中 max-w-600px） */}
      <main className="mx-auto max-w-[600px] px-4 py-5">{children}</main>

      {/* PLG 品牌導流區塊 */}
      {showBranding ? (
        <footer className="mx-auto max-w-[600px] px-4 pb-28 pt-2">
          <div className="rounded-2xl border border-[#E85D2A]/25 bg-gradient-to-r from-[#FFF3EE] to-white p-4 shadow-xs">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#E85D2A] text-sm font-extrabold text-white">
                  日
                </span>
                <div>
                  <p className="text-sm font-bold text-slate-900">
                    Powered by Hibi 日々商務助手
                  </p>
                  <p className="text-xs text-slate-600">
                    免費開啟自動對帳開團連結，告別漏單與對帳地獄
                  </p>
                </div>
              </div>
              <Link
                href={registerHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#E85D2A] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#C94A1C]"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>免費開啟開團</span>
              </Link>
            </div>
          </div>
        </footer>
      ) : (
        <div className="h-24" />
      )}
    </div>
  );
}
