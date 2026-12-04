'use client';

import { Suspense, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Check, Eye, EyeOff, X } from 'lucide-react';
import { AuthLayout } from '@/components/layout/auth-layout';
import { checkPasswordStrength } from '@/components/ui/format';
import { useToast } from '@/components/ui/toast';
import { apiClient, isApiClientError } from '@/lib/api-client';

function RegisterFormContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { showToast } = useToast();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const utmSource = searchParams.get('utm_source') ?? undefined;
  const refCode = searchParams.get('ref') ?? undefined;
  const strength = checkPasswordStrength(password);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);

    const trimmedEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail) || trimmedEmail.length > 254) {
      setErrorMessage('請輸入有效的電子郵件地址');
      return;
    }
    if (!strength.isValid) {
      setErrorMessage('密碼需至少 12 碼，並包含大小寫英文、數字與特殊符號');
      return;
    }
    if (password !== confirmPassword) {
      setErrorMessage('兩次輸入的密碼不一致，請重新確認');
      return;
    }
    if (!acceptedTerms) {
      setErrorMessage('請先勾選同意服務條款與隱私權政策');
      return;
    }

    setSubmitting(true);
    try {
      await apiClient.auth.register({
        email: trimmedEmail,
        password,
        acceptedTerms: true,
        utmSource,
        ref: refCode,
      });
      showToast({
        variant: 'success',
        title: '註冊成功！請前往信箱完成驗證',
        description: '完成 Email 驗證即可解鎖免費 10 次 AI 生成體驗額度。',
      });
      router.push(`/auth/verify-email?email=${encodeURIComponent(trimmedEmail)}`);
    } catch (err) {
      if (isApiClientError(err)) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage('註冊過程發生錯誤，請稍後再試');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout
      title="建立 Hibi 賣家帳號"
      subtitle="30 秒開通免登入開團連結與末五碼智慧對帳，驗證信箱即贈 10 次 AI 體驗。"
      footer={
        <>
          已經有帳號了？{' '}
          <Link href="/auth/login" className="font-semibold text-[#E85D2A] hover:underline">
            立即登入
          </Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        {errorMessage ? (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800"
          >
            {errorMessage}
          </div>
        ) : null}

        <div>
          <label htmlFor="register-email" className="mb-1.5 block text-sm font-semibold text-slate-800">
            電子郵件地址
          </label>
          <input
            id="register-email"
            type="email"
            autoComplete="email"
            required
            maxLength={254}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
          />
        </div>

        <div>
          <label htmlFor="register-password" className="mb-1.5 block text-sm font-semibold text-slate-800">
            設定高強度密碼
          </label>
          <div className="relative">
            <input
              id="register-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              required
              maxLength={128}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="至少 12 碼含大小寫、數字與符號"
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

          {/* 即時密碼強度四項檢核條 */}
          <div className="mt-2.5 grid grid-cols-2 gap-1.5 rounded-xl bg-slate-50 p-3 text-xs">
            {[
              { ok: strength.minLength, label: '至少 12 個字元' },
              { ok: strength.hasUpper && strength.hasLower, label: '包含大小寫英文' },
              { ok: strength.hasDigit, label: '包含數字 (0–9)' },
              { ok: strength.hasSymbol, label: '包含特殊符號 (!@#$)' },
            ].map((rule) => (
              <div
                key={rule.label}
                className={`flex items-center gap-1.5 font-medium ${
                  rule.ok ? 'text-emerald-700' : 'text-slate-500'
                }`}
              >
                {rule.ok ? (
                  <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <X className="h-3.5 w-3.5 shrink-0 opacity-50" aria-hidden="true" />
                )}
                <span>{rule.label}</span>
              </div>
            ))}
          </div>
        </div>

        <div>
          <label
            htmlFor="register-confirm-password"
            className="mb-1.5 block text-sm font-semibold text-slate-800"
          >
            再次確認密碼
          </label>
          <input
            id="register-confirm-password"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            required
            maxLength={128}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="請再次輸入相同密碼"
            className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
          />
        </div>

        <label className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs leading-5 text-slate-700">
          <input
            type="checkbox"
            checked={acceptedTerms}
            onChange={(e) => setAcceptedTerms(e.target.checked)}
            className="mt-0.5 h-5 w-5 shrink-0 rounded border-slate-300 text-[#E85D2A] focus:ring-[#E85D2A]"
          />
          <span>
            我已閱讀並同意《服務條款》與《隱私權政策》，了解 Hibi 為純軟體工具且不代收買家貨款（零二清合規）。
          </span>
        </label>

        <button
          type="submit"
          disabled={submitting}
          className="min-h-[48px] w-full rounded-xl bg-[#E85D2A] px-5 py-3 text-base font-bold text-white shadow-xs transition hover:bg-[#C94A1C] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? '正在建立帳號...' : '免費註冊帳號'}
        </button>
      </form>
    </AuthLayout>
  );
}

export default function RegisterPage() {
  return (
    <Suspense fallback={<div className="min-h-[100dvh] bg-[#F8F9FA]" />}>
      <RegisterFormContent />
    </Suspense>
  );
}
