'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Activity, ArrowLeft, LogOut, ShieldAlert, Users } from 'lucide-react';
import type { FinopsKillSwitchMode } from '@contracts/types/api';
import { useAuth } from '@/components/auth/auth-context';
import { StatusBadge } from '@/components/ui/status-badge';

interface AdminShellProps {
  readonly killSwitchMode?: FinopsKillSwitchMode;
  readonly title?: string;
  readonly subtitle?: string;
  readonly headerActions?: ReactNode;
  readonly children: ReactNode;
}

const ADMIN_NAV_ITEMS = [
  {
    href: '/admin/finops',
    label: 'FinOps 監控台',
    icon: Activity,
  },
  {
    href: '/admin/members',
    label: '會員管理',
    icon: Users,
  },
] as const;

/**
 * SYS_ADMIN 專屬深靛藍維運管理台殼層（#1E1B4B）
 * 統一提供 FinOps 監控台與會員管理分頁切換、安全隔離提示與登出控制。
 */
export function AdminShell({
  killSwitchMode,
  title = 'Hibi 系統維運管理台',
  subtitle = '嚴格隔離買家與賣家業務個資，所有高風險管理操作均寫入不可竄改審計日誌',
  headerActions,
  children,
}: AdminShellProps) {
  const pathname = usePathname();
  const { logout } = useAuth();

  return (
    <div className="min-h-[100dvh] bg-[#F8F9FA] text-[#1E293B]">
      <header className="sticky top-0 z-30 bg-[#1E1B4B] text-white shadow-sm">
        <div className="mx-auto max-w-7xl px-4 py-3.5 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/15 text-white">
                <ShieldAlert className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-base font-bold tracking-tight sm:text-lg">{title}</h1>
                  <span className="rounded-full bg-indigo-400/25 px-2.5 py-0.5 text-xs font-semibold text-indigo-100">
                    SYS_ADMIN
                  </span>
                  {killSwitchMode ? <StatusBadge status={killSwitchMode} /> : null}
                </div>
                <p className="mt-0.5 text-xs text-indigo-200">{subtitle}</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {headerActions}
              <Link
                href="/app/dashboard"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-white/25 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-white/10"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>返回一般視角</span>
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

          {/* 系統管理台分頁導覽列 */}
          <nav
            aria-label="系統管理台導覽"
            className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/15 pt-3"
          >
            {ADMIN_NAV_ITEMS.map((item) => {
              const isActive = pathname === item.href || pathname?.startsWith(`${item.href}/`);
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={isActive ? 'page' : undefined}
                  className={`inline-flex min-h-[44px] items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition ${
                    isActive
                      ? 'bg-white text-[#1E1B4B] shadow-2xs'
                      : 'text-indigo-100 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:py-8">{children}</main>
    </div>
  );
}
