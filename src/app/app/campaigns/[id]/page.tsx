'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ExternalLink } from 'lucide-react';
import type { CampaignDetailResponse, MerchantOrderListItem, OrderStatus } from '@contracts/types/api';
import {
  CampaignForm,
  type CampaignFormValues,
  type CampaignSubmitPayload,
} from '@/components/campaign/campaign-form';
import { CopyButton } from '@/components/ui/copy-button';
import { StateContainer, type ViewState } from '@/components/ui/state-container';
import { StatusBadge } from '@/components/ui/status-badge';
import { buildPublicCampaignUrl, formatDateTime, formatTwd } from '@/components/ui/format';
import { useToast } from '@/components/ui/toast';
import { apiClient, isApiClientError } from '@/lib/api-client';

function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function toFormValues(detail: CampaignDetailResponse): CampaignFormValues {
  const c = detail.campaign;
  return {
    title: c.title,
    slug: c.slug,
    description: c.description ?? '',
    status: c.status,
    closesAtLocal: toLocalInput(c.closesAt),
    shippingFeeTwd: String(c.shippingFeeTwd),
    freeShippingThresholdTwd: c.freeShippingThresholdTwd === null ? '' : String(c.freeShippingThresholdTwd),
    paymentInstructionsOverride: c.paymentInstructionsOverride ?? '',
    items: detail.items.map((it) => ({
      id: it.id,
      name: it.name,
      priceTwd: String(it.priceTwd),
      variantsText: it.variants.join(', '),
      stockLimit: it.stockLimit === null ? '' : String(it.stockLimit),
    })),
  };
}

const STATUS_FILTERS: ReadonlyArray<{ key: OrderStatus | 'ALL'; label: string }> = [
  { key: 'ALL', label: '全部' },
  { key: 'PENDING_PAYMENT', label: '待付款' },
  { key: 'REPORTED', label: '已回報' },
  { key: 'DISCREPANCY', label: '異常' },
  { key: 'PAID', label: '已收款' },
];

export default function CampaignDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const { showToast } = useToast();

  const [state, setState] = useState<ViewState>('loading');
  const [detail, setDetail] = useState<CampaignDetailResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [slugTaken, setSlugTaken] = useState(false);
  const [formVersion, setFormVersion] = useState(0);

  const [orderFilter, setOrderFilter] = useState<OrderStatus | 'ALL'>('ALL');
  const [keyword, setKeyword] = useState('');
  const [orders, setOrders] = useState<MerchantOrderListItem[]>([]);
  const [ordersState, setOrdersState] = useState<ViewState>('loading');

  const loadDetail = useCallback(async () => {
    setState('loading');
    try {
      const res = await apiClient.campaigns.get(id);
      setDetail(res.data);
      setFormVersion((v) => v + 1);
      setState('normal');
    } catch (err) {
      setErrorMessage(isApiClientError(err) ? err.message : undefined);
      setState('error');
    }
  }, [id]);

  const loadOrders = useCallback(async () => {
    setOrdersState('loading');
    try {
      const res = await apiClient.campaigns.listOrders(id, {
        status: orderFilter === 'ALL' ? undefined : orderFilter,
        q: keyword.trim() || undefined,
      });
      setOrders(res.data.items);
      setOrdersState(res.data.items.length === 0 ? 'empty' : 'normal');
    } catch {
      setOrdersState('error');
    }
  }, [id, orderFilter, keyword]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const handleSave = async (payload: CampaignSubmitPayload) => {
    setSaving(true);
    setServerError(null);
    setSlugTaken(false);
    try {
      const res = await apiClient.campaigns.update(id, {
        title: payload.title,
        slug: payload.slug,
        description: payload.description,
        status: payload.status,
        closesAt: payload.closesAt,
        shippingFeeTwd: payload.shippingFeeTwd,
        freeShippingThresholdTwd: payload.freeShippingThresholdTwd,
        paymentInstructionsOverride: payload.paymentInstructionsOverride,
        items: payload.items,
      });
      setDetail(res.data);
      setFormVersion((v) => v + 1);
      showToast({ variant: 'success', title: '開團設定已儲存' });
    } catch (err) {
      if (isApiClientError(err) && err.code === 'SLUG_TAKEN') {
        setSlugTaken(true);
      } else {
        setServerError(isApiClientError(err) ? err.message : '儲存失敗，請稍後再試');
      }
    } finally {
      setSaving(false);
    }
  };

  const publicUrl = detail ? buildPublicCampaignUrl(detail.campaign.slug) : '';

  return (
    <div className="space-y-5">
      <StateContainer
        state={state}
        errorMessage={errorMessage}
        onRetry={() => void loadDetail()}
      >
        {detail ? (
          <div className="space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h1 className="truncate text-[22px] font-bold text-slate-900 lg:text-[28px]">
                  {detail.campaign.title}
                </h1>
                <p className="mt-1 text-xs text-slate-500">更新於 {formatDateTime(detail.campaign.updatedAt)}</p>
              </div>
              <StatusBadge status={detail.campaign.status} />
            </div>

            {/* 分享與捷徑 */}
            <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
              <p className="break-all rounded-lg bg-slate-50 p-3 font-mono text-sm text-slate-800">{publicUrl}</p>
              <div className="flex flex-wrap gap-2">
                <CopyButton text={publicUrl} label="一鍵複製連結" variant="primary" />
                <a
                  href={publicUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  前往公開頁預覽
                </a>
                <Link
                  href={`/app/campaigns/${encodeURIComponent(id)}/parse`}
                  className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50"
                >
                  AI 解析 LINE 喊單
                </Link>
                <Link
                  href={`/app/campaigns/${encodeURIComponent(id)}/reconcile`}
                  className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50"
                >
                  末五碼對帳
                </Link>
              </div>
              <p className="text-xs tabular-nums text-slate-600">
                共 {detail.stats.totalOrders} 筆｜已收款 {detail.stats.paidCount}｜待付款 {detail.stats.pendingCount}｜異常 {detail.stats.discrepancyCount}
              </p>
            </section>

            {/* 訂單列表 */}
            <section className="space-y-3">
              <h2 className="text-lg font-bold text-slate-900">訂單列表</h2>
              <div className="flex flex-wrap gap-2">
                {STATUS_FILTERS.map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setOrderFilter(f.key)}
                    aria-pressed={orderFilter === f.key}
                    className={`min-h-[44px] rounded-full border px-4 py-2 text-sm font-semibold ${
                      orderFilter === f.key
                        ? 'border-[#E85D2A] bg-[#FFF3EE] text-[#8F2D0B]'
                        : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <label htmlFor="order-search" className="sr-only">搜尋買家暱稱、訂單編號或末五碼</label>
              <input
                id="order-search"
                type="search"
                maxLength={60}
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="搜尋買家暱稱、訂單編號或末五碼"
                className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
              />
              <StateContainer
                state={ordersState}
                emptyTitle="沒有符合條件的訂單"
                emptyDescription="分享開團連結給買家後，訂單會顯示在這裡。"
                onRetry={() => void loadOrders()}
              >
                <ul className="space-y-2">
                  {orders.map((o) => (
                    <li key={o.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-mono text-sm font-bold text-slate-900">{o.orderNumber}</p>
                        <StatusBadge status={o.status} />
                      </div>
                      <p className="mt-1 text-sm text-slate-700">
                        {o.buyerNickname}
                        {o.buyerPhoneMasked ? `｜${o.buyerPhoneMasked}` : ''}
                      </p>
                      <p className="mt-0.5 text-xs tabular-nums text-slate-500">
                        {formatTwd(o.totalAmountTwd)}｜末五碼 {o.accountLast5 ?? '—'}｜{formatDateTime(o.createdAt)}
                      </p>
                      {o.discrepancyNote ? (
                        <p className="mt-1 text-xs text-amber-800">備註：{o.discrepancyNote}</p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </StateContainer>
            </section>

            <CampaignForm
              key={formVersion}
              initial={toFormValues(detail)}
              submitLabel="儲存變更"
              submitting={saving}
              serverError={serverError}
              slugTaken={slugTaken}
              onSubmit={handleSave}
            />
          </div>
        ) : null}
      </StateContainer>
    </div>
  );
}
