'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { LogOut, ShieldAlert } from 'lucide-react';
import type { FinopsKillSwitchMode } from '@contracts/types/api';
import { useAuth } from '@/components/auth/auth-context';
import { StatusBadge } from '@/components/ui/status-badge';

interface AdminShellProps {
  readonly killSwitchMode: FinopsKillSwitchMode;
  readonly children: ReactNode;
}

/**
 * SYS_ADMIN 專屬深靛藍監控台殼層（#1E1B4B）
 */
export function AdminShell({ killSwitchMode, children }: AdminShellProps) {
  const { logout } = useAuth();

  return (
    <div className="min-h-[100dvh] bg-[#F8F9FA] text-[#1E293B]">
      <header className="sticky top-0 z-30 bg-[#1E1B4B] text-white shadow-sm">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15 text-white">
              <ShieldAlert className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <div className="flex items-center gap-2">
                <p className="text-base font-bold tracking-tight">Hibi FinOps 維運監控台</p>
                <span className="rounded-full bg-indigo-400/25 px-2.5 py-0.5 text-xs font-semibold text-indigo-100">
                  SYS_ADMIN 系統維運模式
                </span>
              </div>
              <p className="text-xs text-indigo-200">
                嚴格隔離買家與賣家業務個資，僅呈現彙總財務與 AI 成本指標
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <StatusBadge status={killSwitchMode} />
            <Link
              href="/app/dashboard"
              className="inline-flex min-h-[44px] items-center rounded-lg border border-white/25 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-white/10"
            >
              返回一般視角
            </Link>
            <button
              type="button"
              onClick={() => void logout()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-white/15 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-white/25"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>登出</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1200px] px-4 py-6 sm:px-6 lg:py-8">{children}</main>
    </div>
  );
}
