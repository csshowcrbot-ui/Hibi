import type { ReactNode } from 'react';
import Link from 'next/link';

interface AuthLayoutProps {
  readonly title: string;
  readonly subtitle: string;
  readonly children: ReactNode;
  readonly footer?: ReactNode;
}

export function AuthLayout({ title, subtitle, children, footer }: AuthLayoutProps) {
  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-[#F8F9FA] px-5 py-10 text-[#1E293B]">
      <div className="w-full max-w-[440px]">
        <div className="mb-6 text-center">
          <Link href="/" className="inline-flex items-center gap-2.5">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#E85D2A] text-lg font-extrabold text-white shadow-sm">
              日
            </span>
            <span className="text-2xl font-extrabold tracking-tight text-slate-900">
              Hibi 日々
            </span>
          </Link>
          <h1 className="mt-4 text-2xl font-bold text-slate-900">{title}</h1>
          <p className="mt-1.5 text-sm leading-6 text-slate-600">{subtitle}</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          {children}
        </div>

        {footer ? (
          <div className="mt-5 text-center text-sm text-slate-600">{footer}</div>
        ) : null}
      </div>
    </div>
  );
}
