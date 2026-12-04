'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { AuthLayout } from '@/components/layout/auth-layout';
import { useAuth } from '@/components/auth/auth-context';
import { useToast } from '@/components/ui/toast';
import { apiClient, isApiClientError } from '@/lib/api-client';

export default function OnboardingPage() {
  const router = useRouter();
  const { user, setUser } = useAuth();
  const { showToast } = useToast();

  const [merchantName, setMerchantName] = useState('');
  const [contactHandle, setContactHandle] = useState('');
  const [paymentInstructions, setPaymentInstructions] = useState('');
  const [defaultShippingFeeTwd, setDefaultShippingFeeTwd] = useState('60');
  const [defaultFreeShippingTwd, setDefaultFreeShippingTwd] = useState('1000');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);

    const trimmedName = merchantName.trim();
    if (trimmedName.length < 2 || trimmedName.length > 50) {
      setErrorMessage('請輸入 2 至 50 字元的商家名稱');
      return;
    }
    if (paymentInstructions.length > 1000) {
      setErrorMessage('收款指引不得超過 1,000 字');
      return;
    }

    const shippingFee = Math.max(0, Number.parseInt(defaultShippingFeeTwd || '0', 10) || 0);
    const freeThreshold =
      defaultFreeShippingTwd.trim() === ''
        ? null
        : Math.max(0, Number.parseInt(defaultFreeShippingTwd, 10) || 0);

    setSubmitting(true);
    try {
      await apiClient.auth.completeOnboarding({
        merchantName: trimmedName,
        contactHandle: contactHandle.trim() || null,
        paymentInstructions: paymentInstructions.trim() || null,
        defaultShippingFeeTwd: shippingFee,
        defaultFreeShippingTwd: freeThreshold,
      });
      if (user) {
        setUser({ ...user, onboardingCompleted: true });
      }
      showToast({ variant: 'success', title: '商家設定完成！開始您的第一檔開團吧' });
      router.replace('/app/dashboard');
    } catch (err) {
      setErrorMessage(isApiClientError(err) ? err.message : '儲存失敗，請稍後再試');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout
      title="30 秒快速商家設定"
      subtitle="填寫以下基本資訊，未來建立開團活動都會自動帶入，幫您省下重複輸入時間。"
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
          <label htmlFor="ob-merchant-name" className="mb-1.5 block text-sm font-semibold text-slate-800">
            商家顯示名稱 <span className="text-red-600">*</span>
          </label>
          <input
            id="ob-merchant-name"
            type="text"
            required
            maxLength={50}
            value={merchantName}
            onChange={(e) => setMerchantName(e.target.value)}
            placeholder="例如：小花媽咪嚴選團購"
            className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
          />
        </div>

        <div>
          <label htmlFor="ob-contact" className="mb-1.5 block text-sm font-semibold text-slate-800">
            預設聯絡方式（LINE ID 或 IG）
          </label>
          <input
            id="ob-contact"
            type="text"
            maxLength={100}
            value={contactHandle}
            onChange={(e) => setContactHandle(e.target.value)}
            placeholder="例如：LINE @hibi_shop 或 IG @hibi.tw"
            className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
          />
        </div>

        <div>
          <label htmlFor="ob-payment" className="mb-1.5 block text-sm font-semibold text-slate-800">
            預設收款指引文字（純文字或 https:// 連結）
          </label>
          <textarea
            id="ob-payment"
            rows={3}
            maxLength={1000}
            value={paymentInstructions}
            onChange={(e) => setPaymentInstructions(e.target.value)}
            placeholder="例如：請於結單後 48 小時內轉帳至（銀行代碼 822）... 並回填帳號末五碼"
            className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
          />
          <p className="mt-1 text-right text-xs tabular-nums text-slate-500">
            {paymentInstructions.length} / 1,000
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="ob-shipping" className="mb-1.5 block text-sm font-semibold text-slate-800">
              預設運費（NT$）
            </label>
            <input
              id="ob-shipping"
              type="number"
              min={0}
              inputMode="numeric"
              value={defaultShippingFeeTwd}
              onChange={(e) => setDefaultShippingFeeTwd(e.target.value)}
              className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base tabular-nums text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
            />
          </div>
          <div>
            <label htmlFor="ob-free-shipping" className="mb-1.5 block text-sm font-semibold text-slate-800">
              預設免運門檻（選填）
            </label>
            <input
              id="ob-free-shipping"
              type="number"
              min={0}
              inputMode="numeric"
              value={defaultFreeShippingTwd}
              onChange={(e) => setDefaultFreeShippingTwd(e.target.value)}
              placeholder="留空代表無免運"
              className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base tabular-nums text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="min-h-[48px] w-full rounded-xl bg-[#E85D2A] px-5 py-3 text-base font-bold text-white shadow-xs transition hover:bg-[#C94A1C] disabled:opacity-60"
        >
          {submitting ? '儲存中...' : '完成設定，進入工作台'}
        </button>

        <button
          type="button"
          onClick={() => router.replace('/app/dashboard')}
          className="min-h-[44px] w-full rounded-xl px-4 py-2 text-sm font-semibold text-slate-500 transition hover:bg-slate-100 hover:text-slate-700"
        >
          先跳過，稍後於商家設定填寫
        </button>
      </form>
    </AuthLayout>
  );
}
