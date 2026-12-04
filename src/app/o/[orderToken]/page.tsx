'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Receipt,
  ShieldAlert,
} from 'lucide-react';
import type { PublicOrderDetailResponse } from '@contracts/types/api';
import { BuyerPublicLayout } from '@/components/layout/buyer-public-layout';
import { CopyButton } from '@/components/ui/copy-button';
import {
  buildPublicOrderUrl,
  extractSafeHttpsUrls,
  formatDate,
  formatDateTime,
  formatTwd,
  getTodayIsoDate,
  isValidAccountLast5,
} from '@/components/ui/format';
import { StatusBadge } from '@/components/ui/status-badge';
import { ToastProvider, useToast } from '@/components/ui/toast';
import { apiClient, generateIdempotencyKey, isApiClientError } from '@/lib/api-client';

function PublicOrderContent() {
  const params = useParams<{ orderToken: string }>();
  const { showToast } = useToast();
  const orderToken = params.orderToken;

  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [order, setOrder] = useState<PublicOrderDetailResponse | null>(null);

  const [transferDate, setTransferDate] = useState(getTodayIsoDate());
  const [reportedAmountTwd, setReportedAmountTwd] = useState('');
  const [accountLast5, setAccountLast5] = useState('');
  const [editingReport, setEditingReport] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const fetchOrder = useCallback(async () => {
    if (!orderToken) return;
    setLoading(true);
    setLoadError(null);
    setNotFound(false);
    try {
      const res = await apiClient.publicApi.getOrder(orderToken);
      setOrder(res.data);
      if (res.data.paymentReport) {
        setTransferDate(res.data.paymentReport.transferDate);
        setReportedAmountTwd(String(res.data.paymentReport.reportedAmountTwd));
        setAccountLast5(res.data.paymentReport.accountLast5);
      } else {
        setTransferDate(getTodayIsoDate());
        setReportedAmountTwd(String(res.data.totalAmountTwd));
        setAccountLast5('');
      }
    } catch (err) {
      if (isApiClientError(err) && err.status === 404) {
        setNotFound(true);
      } else {
        setLoadError(isApiClientError(err) ? err.message : '無法查詢訂單狀態，請稍後再試。');
      }
    } finally {
      setLoading(false);
    }
  }, [orderToken]);

  useEffect(() => {
    void fetchOrder();
  }, [fetchOrder]);

  const handleSubmitReport = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!order || submitting) return;
    setFormError(null);

    const today = getTodayIsoDate();
    if (!transferDate || transferDate > today) {
      setFormError('請選擇有效的轉帳日期（不可為未來日期）');
      return;
    }

    const amountNum = Number.parseInt(reportedAmountTwd, 10);
    if (!Number.isInteger(amountNum) || amountNum <= 0) {
      setFormError('請輸入正確的轉帳金額（正整數新台幣）');
      return;
    }

    if (!isValidAccountLast5(accountLast5)) {
      setFormError('轉帳帳號末五碼必須為 5 位半形數字（切勿輸入完整銀行帳號）');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiClient.publicApi.submitPaymentReport(
        orderToken,
        {
          transferDate,
          reportedAmountTwd: amountNum,
          accountLast5,
        },
        generateIdempotencyKey(),
      );
      setOrder((prev) =>
        prev
          ? {
              ...prev,
              status: res.data.status,
              paymentReport: res.data.paymentReport,
            }
          : prev,
      );
      setEditingReport(false);
      showToast({
        variant: 'success',
        title: '匯款末五碼回報成功！',
        description: '團購主核對完成後，此頁將自動更新為「已確認收款」。',
      });
    } catch (err) {
      setFormError(isApiClientError(err) ? err.message : '送出匯款回報失敗，請稍後再試。');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-[100dvh] bg-[#F8F9FA]">
        <div className="mx-auto max-w-[600px] space-y-4 px-4 py-6" aria-busy="true">
          <div className="h-24 animate-pulse rounded-2xl bg-slate-200/80" />
          <div className="h-44 animate-pulse rounded-2xl bg-slate-200/80" />
          <div className="h-56 animate-pulse rounded-2xl bg-slate-200/80" />
        </div>
      </div>
    );
  }

  if (notFound) {
    return (
      <BuyerPublicLayout merchantName="Hibi 訂單查詢" showBranding>
        <div className="rounded-2xl border border-slate-200 bg-white px-6 py-12 text-center shadow-2xs">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-slate-100 text-slate-500">
            <Receipt className="h-7 w-7" aria-hidden="true" />
          </div>
          <h1 className="mt-4 text-lg font-bold text-slate-900">查無此訂單連結</h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            此查詢連結無效或已失效，請向團購主確認您的專屬訂單網址。
          </p>
          <Link
            href="/"
            className="mt-6 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#E85D2A] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#C94A1C]"
          >
            返回首頁
          </Link>
        </div>
      </BuyerPublicLayout>
    );
  }

  if (loadError || !order) {
    return (
      <BuyerPublicLayout merchantName="Hibi 訂單查詢" showBranding>
        <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-6 text-center">
          <p className="text-sm font-semibold text-red-900">{loadError ?? '查詢失敗'}</p>
          <button
            type="button"
            onClick={() => void fetchOrder()}
            className="mt-4 min-h-[44px] rounded-xl bg-red-700 px-5 py-2 text-sm font-semibold text-white hover:bg-red-800"
          >
            重新查詢
          </button>
        </div>
      </BuyerPublicLayout>
    );
  }

  const orderUrl = buildPublicOrderUrl(orderToken);
  const safeUrls = extractSafeHttpsUrls(order.paymentInstructions);
  const currentStep =
    order.status === 'PAID' ? 3 : order.status === 'REPORTED' || order.status === 'DISCREPANCY' ? 2 : 1;
  const canSubmitOrRevise =
    order.status === 'PENDING_PAYMENT' ||
    order.status === 'DISCREPANCY' ||
    (order.status === 'REPORTED' && (order.paymentReport?.revisionCount ?? 0) < 1 && editingReport);

  return (
    <BuyerPublicLayout merchantName={order.merchantName} showBranding={order.showBranding}>
      <div className="space-y-5">
        {/* 訂單三段式狀態橫幅 */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-medium text-slate-500">訂單編號</p>
              <p className="font-mono text-base font-bold text-slate-900">{order.orderNumber}</p>
            </div>
            <StatusBadge status={order.status} />
          </div>

          <ol className="mt-5 grid grid-cols-3 gap-2 text-center text-xs">
            {[
              { step: 1, label: '已下單待付款' },
              { step: 2, label: '已回報待核銷' },
              { step: 3, label: '賣家已確認收款' },
            ].map((item) => {
              const reached = currentStep >= item.step;
              return (
                <li key={item.step} className="space-y-1.5">
                  <div
                    className={`mx-auto flex h-8 w-8 items-center justify-center rounded-full font-bold tabular-nums ${
                      reached
                        ? 'bg-[#E85D2A] text-white'
                        : 'bg-slate-100 text-slate-400'
                    }`}
                  >
                    {item.step}
                  </div>
                  <p className={reached ? 'font-semibold text-slate-900' : 'text-slate-400'}>
                    {item.label}
                  </p>
                </li>
              );
            })}
          </ol>

          {order.status === 'DISCREPANCY' ? (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-sm text-amber-950"
            >
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
              <div>
                <p className="font-bold">團購主標記此筆匯款待核對</p>
                <p className="mt-0.5 text-xs leading-5">
                  {order.discrepancyNote ?? '請聯繫團購主確認匯款金額或帳號末五碼，亦可於下方重新提交修正。'}
                </p>
              </div>
            </div>
          ) : null}
        </section>

        {/* 訂單明細與遮罩買家資訊 */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
          <h1 className="text-base font-bold text-slate-900">{order.campaignTitle}</h1>
          <p className="mt-1 text-xs text-slate-500">下單時間：{formatDateTime(order.createdAt)}</p>

          <ul className="mt-4 divide-y divide-slate-100 border-y border-slate-100 py-2 text-sm">
            {order.items.map((item) => (
              <li key={item.id} className="flex items-start justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900">{item.itemNameSnapshot}</p>
                  <p className="text-xs text-slate-500">
                    {item.variant ? `規格：${item.variant}｜` : ''}
                    {formatTwd(item.unitPriceTwd)} × {item.quantity}
                  </p>
                </div>
                <span className="shrink-0 font-semibold tabular-nums text-slate-900">
                  {formatTwd(item.lineTotalTwd)}
                </span>
              </li>
            ))}
          </ul>

          <dl className="mt-3 space-y-1.5 text-sm">
            <div className="flex justify-between text-slate-600">
              <dt>商品小計</dt>
              <dd className="tabular-nums">{formatTwd(order.subtotalTwd)}</dd>
            </div>
            <div className="flex justify-between text-slate-600">
              <dt>運費</dt>
              <dd className="tabular-nums">{formatTwd(order.shippingFeeTwd)}</dd>
            </div>
            <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-extrabold text-slate-900">
              <dt>應付總額</dt>
              <dd className="text-[#E85D2A] tabular-nums">{formatTwd(order.totalAmountTwd)}</dd>
            </div>
          </dl>

          <div className="mt-4 rounded-xl bg-slate-50 p-3.5 text-xs leading-5 text-slate-600">
            <p>
              買家暱稱：<strong className="text-slate-900">{order.buyerNickname}</strong>
              {order.buyerNameMasked ? `（${order.buyerNameMasked}）` : ''}
            </p>
            {order.buyerPhoneMasked ? (
              <p className="mt-0.5 tabular-nums">聯絡手機（遮罩保護）：{order.buyerPhoneMasked}</p>
            ) : null}
            <p className="mt-1.5 text-slate-500">
              請收藏此網址或截圖保存，以便隨時查詢對帳狀態。
            </p>
            <div className="mt-2.5">
              <CopyButton text={orderUrl} label="複製專屬查詢網址" fullWidth />
            </div>
          </div>
        </section>

        {/* 賣家收款指引卡片（純文字轉義 + 僅允許 https:// 安全外連） */}
        {order.paymentInstructions ? (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
            <h2 className="text-base font-bold text-slate-900">賣家收款指引</h2>
            <p className="mt-2.5 whitespace-pre-wrap rounded-xl bg-slate-50 p-3.5 text-sm leading-6 text-slate-800">
              {order.paymentInstructions}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <CopyButton text={order.paymentInstructions} label="複製收款指引" />
              {safeUrls.map((url) => (
                <a
                  key={url}
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-[#E85D2A] hover:bg-slate-50"
                >
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  <span>開啟收款連結</span>
                </a>
              ))}
            </div>
          </section>
        ) : null}

        {/* 匯款末五碼回報卡片 */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
          <h2 className="text-base font-bold text-slate-900">匯款末五碼回報</h2>

          {order.status === 'PAID' && order.paymentReport ? (
            <div className="mt-3 space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950">
              <div className="flex items-center gap-2 font-bold text-emerald-800">
                <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                <span>團購主已確認收款完成（唯讀收據）</span>
              </div>
              <p>轉帳日期：{formatDate(order.paymentReport.transferDate)}</p>
              <p className="tabular-nums">
                回報金額：{formatTwd(order.paymentReport.reportedAmountTwd)}
              </p>
              <p className="font-mono font-bold">
                帳號末五碼：{order.paymentReport.accountLast5}
              </p>
            </div>
          ) : order.status === 'REPORTED' && order.paymentReport && !editingReport ? (
            <div className="mt-3 space-y-3">
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
                <p className="font-bold">已送出匯款回報，等待團購主核對中</p>
                <p className="mt-1.5">轉帳日期：{formatDate(order.paymentReport.transferDate)}</p>
                <p className="tabular-nums">
                  回報金額：{formatTwd(order.paymentReport.reportedAmountTwd)}
                </p>
                <p className="font-mono font-bold">
                  帳號末五碼：{order.paymentReport.accountLast5}
                </p>
              </div>
              {order.paymentReport.revisionCount < 1 ? (
                <button
                  type="button"
                  onClick={() => setEditingReport(true)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50"
                >
                  填錯了？核銷前可修正一次
                </button>
              ) : (
                <p className="text-xs text-slate-500">
                  已使用過修正次數，若仍有誤請直接聯繫團購主協助處理。
                </p>
              )}
            </div>
          ) : canSubmitOrRevise ? (
            <form onSubmit={handleSubmitReport} className="mt-3 space-y-4" noValidate>
              {/* 紅框安全防呆警語 */}
              <div
                role="note"
                className="flex items-start gap-2.5 rounded-xl border-2 border-red-300 bg-red-50 p-3.5 text-xs leading-5 text-red-900"
              >
                <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-700" aria-hidden="true" />
                <p>
                  <strong>安全提醒：</strong>
                  請僅填寫您的轉帳帳號「<strong>末五碼</strong>」，
                  <strong>切勿填寫完整銀行帳號或信用卡號</strong>。
                </p>
              </div>

              {formError ? (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800"
                >
                  {formError}
                </div>
              ) : null}

              <div>
                <label htmlFor="transfer-date" className="mb-1.5 block text-sm font-semibold text-slate-800">
                  轉帳日期 <span className="text-red-600">*</span>
                </label>
                <input
                  id="transfer-date"
                  type="date"
                  required
                  max={getTodayIsoDate()}
                  value={transferDate}
                  onChange={(e) => setTransferDate(e.target.value)}
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base tabular-nums text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
                />
              </div>

              <div>
                <label htmlFor="reported-amount" className="mb-1.5 block text-sm font-semibold text-slate-800">
                  實際轉帳金額（NT$） <span className="text-red-600">*</span>
                </label>
                <input
                  id="reported-amount"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  required
                  value={reportedAmountTwd}
                  onChange={(e) => setReportedAmountTwd(e.target.value)}
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base tabular-nums text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
                />
              </div>

              <div>
                <label htmlFor="account-last5" className="mb-1.5 block text-sm font-semibold text-slate-800">
                  轉帳帳號末五碼（嚴格 5 位數字） <span className="text-red-600">*</span>
                </label>
                <input
                  id="account-last5"
                  type="text"
                  inputMode="numeric"
                  pattern="\d{5}"
                  maxLength={5}
                  required
                  value={accountLast5}
                  onChange={(e) => {
                    const digitsOnly = e.target.value.replace(/\D/g, '').slice(0, 5);
                    setAccountLast5(digitsOnly);
                  }}
                  placeholder="例如：84921"
                  className="min-h-[48px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-lg font-bold tracking-[0.25em] text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
                />
                <p className="mt-1 text-xs text-slate-500">
                  已輸入 {accountLast5.length} / 5 位數字
                </p>
              </div>

              <div className="flex flex-col gap-2 sm:flex-row">
                {editingReport ? (
                  <button
                    type="button"
                    onClick={() => setEditingReport(false)}
                    className="min-h-[48px] rounded-xl border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    取消修改
                  </button>
                ) : null}
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[48px] flex-1 rounded-xl bg-[#E85D2A] px-5 py-3 text-base font-bold text-white shadow-xs transition hover:bg-[#C94A1C] disabled:opacity-60"
                >
                  {submitting ? '送出中...' : '送出匯款回報'}
                </button>
              </div>
            </form>
          ) : null}
        </section>
      </div>
    </BuyerPublicLayout>
  );
}

export default function PublicOrderPage() {
  return (
    <ToastProvider>
      <PublicOrderContent />
    </ToastProvider>
  );
}
