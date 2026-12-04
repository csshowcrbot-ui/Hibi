'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  CreditCard,
  LayoutDashboard,
  LogOut,
  Plus,
  Settings,
  ShoppingBag,
  Sparkles,
  WifiOff,
} from 'lucide-react';
import type { FinopsKillSwitchMode } from '@contracts/types/api';
import { useAuth } from '@/components/auth/auth-context';
import { FinopsBanner } from '@/components/ui/paywall-modal';

interface NavItem {
  readonly href: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly icon: 'dashboard' | 'campaigns' | 'ai' | 'billing' | 'settings';
}

const NAV_ITEMS: NavItem[] = [
  { href: '/app/dashboard', label: '工作台總覽', shortLabel: '總覽', icon: 'dashboard' },
  { href: '/app/campaigns', label: '開團管理', shortLabel: '開團', icon: 'campaigns' },
  { href: '/app/ai-studio', label: 'AI 文案工作室', shortLabel: 'AI 工作室', icon: 'ai' },
  { href: '/app/billing', label: '方案與點數', shortLabel: '方案', icon: 'billing' },
  { href: '/app/settings', label: '商家設定', shortLabel: '設定', icon: 'settings' },
];

function NavIcon({ type }: { readonly type: NavItem['icon'] }) {
  const cls = 'h-5 w-5 shrink-0';
  switch (type) {
    case 'dashboard':
      return <LayoutDashboard className={cls} aria-hidden="true" />;
    case 'campaigns':
      return <ShoppingBag className={cls} aria-hidden="true" />;
    case 'ai':
      return <Sparkles className={cls} aria-hidden="true" />;
    case 'billing':
      return <CreditCard className={cls} aria-hidden="true" />;
    case 'settings':
      return <Settings className={cls} aria-hidden="true" />;
  }
}

interface MerchantShellProps {
  readonly children: ReactNode;
  readonly finopsMode?: FinopsKillSwitchMode;
  readonly merchantName?: string;
}

export function MerchantShell({
  children,
  finopsMode = 'NORMAL',
  merchantName = '我的團購小舖',
}: MerchantShellProps) {
  const pathname = usePathname();
  const { logout } = useAuth();
  const [isOffline, setIsOffline] = useState(false);

  useEffect(() => {
    const handleOffline = () => setIsOffline(true);
    const handleOnline = () => setIsOffline(false);
    setIsOffline(typeof navigator !== 'undefined' ? !navigator.onLine : false);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, []);

  const isActive = (href: string) =>
    pathname === href || (href !== '/app/dashboard' && pathname.startsWith(`${href}/`));

  return (
    <div className="min-h-[100dvh] bg-[#F8F9FA] text-[#1E293B]">
      {isOffline ? (
        <div
          role="alert"
          className="sticky top-0 z-50 flex items-center justify-center gap-2 bg-[#C94A1C] px-4 py-2 text-xs font-semibold text-white"
        >
          <WifiOff className="h-4 w-4" aria-hidden="true" />
          <span>目前無網路連線，請檢查網路後重試</span>
        </div>
      ) : null}

      <div className="flex min-h-[100dvh]">
        {/* 桌面端左側固定 240px Sidebar */}
        <aside className="hidden w-60 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
          <div className="border-b border-slate-100 px-5 py-5">
            <Link href="/app/dashboard" className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#E85D2A] text-base font-extrabold text-white shadow-sm">
                日
              </span>
              <div>
                <p className="text-base font-extrabold tracking-tight text-slate-900">
                  Hibi 日々
                </p>
                <p className="text-xs text-slate-500">微商開團與對帳助手</p>
              </div>
            </Link>
            <p className="mt-3 truncate rounded-lg bg-[#FFF3EE] px-3 py-1.5 text-xs font-semibold text-[#8F2D0B]">
              {merchantName}
            </p>
          </div>

          <nav aria-label="主要導覽" className="flex-1 space-y-1 p-3">
            {NAV_ITEMS.map((item) => {
              const active = isActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex min-h-[44px] items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition ${
                    active
                      ? 'bg-[#FFF3EE] text-[#C94A1C]'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <NavIcon type={item.icon} />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          <div className="border-t border-slate-100 p-3">
            <button
              type="button"
              onClick={() => void logout()}
              className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
            >
              <LogOut className="h-5 w-5" aria-hidden="true" />
              <span>安全登出</span>
            </button>
          </div>
        </aside>

        {/* 右側主內容區 */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* 頂部標頭（行動端＋桌面端快捷列） */}
          <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur sm:px-6">
            <div className="flex items-center gap-2.5 lg:hidden">
              <Link href="/app/dashboard" className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#E85D2A] text-sm font-extrabold text-white">
                  日
                </span>
                <span className="text-base font-extrabold text-slate-900">Hibi 日々</span>
              </Link>
            </div>
            <div className="hidden text-sm font-medium text-slate-500 lg:block">
              台灣團購主專屬：零漏單・零誤算・零二清合規工具
            </div>
            <div className="flex items-center gap-2">
              <Link
                href="/app/campaigns/new"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#E85D2A] px-3.5 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-[#C94A1C]"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>建立開團</span>
              </Link>
              <button
                type="button"
                onClick={() => void logout()}
                aria-label="登出"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 lg:hidden"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </header>

          {/* 主畫面內容（預留底部行動端導覽列空間） */}
          <main className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-5 pb-24 sm:px-6 lg:py-8 lg:pb-10">
            {finopsMode !== 'NORMAL' ? (
              <div className="mb-5">
                <FinopsBanner mode={finopsMode} />
              </div>
            ) : null}
            {children}
          </main>
        </div>
      </div>

      {/* 行動端底部固定 4 鍵導覽列（< 1024px，含 safe-area-inset-bottom） */}
      <nav
        aria-label="行動端底部導覽"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_12px_rgba(15,23,42,0.06)] backdrop-blur lg:hidden"
      >
        <div className="grid grid-cols-4">
          {[
            NAV_ITEMS[0],
            NAV_ITEMS[1],
            NAV_ITEMS[2],
            NAV_ITEMS[4],
          ].map((item) => {
            if (!item) return null;
            const active =
              isActive(item.href) ||
              (item.href === '/app/settings' && pathname.startsWith('/app/billing'));
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex min-h-[56px] flex-col items-center justify-center gap-1 px-1 py-2 text-xs font-semibold transition ${
                  active ? 'text-[#E85D2A]' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <NavIcon type={item.icon} />
                <span>{item.shortLabel}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
