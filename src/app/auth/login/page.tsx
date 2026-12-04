'use client';

import { Suspense, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, Eye, EyeOff } from 'lucide-react';
import { AuthLayout } from '@/components/layout/auth-layout';
import { useAuth } from '@/components/auth/auth-context';
import { useToast } from '@/components/ui/toast';
import { isApiClientError } from '@/lib/api-client';

function formatLockCountdown(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function LoginFormContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { login } = useAuth();
  const { showToast } = useToast();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lockSeconds, setLockSeconds] = useState<number>(0);

  useEffect(() => {
    if (lockSeconds <= 0) return;
    const timer = setInterval(() => {
      setLockSeconds((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [lockSeconds]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setErrorMessage('請輸入電子郵件與密碼');
      return;
    }

    setSubmitting(true);
    try {
      const user = await login({ email: trimmedEmail, password });
      showToast({ variant: 'success', title: '登入成功，歡迎回來！' });

      const returnUrl = searchParams.get('returnUrl');
      if (returnUrl && returnUrl.startsWith('/') && !returnUrl.startsWith('//')) {
        router.replace(returnUrl);
        return;
      }

      if (user.role === 'SYS_ADMIN') {
        router.replace('/admin/finops');
      } else if (!user.onboardingCompleted && user.role === 'MERCHANT_OWNER') {
        router.replace('/onboarding');
      } else {
        router.replace('/app/dashboard');
      }
    } catch (err) {
      if (isApiClientError(err)) {
        if (err.code === 'ACCOUNT_LOCKED') {
          const retry = err.details?.retryAfterSeconds ?? 1800;
          setLockSeconds(retry);
        }
        setErrorMessage(err.message);
      } else {
        setErrorMessage('登入失敗，請稍後再試');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout
      title="登入 Hibi 工作台"
      subtitle="歡迎回來！管理您的開團活動、AI 文案與末五碼智慧對帳。"
      footer={
        <>
          還沒有帳號？{' '}
          <Link href="/auth/register" className="font-semibold text-[#E85D2A] hover:underline">
            免費註冊
          </Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        {lockSeconds > 0 ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-sm text-amber-950"
          >
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
            <div>
              <p className="font-bold">帳號暫時鎖定保護中</p>
              <p className="mt-0.5 text-xs tabular-nums">
                連續密碼錯誤已達上限，請於{' '}
                <strong className="font-mono">{formatLockCountdown(lockSeconds)}</strong> 後再試。
              </p>
            </div>
          </div>
        ) : null}

        {errorMessage && lockSeconds === 0 ? (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800"
          >
            {errorMessage}
          </div>
        ) : null}

        <div>
          <label htmlFor="login-email" className="mb-1.5 block text-sm font-semibold text-slate-800">
            電子郵件地址
          </label>
          <input
            id="login-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
          />
        </div>

        <div>
          <label htmlFor="login-password" className="mb-1.5 block text-sm font-semibold text-slate-800">
            密碼
          </label>
          <div className="relative">
            <input
              id="login-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="請輸入密碼"
              className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 pr-12 text-base text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? '隱藏密碼' : '顯示密碼'}
              className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
            >
              {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={submitting || lockSeconds > 0}
          className="min-h-[48px] w-full rounded-xl bg-[#E85D2A] px-5 py-3 text-base font-bold text-white shadow-xs transition hover:bg-[#C94A1C] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? '登入中...' : '登入工作台'}
        </button>
      </form>
    </AuthLayout>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-[100dvh] bg-[#F8F9FA]" />}>
      <LoginFormContent />
    </Suspense>
  );
}
