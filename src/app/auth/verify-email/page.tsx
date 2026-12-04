'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { CheckCircle2, MailCheck, RefreshCw, XCircle } from 'lucide-react';
import { AuthLayout } from '@/components/layout/auth-layout';
import { useToast } from '@/components/ui/toast';
import { apiClient, isApiClientError } from '@/lib/api-client';

function VerifyEmailContent() {
  const searchParams = useSearchParams();
  const { showToast } = useToast();

  const token = searchParams.get('token');
  const email = searchParams.get('email');

  const [status, setStatus] = useState<'idle' | 'verifying' | 'verified' | 'error'>(
    token ? 'verifying' : 'idle',
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const [resending, setResending] = useState(false);

  useEffect(() => {
    if (!token) return;
    let active = true;
    const verify = async () => {
      setStatus('verifying');
      try {
        await apiClient.auth.verifyEmail({ token });
        if (!active) return;
        setStatus('verified');
        showToast({ variant: 'success', title: 'Email 驗證完成，已解鎖 10 次免費 AI 體驗！' });
      } catch (err) {
        if (!active) return;
        setStatus('error');
        setErrorMessage(
          isApiClientError(err) ? err.message : '驗證連結無效或已過期，請重新寄送驗證信。',
        );
      }
    };
    void verify();
    return () => {
      active = false;
    };
  }, [token, showToast]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => {
      setCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const handleResend = async () => {
    setResending(true);
    try {
      const res = await apiClient.auth.resendVerification();
      setCooldown(res.data.cooldownSeconds || 60);
      showToast({ variant: 'success', title: '已重新寄送驗證信，請檢查您的收件匣與垃圾信件匣。' });
    } catch (err) {
      if (isApiClientError(err)) {
        if (err.details?.retryAfterSeconds) {
          setCooldown(err.details.retryAfterSeconds);
        }
        showToast({ variant: 'error', title: '無法重新寄送', description: err.message });
      } else {
        showToast({ variant: 'error', title: '重新寄送失敗，請先登入後再試。' });
      }
    } finally {
      setResending(false);
    }
  };

  return (
    <AuthLayout
      title="Email 信箱驗證"
      subtitle="完成 Email 驗證即可解鎖免費 10 次 AI 生成體驗額度，保護您的帳號安全。"
    >
      {status === 'verifying' ? (
        <div className="py-8 text-center">
          <RefreshCw className="mx-auto h-10 w-10 animate-spin text-[#E85D2A]" aria-hidden="true" />
          <p className="mt-4 text-sm font-semibold text-slate-700">正在驗證您的信箱連結...</p>
        </div>
      ) : null}

      {status === 'verified' ? (
        <div className="space-y-5 py-4 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
            <CheckCircle2 className="h-8 w-8" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-900">信箱驗證成功！</h2>
            <p className="mt-1 text-sm text-slate-600">
              您已獲得免費 10 次 AI 生成體驗額度，立即登入開始 30 秒商家設定。
            </p>
          </div>
          <Link
            href="/auth/login"
            className="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-[#E85D2A] px-5 py-3 text-base font-bold text-white hover:bg-[#C94A1C]"
          >
            前往登入工作台
          </Link>
        </div>
      ) : null}

      {status === 'error' ? (
        <div className="space-y-4 py-4 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-red-100 text-red-700">
            <XCircle className="h-8 w-8" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-red-900">驗證連結無效或已過期</h2>
            <p className="mt-1 text-sm text-slate-600">{errorMessage}</p>
          </div>
          <button
            type="button"
            disabled={resending || cooldown > 0}
            onClick={() => void handleResend()}
            className="min-h-[48px] w-full rounded-xl bg-[#E85D2A] px-5 py-3 text-sm font-bold text-white hover:bg-[#C94A1C] disabled:opacity-60"
          >
            {cooldown > 0
              ? `請於 ${cooldown} 秒後再重新寄送`
              : resending
                ? '寄送中...'
                : '重新發送驗證信'}
          </button>
          <Link
            href="/auth/login"
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            返回登入頁
          </Link>
        </div>
      ) : null}

      {status === 'idle' ? (
        <div className="space-y-5 py-2 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#FFF3EE] text-[#E85D2A]">
            <MailCheck className="h-7 w-7" aria-hidden="true" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-base font-bold text-slate-900">驗證信已寄出</h2>
            <p className="text-sm leading-6 text-slate-600">
              {email ? (
                <>
                  我們已寄送驗證連結至 <strong className="text-slate-900">{email}</strong>。
                </>
              ) : (
                '我們已寄送驗證連結至您的註冊信箱。'
              )}
              請點擊信中連結完成驗證，以解鎖免費 10 次 AI 生成體驗額度。
            </p>
          </div>
          <button
            type="button"
            disabled={resending || cooldown > 0}
            onClick={() => void handleResend()}
            className="min-h-[48px] w-full rounded-xl border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
          >
            {cooldown > 0
              ? `重新發送驗證信（${cooldown} 秒冷卻）`
              : resending
                ? '寄送中...'
                : '沒收到信？重新發送驗證信'}
          </button>
          <Link
            href="/auth/login"
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[#E85D2A] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#C94A1C]"
          >
            我已完成驗證，前往登入
          </Link>
        </div>
      ) : null}
    </AuthLayout>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={<div className="min-h-[100dvh] bg-[#F8F9FA]" />}>
      <VerifyEmailContent />
    </Suspense>
  );
}
