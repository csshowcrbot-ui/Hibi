'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  AlertCircle,
  Clock,
  Lock,
  Minus,
  Plus,
  ShoppingBag,
  Sparkles,
} from 'lucide-react';
import type { PublicCampaignResponse } from '@contracts/types/api';
import { BuyerPublicLayout } from '@/components/layout/buyer-public-layout';
import {
  formatCountdown,
  formatDateTime,
  formatTwd,
  isValidTwPhone,
  normalizeTwPhone,
} from '@/components/ui/format';
import { ToastProvider, useToast } from '@/components/ui/toast';
import { apiClient, generateIdempotencyKey, isApiClientError } from '@/lib/api-client';

interface CartSelection {
  quantity: number;
  variant: string | null;
}

function PublicCampaignContent() {
  const params = useParams<{ campaignSlug: string }>();
  const router = useRouter();
  const { showToast } = useToast();
  const slug = params.campaignSlug;

  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [data, setData] = useState<PublicCampaignResponse | null>(null);

  const [cart, setCart] = useState<Record<string, CartSelection>>({});
  const [outOfStockItemIds, setOutOfStockItemIds] = useState<string[]>([]);

  const [buyerNickname, setBuyerNickname] = useState('');
  const [buyerName, setBuyerName] = useState('');
  const [buyerPhone, setBuyerPhone] = useState('');
  const [deliveryInfo, setDeliveryInfo] = useState('');
  const [buyerNote, setBuyerNote] = useState('');
  const [acceptedPrivacy, setAcceptedPrivacy] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const fetchCampaign = useCallback(async () => {
    if (!slug) return;
    setLoading(true);
    setLoadError(null);
    setNotFound(false);
    try {
      const res = await apiClient.publicApi.getCampaign(slug);
      setData(res.data);
      setCart((prev) => {
        const next: Record<string, CartSelection> = {};
        for (const item of res.data.campaign.items) {
          const existing = prev[item.id];
          next[item.id] = {
            quantity: existing?.quantity ?? 0,
            variant: existing?.variant ?? item.variants[0] ?? null,
          };
        }
        return next;
      });
    } catch (err) {
      if (isApiClientError(err) && err.status === 404) {
        setNotFound(true);
      } else {
        setLoadError(isApiClientError(err) ? err.message : '無法載入開團活動資訊，請稍後再試。');
      }
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void fetchCampaign();
  }, [fetchCampaign]);

  const totals = useMemo(() => {
    if (!data) {
      return { totalQty: 0, subtotal: 0, shippingFee: 0, total: 0, freeRemaining: null as number | null };
    }
    let totalQty = 0;
    let subtotal = 0;
    for (const item of data.campaign.items) {
      const qty = cart[item.id]?.quantity ?? 0;
      if (qty > 0) {
        totalQty += qty;
        subtotal += item.priceTwd * qty;
      }
    }
    const threshold = data.campaign.freeShippingThresholdTwd;
    const isFree =
      totalQty === 0 || (threshold !== null && subtotal >= threshold);
    const shippingFee = totalQty === 0 ? 0 : isFree ? 0 : data.campaign.shippingFeeTwd;
    const freeRemaining =
      threshold !== null && subtotal < threshold ? threshold - subtotal : null;

    return {
      totalQty,
      subtotal,
      shippingFee,
      total: subtotal + shippingFee,
      freeRemaining,
    };
  }, [data, cart]);

  const updateQuantity = (itemId: string, delta: number, remainingStock: number | null) => {
    setOutOfStockItemIds((prev) => prev.filter((id) => id !== itemId));
    setCart((prev) => {
      const current = prev[itemId] ?? { quantity: 0, variant: null };
      const maxAllowed = remainingStock === null ? 99 : Math.min(99, remainingStock);
      const nextQty = Math.max(0, Math.min(maxAllowed, current.quantity + delta));
      return {
        ...prev,
        [itemId]: { ...current, quantity: nextQty },
      };
    });
  };

  const updateVariant = (itemId: string, variant: string) => {
    setCart((prev) => {
      const current = prev[itemId] ?? { quantity: 0, variant: null };
      return {
        ...prev,
        [itemId]: { ...current, variant },
      };
    });
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!data || submitting) return;
    setFormError(null);

    const selectedItems = data.campaign.items
      .map((item) => {
        const sel = cart[item.id];
        return {
          campaignItemId: item.id,
          variant: sel?.variant ?? null,
          quantity: sel?.quantity ?? 0,
        };
      })
      .filter((entry) => entry.quantity > 0);

    if (selectedItems.length === 0) {
      setFormError('請至少選擇一項商品');
      return;
    }

    const trimmedNickname = buyerNickname.trim();
    if (trimmedNickname.length < 1 || trimmedNickname.length > 40) {
      setFormError('請填寫您的 LINE 暱稱或稱呼（1–40 字）');
      return;
    }

    const normalizedPhone = normalizeTwPhone(buyerPhone);
    if (!isValidTwPhone(normalizedPhone)) {
      setFormError('請輸入正確的 10 碼台灣手機號碼（09 開頭）');
      return;
    }

    const trimmedDelivery = deliveryInfo.trim();
    if (trimmedDelivery.length < 2 || trimmedDelivery.length > 200) {
      setFormError('請填寫取貨門市或收件資訊（2–200 字）');
      return;
    }

    if (buyerNote.length > 300) {
      setFormError('備註不得超過 300 字');
      return;
    }

    if (!acceptedPrivacy) {
      setFormError('請勾選同意隱私權政策以送出訂單');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiClient.publicApi.createOrder(
        data.campaign.slug,
        {
          items: selectedItems,
          buyerNickname: trimmedNickname,
          buyerName: buyerName.trim() || null,
          buyerPhone: normalizedPhone,
          deliveryInfo: trimmedDelivery,
          buyerNote: buyerNote.trim() || null,
          acceptedPrivacy: true,
        },
        generateIdempotencyKey(),
      );
      showToast({
        variant: 'success',
        title: `訂單 ${res.data.orderNumber} 已成立！`,
        description: '請收藏下頁的專屬查詢連結以回報匯款末五碼。',
      });
      router.push(`/o/${encodeURIComponent(res.data.orderToken)}`);
    } catch (err) {
      if (isApiClientError(err)) {
        if (err.code === 'OUT_OF_STOCK' && err.details?.remainingStockByItemId) {
          setOutOfStockItemIds(Object.keys(err.details.remainingStockByItemId));
          void fetchCampaign();
        }
        setFormError(err.message);
      } else {
        setFormError('送出訂單失敗，請稍後再試。');
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-[100dvh] bg-[#F8F9FA]">
        <div className="mx-auto max-w-[600px] space-y-4 px-4 py-6" aria-busy="true">
          <div className="h-20 animate-pulse rounded-2xl bg-slate-200/80" />
          <div className="h-32 animate-pulse rounded-2xl bg-slate-200/80" />
          <div className="h-32 animate-pulse rounded-2xl bg-slate-200/80" />
          <div className="h-32 animate-pulse rounded-2xl bg-slate-200/80" />
        </div>
      </div>
    );
  }

  if (notFound) {
    return (
      <BuyerPublicLayout merchantName="Hibi 日々開團連結" showBranding>
        <div className="rounded-2xl border border-slate-200 bg-white px-6 py-12 text-center shadow-2xs">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-slate-100 text-slate-500">
            <ShoppingBag className="h-7 w-7" aria-hidden="true" />
          </div>
          <h1 className="mt-4 text-lg font-bold text-slate-900">找不到此開團活動</h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            找不到此開團活動或連結已失效，請向團購主確認最新開團連結。
          </p>
          <Link
            href="/"
            className="mt-6 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#E85D2A] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#C94A1C]"
          >
            認識 Hibi 日々
          </Link>
        </div>
      </BuyerPublicLayout>
    );
  }

  if (loadError || !data) {
    return (
      <BuyerPublicLayout merchantName="Hibi 日々開團連結" showBranding>
        <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-6 text-center">
          <AlertCircle className="mx-auto h-8 w-8 text-red-700" aria-hidden="true" />
          <p className="mt-2 text-sm font-semibold text-red-900">{loadError ?? '載入失敗'}</p>
          <button
            type="button"
            onClick={() => void fetchCampaign()}
            className="mt-4 min-h-[44px] rounded-xl bg-red-700 px-5 py-2 text-sm font-semibold text-white hover:bg-red-800"
          >
            重新載入
          </button>
        </div>
      </BuyerPublicLayout>
    );
  }

  const isClosed = data.campaign.status !== 'OPEN';
  const countdown = formatCountdown(data.campaign.closesAt);

  return (
    <BuyerPublicLayout
      merchantName={data.merchantName}
      contactHandle={data.contactHandle}
      showBranding={data.showBranding}
      plgRef={data.campaign.slug}
    >
      <form id="public-order-form" onSubmit={handleSubmit} className="space-y-5" noValidate>
        {/* 活動主標頭卡片 */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
          {isClosed ? (
            <div className="mb-3 flex items-center gap-2 rounded-xl border border-slate-300 bg-slate-100 px-3.5 py-2.5 text-xs font-semibold text-slate-700">
              <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                本團購已{data.campaign.closesAt ? `於 ${formatDateTime(data.campaign.closesAt)} ` : ''}
                結單，無法新增訂單。
              </span>
            </div>
          ) : null}

          <h1 className="text-xl font-extrabold leading-7 text-slate-900 sm:text-2xl">
            {data.campaign.title}
          </h1>

          {countdown && !isClosed ? (
            <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-[#FFF3EE] px-3 py-1 text-xs font-semibold text-[#8F2D0B]">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{countdown}</span>
            </p>
          ) : null}

          {data.campaign.description ? (
            <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-slate-600">
              {data.campaign.description}
            </p>
          ) : null}
        </section>

        {/* 商品選購區 */}
        <section className="space-y-3" aria-label="商品清單">
          <h2 className="text-base font-bold text-slate-900">1. 選擇商品與數量</h2>

          {data.campaign.items.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center text-sm text-slate-600">
              團購主正在準備商品中，請稍後再回來。
            </div>
          ) : (
            data.campaign.items.map((item) => {
              const sel = cart[item.id] ?? { quantity: 0, variant: item.variants[0] ?? null };
              const soldOut = item.remainingStock !== null && item.remainingStock <= 0;
              const highlightedError = outOfStockItemIds.includes(item.id);
              const atMax =
                item.remainingStock !== null && sel.quantity >= item.remainingStock;

              return (
                <div
                  key={item.id}
                  className={`rounded-2xl border bg-white p-4 shadow-2xs transition ${
                    highlightedError
                      ? 'border-red-400 ring-2 ring-red-100'
                      : sel.quantity > 0
                        ? 'border-[#E85D2A]'
                        : 'border-slate-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <h3 className="text-base font-bold text-slate-900">{item.name}</h3>
                      <p className="mt-1 text-lg font-extrabold text-[#E85D2A] tabular-nums">
                        {formatTwd(item.priceTwd)}
                      </p>
                    </div>
                    {item.remainingStock !== null ? (
                      <span
                        className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums ${
                          soldOut
                            ? 'bg-slate-200 text-slate-600'
                            : item.remainingStock <= 5
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {soldOut ? '已售完' : `剩餘 ${item.remainingStock} 件`}
                      </span>
                    ) : null}
                  </div>

                  {highlightedError ? (
                    <p role="alert" className="mt-2 text-xs font-semibold text-red-700">
                      此品項庫存已變動，請調整購買數量後重試。
                    </p>
                  ) : null}

                  {/* 規格膠囊 */}
                  {item.variants.length > 0 ? (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {item.variants.map((variant) => {
                        const selected = sel.variant === variant;
                        return (
                          <button
                            key={variant}
                            type="button"
                            disabled={isClosed || soldOut}
                            onClick={() => updateVariant(item.id, variant)}
                            className={`min-h-[38px] rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                              selected
                                ? 'border-[#E85D2A] bg-[#FFF3EE] text-[#8F2D0B]'
                                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                            } disabled:opacity-50`}
                          >
                            {variant}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}

                  {/* 數量步進器（44x44px） */}
                  <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
                    <span className="text-xs font-medium text-slate-500">購買數量</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isClosed || soldOut || sel.quantity <= 0}
                        onClick={() => updateQuantity(item.id, -1, item.remainingStock)}
                        aria-label={`減少 ${item.name} 數量`}
                        className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-700 transition hover:bg-slate-50 disabled:opacity-40"
                      >
                        <Minus className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <span className="min-w-[2.5rem] text-center text-base font-bold tabular-nums text-slate-900">
                        {sel.quantity}
                      </span>
                      <button
                        type="button"
                        disabled={isClosed || soldOut || atMax}
                        onClick={() => updateQuantity(item.id, 1, item.remainingStock)}
                        aria-label={`增加 ${item.name} 數量`}
                        className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#E85D2A] bg-[#FFF3EE] text-[#C94A1C] transition hover:bg-[#E85D2A] hover:text-white disabled:opacity-40"
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </section>

        {/* 運費與金額試算卡片 */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
          <h2 className="text-base font-bold text-slate-900">2. 運費與金額試算</h2>

          {data.campaign.freeShippingThresholdTwd !== null ? (
            <div className="mt-3 rounded-xl bg-[#FFF3EE] p-3">
              <div className="flex items-center justify-between text-xs font-semibold text-[#8F2D0B]">
                <span className="inline-flex items-center gap-1">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  {totals.freeRemaining === null && totals.totalQty > 0
                    ? '已達免運門檻！'
                    : `滿 ${formatTwd(data.campaign.freeShippingThresholdTwd)} 免運${
                        totals.freeRemaining !== null
                          ? `（再湊 ${formatTwd(totals.freeRemaining)} 即享免運）`
                          : ''
                      }`}
                </span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-white">
                <div
                  className="h-full rounded-full bg-[#E85D2A] transition-all duration-300"
                  style={{
                    width: `${Math.min(
                      100,
                      data.campaign.freeShippingThresholdTwd > 0
                        ? Math.round(
                            (totals.subtotal / data.campaign.freeShippingThresholdTwd) * 100,
                          )
                        : 100,
                    )}%`,
                  }}
                />
              </div>
            </div>
          ) : null}

          <dl className="mt-4 space-y-2 text-sm">
            <div className="flex justify-between text-slate-600">
              <dt>商品小計（共 {totals.totalQty} 件）</dt>
              <dd className="font-semibold tabular-nums text-slate-900">
                {formatTwd(totals.subtotal)}
              </dd>
            </div>
            <div className="flex justify-between text-slate-600">
              <dt>運費</dt>
              <dd className="font-semibold tabular-nums text-slate-900">
                {totals.totalQty === 0
                  ? '—'
                  : totals.shippingFee === 0
                    ? '免運 (NT$ 0)'
                    : formatTwd(totals.shippingFee)}
              </dd>
            </div>
            <div className="flex justify-between border-t border-slate-200 pt-2.5 text-base font-extrabold text-slate-900">
              <dt>應付總金額</dt>
              <dd className="text-[#E85D2A] tabular-nums">{formatTwd(totals.total)}</dd>
            </div>
          </dl>
        </section>

        {/* 買家聯絡與取貨表單 */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
          <h2 className="text-base font-bold text-slate-900">3. 填寫聯絡與取貨資訊</h2>

          {formError ? (
            <div
              role="alert"
              className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800"
            >
              {formError}
            </div>
          ) : null}

          <div className="mt-4 space-y-4">
            <div>
              <label htmlFor="buyer-nickname" className="mb-1.5 block text-sm font-semibold text-slate-800">
                LINE 暱稱／稱呼 <span className="text-red-600">*</span>
              </label>
              <input
                id="buyer-nickname"
                type="text"
                required
                disabled={isClosed}
                maxLength={40}
                value={buyerNickname}
                onChange={(e) => setBuyerNickname(e.target.value)}
                placeholder="方便團購主核對，例如：小美媽咪"
                className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20 disabled:bg-slate-100"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="buyer-name" className="mb-1.5 block text-sm font-semibold text-slate-800">
                  真實姓名（選填，超取建議填寫）
                </label>
                <input
                  id="buyer-name"
                  type="text"
                  disabled={isClosed}
                  maxLength={40}
                  value={buyerName}
                  onChange={(e) => setBuyerName(e.target.value)}
                  placeholder="王小明"
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20 disabled:bg-slate-100"
                />
              </div>
              <div>
                <label htmlFor="buyer-phone" className="mb-1.5 block text-sm font-semibold text-slate-800">
                  聯絡手機（10 碼） <span className="text-red-600">*</span>
                </label>
                <input
                  id="buyer-phone"
                  type="tel"
                  inputMode="tel"
                  required
                  disabled={isClosed}
                  maxLength={14}
                  value={buyerPhone}
                  onChange={(e) => setBuyerPhone(e.target.value)}
                  placeholder="0912345678"
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base tabular-nums text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20 disabled:bg-slate-100"
                />
              </div>
            </div>

            <div>
              <label htmlFor="delivery-info" className="mb-1.5 block text-sm font-semibold text-slate-800">
                取貨門市／收件地址 <span className="text-red-600">*</span>
              </label>
              <textarea
                id="delivery-info"
                rows={2}
                required
                disabled={isClosed}
                maxLength={200}
                value={deliveryInfo}
                onChange={(e) => setDeliveryInfo(e.target.value)}
                placeholder="例如：7-11 敦化門市 或 台北市信義區..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20 disabled:bg-slate-100"
              />
            </div>

            <div>
              <label htmlFor="buyer-note" className="mb-1.5 block text-sm font-semibold text-slate-800">
                給團購主的備註（選填）
              </label>
              <textarea
                id="buyer-note"
                rows={2}
                disabled={isClosed}
                maxLength={300}
                value={buyerNote}
                onChange={(e) => setBuyerNote(e.target.value)}
                placeholder="若無特殊需求可留空"
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20 disabled:bg-slate-100"
              />
            </div>

            <label className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs leading-5 text-slate-700">
              <input
                type="checkbox"
                disabled={isClosed}
                checked={acceptedPrivacy}
                onChange={(e) => setAcceptedPrivacy(e.target.checked)}
                className="mt-0.5 h-5 w-5 shrink-0 rounded border-slate-300 text-[#E85D2A] focus:ring-[#E85D2A]"
              />
              <span>
                我同意本訂單聯絡資料僅供「{data.merchantName}」辦理本團對帳與出貨使用，並已閱讀《隱私權政策》。
              </span>
            </label>
          </div>
        </section>
      </form>

      {/* Sticky 底部結帳送出列（LINE 瀏覽器安全底距） */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_12px_rgba(15,23,42,0.08)] backdrop-blur">
        <div className="mx-auto flex max-w-[600px] items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="text-xs text-slate-500">已選 {totals.totalQty} 件</p>
            <p className="text-lg font-extrabold text-[#E85D2A] tabular-nums">
              {formatTwd(totals.total)}
            </p>
          </div>
          <button
            type="submit"
            form="public-order-form"
            disabled={isClosed || submitting || totals.totalQty === 0}
            className="min-h-[48px] shrink-0 rounded-xl bg-[#E85D2A] px-6 py-3 text-base font-bold text-white shadow-xs transition hover:bg-[#C94A1C] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isClosed ? '已結單' : submitting ? '送出中...' : '送出訂單'}
          </button>
        </div>
      </div>
    </BuyerPublicLayout>
  );
}

export default function PublicCampaignPage() {
  return (
    <ToastProvider>
      <PublicCampaignContent />
    </ToastProvider>
  );
}
