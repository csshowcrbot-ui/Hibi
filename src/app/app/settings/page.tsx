'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Check,
  KeyRound,
  Lock,
  Save,
  ShieldAlert,
  Sparkles,
  Store,
  Trash2,
} from 'lucide-react';
import type {
  ClosedCampaignCleanupItem,
  SettingsResponse,
  UpdateSettingsRequest,
} from '@contracts/types/api';
import { ConfirmModal } from '@/components/ui/confirm-modal';
import { PaywallModal } from '@/components/ui/paywall-modal';
import { StateContainer, type ViewState } from '@/components/ui/state-container';
import { checkPasswordStrength, formatDateTime } from '@/components/ui/format';
import { useToast } from '@/components/ui/toast';
import { apiClient, isApiClientError } from '@/lib/api-client';

interface ProfileFormState {
  merchantName: string;
  contactHandle: string;
  paymentInstructions: string;
  defaultShippingFeeTwd: string;
  defaultFreeShippingTwd: string;
  hideBranding: boolean;
}

function toProfileForm(data: SettingsResponse): ProfileFormState {
  return {
    merchantName: data.merchantName,
    contactHandle: data.contactHandle ?? '',
    paymentInstructions: data.paymentInstructions ?? '',
    defaultShippingFeeTwd: String(data.defaultShippingFeeTwd),
    defaultFreeShippingTwd:
      data.defaultFreeShippingTwd === null ? '' : String(data.defaultFreeShippingTwd),
    hideBranding: data.hideBranding,
  };
}

function SettingsSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="載入商家設定中">
      <div className="h-64 animate-pulse rounded-xl bg-slate-200/80" />
      <div className="h-32 animate-pulse rounded-xl bg-slate-200/80" />
      <div className="h-56 animate-pulse rounded-xl bg-slate-200/80" />
      <div className="h-44 animate-pulse rounded-xl bg-slate-200/80" />
    </div>
  );
}

export default function SettingsPage() {
  const { showToast } = useToast();

  // 頁面載入狀態
  const [viewState, setViewState] = useState<ViewState>('loading');
  const [loadError, setLoadError] = useState<string | undefined>();
  const [settings, setSettings] = useState<SettingsResponse | null>(null);

  // 商家資料表單狀態
  const [form, setForm] = useState<ProfileFormState>({
    merchantName: '',
    contactHandle: '',
    paymentInstructions: '',
    defaultShippingFeeTwd: '0',
    defaultFreeShippingTwd: '',
    hideBranding: false,
  });
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [savingBranding, setSavingBranding] = useState(false);

  // Paywall 彈窗（Pro 隱藏浮水印）
  const [paywallOpen, setPaywallOpen] = useState(false);

  // 密碼變更狀態
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  // 已結案開團個資匿名化狀態
  const [anonymizeTarget, setAnonymizeTarget] = useState<ClosedCampaignCleanupItem | null>(null);
  const [anonymizing, setAnonymizing] = useState(false);

  const loadSettings = useCallback(async () => {
    setViewState('loading');
    setLoadError(undefined);
    try {
      const res = await apiClient.settings.get();
      setSettings(res.data);
      setForm(toProfileForm(res.data));
      setViewState('normal');
    } catch (err) {
      setLoadError(isApiClientError(err) ? err.message : '無法載入商家設定，請稍後重試。');
      setViewState('error');
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleSaveProfile = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setProfileError(null);

    const trimmedName = form.merchantName.trim();
    if (!trimmedName) {
      setProfileError('請輸入商家／團購主名稱。');
      return;
    }

    const shippingFee = Number(form.defaultShippingFeeTwd);
    if (!Number.isInteger(shippingFee) || shippingFee < 0 || shippingFee > 100000) {
      setProfileError('預設運費須為 0 以上的整數金額。');
      return;
    }

    let freeThreshold: number | null = null;
    if (form.defaultFreeShippingTwd.trim() !== '') {
      const parsed = Number(form.defaultFreeShippingTwd);
      if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 1000000) {
        setProfileError('免運門檻須為正整數金額，或留空表示不啟用免運。');
        return;
      }
      freeThreshold = parsed;
    }

    const payload: UpdateSettingsRequest = {
      merchantName: trimmedName,
      contactHandle: form.contactHandle.trim() || null,
      paymentInstructions: form.paymentInstructions.trim() || null,
      defaultShippingFeeTwd: shippingFee,
      defaultFreeShippingTwd: freeThreshold,
    };

    setSavingProfile(true);
    try {
      const res = await apiClient.settings.update(payload);
      const updated = res.data.tenant;
      setSettings((prev) =>
        prev
          ? {
              ...prev,
              merchantName: updated.merchantName,
              contactHandle: updated.contactHandle,
              paymentInstructions: updated.paymentInstructions,
              defaultShippingFeeTwd: updated.defaultShippingFeeTwd,
              defaultFreeShippingTwd: updated.defaultFreeShippingTwd,
              hideBranding: updated.hideBranding,
            }
          : prev,
      );
      setForm((prev) => ({
        ...prev,
        merchantName: updated.merchantName,
        contactHandle: updated.contactHandle ?? '',
        paymentInstructions: updated.paymentInstructions ?? '',
        defaultShippingFeeTwd: String(updated.defaultShippingFeeTwd),
        defaultFreeShippingTwd:
          updated.defaultFreeShippingTwd === null ? '' : String(updated.defaultFreeShippingTwd),
        hideBranding: updated.hideBranding,
      }));
      showToast({ variant: 'success', title: '商家資料已儲存' });
    } catch (err) {
      setProfileError(isApiClientError(err) ? err.message : '儲存失敗，請稍後再試。');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleToggleBranding = async () => {
    if (!settings) return;
    if (!settings.canHideBranding) {
      setPaywallOpen(true);
      return;
    }

    const nextValue = !form.hideBranding;
    setSavingBranding(true);
    try {
      const res = await apiClient.settings.update({ hideBranding: nextValue });
      const updated = res.data.tenant.hideBranding;
      setForm((prev) => ({ ...prev, hideBranding: updated }));
      setSettings((prev) => (prev ? { ...prev, hideBranding: updated } : prev));
      showToast({
        variant: 'success',
        title: updated ? '已隱藏公開頁品牌浮水印' : '已恢復顯示品牌浮水印',
      });
    } catch (err) {
      if (isApiClientError(err) && err.code === 'PLAN_UPGRADE_REQUIRED') {
        setPaywallOpen(true);
      } else {
        showToast({
          variant: 'error',
          title: '無法更新品牌浮水印設定',
          description: isApiClientError(err) ? err.message : '請稍後再試。',
        });
      }
    } finally {
      setSavingBranding(false);
    }
  };

  const strength = checkPasswordStrength(newPassword);
  const passwordMismatch = confirmPassword.length > 0 && newPassword !== confirmPassword;

  const handleChangePassword = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setPasswordError(null);

    if (!currentPassword) {
      setPasswordError('請輸入目前使用的密碼。');
      return;
    }
    if (!strength.isValid) {
      setPasswordError('新密碼未符合安全強度要求（需至少 12 字元且包含大小寫英文、數字與特殊符號）。');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('兩次輸入的新密碼不一致。');
      return;
    }

    setChangingPassword(true);
    try {
      await apiClient.settings.changePassword({
        currentPassword,
        newPassword,
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      showToast({
        variant: 'success',
        title: '密碼已變更',
        description: '其他裝置的登入工作階段已自動登出以確保帳號安全。',
      });
    } catch (err) {
      setPasswordError(isApiClientError(err) ? err.message : '變更密碼失敗，請稍後再試。');
    } finally {
      setChangingPassword(false);
    }
  };

  const handleConfirmAnonymize = async (payload: { confirmKeyword?: 'CONFIRM' }) => {
    if (!anonymizeTarget || payload.confirmKeyword !== 'CONFIRM') return;
    setAnonymizing(true);
    try {
      const res = await apiClient.settings.anonymizeCampaignPii(anonymizeTarget.id, {
        confirmKeyword: 'CONFIRM',
      });
      const { anonymizedAt, anonymizedOrderCount } = res.data;
      setSettings((prev) =>
        prev
          ? {
              ...prev,
              closedCampaignsForCleanup: prev.closedCampaignsForCleanup.map((item) =>
                item.id === anonymizeTarget.id ? { ...item, piiAnonymizedAt: anonymizedAt } : item,
              ),
            }
          : prev,
      );
      setAnonymizeTarget(null);
      showToast({
        variant: 'success',
        title: '買家個資已匿名化',
        description: `已完成 ${anonymizedOrderCount.toLocaleString('zh-TW')} 筆訂單的個資去識別化。`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: '個資匿名化失敗',
        description: isApiClientError(err) ? err.message : '請稍後再試。',
      });
    } finally {
      setAnonymizing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[22px] font-bold leading-[30px] text-slate-900 lg:text-[28px] lg:leading-9">
          商家設定與資料隱私
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          管理您的團購品牌資訊、預設運費與收款指引、帳號密碼，以及已結案開團的個資匿名化。
        </p>
      </div>

      <StateContainer
        state={viewState}
        loadingSkeleton={<SettingsSkeleton />}
        errorTitle="無法載入商家設定"
        errorMessage={loadError}
        onRetry={() => void loadSettings()}
      >
        {settings ? (
          <div className="space-y-6">
            {/* 1. 商家基本資料與收款設定 */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
              <div className="mb-4 flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#FFF3EE] text-[#E85D2A]">
                  <Store className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900">商家基本資料與預設條件</h2>
                  <p className="text-xs text-slate-500">建立新開團時將自動帶入以下預設值</p>
                </div>
              </div>

              <form onSubmit={handleSaveProfile} className="space-y-4">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <label
                      htmlFor="settings-merchant-name"
                      className="mb-1.5 block text-sm font-semibold text-slate-800"
                    >
                      商家／團購主名稱 <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="settings-merchant-name"
                      type="text"
                      required
                      maxLength={80}
                      value={form.merchantName}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, merchantName: e.target.value }))
                      }
                      placeholder="例如：小花嚴選日本代購"
                      className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="settings-contact-handle"
                      className="mb-1.5 block text-sm font-semibold text-slate-800"
                    >
                      聯絡方式（LINE ID / IG 帳號）
                    </label>
                    <input
                      id="settings-contact-handle"
                      type="text"
                      maxLength={80}
                      value={form.contactHandle}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, contactHandle: e.target.value }))
                      }
                      placeholder="例如：LINE @hibishop 或 IG @hibi.select"
                      className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <label
                      htmlFor="settings-shipping-fee"
                      className="mb-1.5 block text-sm font-semibold text-slate-800"
                    >
                      預設運費（NT$）
                    </label>
                    <input
                      id="settings-shipping-fee"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={100000}
                      step={1}
                      value={form.defaultShippingFeeTwd}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, defaultShippingFeeTwd: e.target.value }))
                      }
                      className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base tabular-nums text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="settings-free-shipping"
                      className="mb-1.5 block text-sm font-semibold text-slate-800"
                    >
                      預設免運門檻（NT$，留空表示不啟用）
                    </label>
                    <input
                      id="settings-free-shipping"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={1000000}
                      step={1}
                      value={form.defaultFreeShippingTwd}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, defaultFreeShippingTwd: e.target.value }))
                      }
                      placeholder="例如：1500"
                      className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base tabular-nums text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="settings-payment-instructions"
                    className="mb-1.5 block text-sm font-semibold text-slate-800"
                  >
                    預設收款指引（顯示於買家訂單明細頁）
                  </label>
                  <textarea
                    id="settings-payment-instructions"
                    rows={4}
                    maxLength={1000}
                    value={form.paymentInstructions}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, paymentInstructions: e.target.value }))
                    }
                    placeholder="例如：請於下單後 48 小時內透過 LINE Pay 或官方收款說明完成轉帳，並回填帳號末五碼。"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
                  />
                  <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
                    <span>建議填寫銀行代碼、轉帳期限與注意事項，純文字顯示不執行 HTML。</span>
                    <span className="tabular-nums">{form.paymentInstructions.length} / 1000</span>
                  </div>
                </div>

                {profileError ? (
                  <div
                    role="alert"
                    className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
                  >
                    {profileError}
                  </div>
                ) : null}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#E85D2A] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#C94A1C] disabled:opacity-50"
                  >
                    <Save className="h-4 w-4" aria-hidden="true" />
                    <span>{savingProfile ? '儲存中...' : '儲存商家資料'}</span>
                  </button>
                </div>
              </form>
            </section>

            {/* 2. Pro 隱藏品牌浮水印 */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#FFF3EE] text-[#E85D2A]">
                    <Sparkles className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-bold text-slate-900">隱藏公開下單頁品牌浮水印</h2>
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#FFF3EE] px-2.5 py-0.5 text-xs font-bold text-[#8F2D0B]">
                        {settings.canHideBranding ? 'Pro 已解鎖' : 'Pro 專屬'}
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-slate-600">
                      開啟後，買家瀏覽您的公開下單頁與訂單查詢頁時，底部將不再顯示「Powered by Hibi」標籤。
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.hideBranding}
                    aria-label="隱藏公開下單頁品牌浮水印"
                    disabled={savingBranding}
                    onClick={() => void handleToggleBranding()}
                    className={`relative inline-flex h-11 w-20 shrink-0 items-center rounded-full border-2 p-1 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E85D2A] disabled:opacity-50 ${
                      form.hideBranding && settings.canHideBranding
                        ? 'border-[#E85D2A] bg-[#E85D2A]'
                        : 'border-slate-300 bg-slate-200'
                    }`}
                  >
                    <span
                      className={`inline-flex h-8 w-8 items-center justify-center rounded-full bg-white shadow-sm transition-transform ${
                        form.hideBranding && settings.canHideBranding
                          ? 'translate-x-9 text-[#E85D2A]'
                          : 'translate-x-0 text-slate-500'
                      }`}
                    >
                      {!settings.canHideBranding ? (
                        <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : null}
                    </span>
                  </button>
                </div>
              </div>
            </section>

            {/* 3. 密碼變更 */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
              <div className="mb-4 flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                  <KeyRound className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900">變更登入密碼</h2>
                  <p className="text-xs text-slate-500">
                    密碼需至少 12 字元，並同時包含英文大寫、小寫、數字與特殊符號
                  </p>
                </div>
              </div>

              <form onSubmit={handleChangePassword} className="space-y-4">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  <div>
                    <label
                      htmlFor="settings-current-password"
                      className="mb-1.5 block text-sm font-semibold text-slate-800"
                    >
                      目前密碼
                    </label>
                    <input
                      id="settings-current-password"
                      type="password"
                      autoComplete="current-password"
                      required
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="settings-new-password"
                      className="mb-1.5 block text-sm font-semibold text-slate-800"
                    >
                      新密碼
                    </label>
                    <input
                      id="settings-new-password"
                      type="password"
                      autoComplete="new-password"
                      required
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="settings-confirm-password"
                      className="mb-1.5 block text-sm font-semibold text-slate-800"
                    >
                      確認新密碼
                    </label>
                    <input
                      id="settings-confirm-password"
                      type="password"
                      autoComplete="new-password"
                      required
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
                    />
                  </div>
                </div>

                {/* 即時密碼強度檢核 */}
                <div className="flex flex-wrap gap-2 text-xs">
                  {[
                    { ok: strength.minLength, label: '至少 12 字元' },
                    { ok: strength.hasUpper, label: '大寫英文' },
                    { ok: strength.hasLower, label: '小寫英文' },
                    { ok: strength.hasDigit, label: '數字' },
                    { ok: strength.hasSymbol, label: '特殊符號' },
                  ].map((rule) => (
                    <span
                      key={rule.label}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 font-medium ${
                        rule.ok
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                          : 'border-slate-200 bg-slate-50 text-slate-500'
                      }`}
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      {rule.label}
                    </span>
                  ))}
                  {passwordMismatch ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2.5 py-1 font-medium text-red-700">
                      兩次輸入的新密碼不一致
                    </span>
                  ) : null}
                </div>

                {passwordError ? (
                  <div
                    role="alert"
                    className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
                  >
                    {passwordError}
                  </div>
                ) : null}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={changingPassword || !strength.isValid || passwordMismatch}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {changingPassword ? '更新密碼中...' : '更新密碼'}
                  </button>
                </div>
              </form>
            </section>

            {/* 4. 已結案開團手動個資匿名化 */}
            <section className="rounded-xl border border-red-200 bg-white p-5 shadow-2xs">
              <div className="mb-4 flex items-start gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-red-50 text-red-700">
                  <ShieldAlert className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    已結案開團手動個資匿名化（個資法合規）
                  </h2>
                  <p className="mt-1 text-sm text-slate-600">
                    針對已結單且完成出貨的開團活動，可手動立即清除買家姓名、手機號碼與配送地址。此操作
                    <strong className="text-red-700">不可復原</strong>，僅保留帳務金額與訂單統計。
                  </p>
                </div>
              </div>

              <StateContainer
                state={settings.closedCampaignsForCleanup.length === 0 ? 'empty' : 'normal'}
                emptyTitle="目前沒有可匿名化的已結案開團"
                emptyDescription="當開團活動狀態切換為「已結單」後，將會顯示在此處供您執行買家個資匿名化。"
              >
                <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200">
                  {settings.closedCampaignsForCleanup.map((campaign) => {
                    const isAnonymized = campaign.piiAnonymizedAt !== null;
                    return (
                      <li
                        key={campaign.id}
                        className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-slate-900">
                            {campaign.title}
                          </p>
                          <p className="mt-1 text-xs tabular-nums text-slate-500">
                            結案時間：{formatDateTime(campaign.closedAt)}｜訂單數：
                            {campaign.orderCount.toLocaleString('zh-TW')} 筆
                          </p>
                          {isAnonymized ? (
                            <p className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              已於 {formatDateTime(campaign.piiAnonymizedAt)} 完成個資匿名化
                            </p>
                          ) : null}
                        </div>

                        {isAnonymized ? (
                          <span className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-800">
                            已完成匿名化
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setAnonymizeTarget(campaign)}
                            className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-4 py-2 text-sm font-semibold text-red-700 transition hover:bg-red-100"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                            <span>匿名化買家個資</span>
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </StateContainer>
            </section>
          </div>
        ) : null}
      </StateContainer>

      {/* Pro 浮水印付費牆彈窗 */}
      <PaywallModal
        open={paywallOpen}
        reason="PRO_BRANDING"
        onClose={() => setPaywallOpen(false)}
      />

      {/* 個資匿名化高風險二次確認彈窗（強制輸入 CONFIRM） */}
      <ConfirmModal
        open={anonymizeTarget !== null}
        mode="danger"
        title="確定要永久匿名化此開團的買家個資？"
        description="執行後將立即覆寫並清除該開團所有訂單的買家真實姓名、手機號碼與配送地址，無法還原。"
        details={
          anonymizeTarget ? (
            <div className="space-y-1.5">
              <p className="font-semibold text-slate-900">開團名稱：{anonymizeTarget.title}</p>
              <p className="tabular-nums text-slate-600">
                影響訂單數：{anonymizeTarget.orderCount.toLocaleString('zh-TW')} 筆
              </p>
              <p className="flex items-center gap-1.5 text-xs font-medium text-red-700">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                請確認此開團所有包裹均已配送完成且無售後聯絡需求。
              </p>
            </div>
          ) : null
        }
        requireKeyword="CONFIRM"
        confirmLabel="確認永久匿名化"
        loading={anonymizing}
        onCancel={() => {
          if (!anonymizing) setAnonymizeTarget(null);
        }}
        onConfirm={handleConfirmAnonymize}
      />
    </div>
  );
}
