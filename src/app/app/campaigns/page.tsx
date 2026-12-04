'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ActiveCampaignOverviewItem, CampaignStatus, QuotaSummaryDto } from '@contracts/types/api';
import { StateContainer, type ViewState } from '@/components/ui/state-container';
import { StatusBadge } from '@/components/ui/status-badge';
import { CopyButton } from '@/components/ui/copy-button';
import { PaywallModal } from '@/components/ui/paywall-modal';
import { buildPublicCampaignUrl, formatDateTime } from '@/components/ui/format';
import { apiClient, isApiClientError } from '@/lib/api-client';

type Filter = 'ALL' | CampaignStatus;

const FILTERS: ReadonlyArray<{ key: Filter; label: string }> = [
  { key: 'ALL', label: '全部' },
  { key: 'OPEN', label: '進行中 (OPEN)' },
  { key: 'CLOSED', label: '已結單 (CLOSED)' },
  { key: 'DRAFT', label: '草稿 (DRAFT)' },
];

export default function CampaignsPage() {
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>('ALL');
  const [state, setState] = useState<ViewState>('loading');
  const [items, setItems] = useState<ActiveCampaignOverviewItem[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | undefined>();
  const [quota, setQuota] = useState<QuotaSummaryDto | null>(null);
  const [paywallOpen, setPaywallOpen] = useState(false);

  const load = useCallback(async () => {
    setState('loading');
    try {
      const res = await apiClient.campaigns.list(filter === 'ALL' ? {} : { status: filter });
      setItems(res.data.items);
      setState(res.data.items.length === 0 ? 'empty' : 'normal');
    } catch (err) {
      setErrorMessage(isApiClientError(err) ? err.message : undefined);
      setState('error');
    }
  }, [filter]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    apiClient.dashboard
      .getSummary()
      .then((res) => setQuota(res.data.quota))
      .catch(() => setQuota(null));
  }, []);

  const handleCreate = () => {
    if (quota && quota.activeCampaigns >= quota.campaignLimit) {
      setPaywallOpen(true);
      return;
    }
    router.push('/app/campaigns/new');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[22px] font-bold text-slate-900 lg:text-[28px]">開團管理</h1>
        <button
          type="button"
          onClick={handleCreate}
          className="inline-flex min-h-[44px] items-center rounded-lg bg-[#E85D2A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#C94A1C]"
        >
          + 建立開團
        </button>
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="狀態篩選">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            role="tab"
            aria-selected={filter === f.key}
            onClick={() => setFilter(f.key)}
            className={`min-h-[44px] rounded-full border px-4 py-2 text-sm font-semibold ${
              filter === f.key
                ? 'border-[#E85D2A] bg-[#FFF3EE] text-[#8F2D0B]'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      <StateContainer
        state={state}
        errorMessage={errorMessage}
        onRetry={() => void load()}
        emptyTitle={filter === 'ALL' ? '尚未建立任何開團活動' : '無符合條件的活動'}
        emptyDescription={filter === 'ALL' ? '3 分鐘即可建立你的第一個開團連結。' : '請調整篩選條件。'}
        emptyAction={
          filter === 'ALL' ? (
            <Link
              href="/app/campaigns/new"
              className="inline-flex min-h-[44px] items-center rounded-lg bg-[#E85D2A] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#C94A1C]"
            >
              3 分鐘建立第一個開團連結
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => setFilter('ALL')}
              className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700"
            >
              點此清除篩選
            </button>
          )
        }
      >
        <ul className="space-y-3">
          {items.map((c) => (
            <li key={c.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-base font-bold text-slate-900">{c.title}</p>
                  <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                    結單：{formatDateTime(c.closesAt)}｜訂單 {c.orderCount} 筆｜待核銷 {c.pendingReconcileCount} 筆
                  </p>
                </div>
                <StatusBadge status={c.status} />
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <CopyButton text={buildPublicCampaignUrl(c.slug)} label="複製下單連結" />
                <Link
                  href={`/app/campaigns/${encodeURIComponent(c.id)}/parse`}
                  className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50"
                >
                  AI 解析 +1
                </Link>
                <Link
                  href={`/app/campaigns/${encodeURIComponent(c.id)}/reconcile`}
                  className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50"
                >
                  進入對帳
                </Link>
                <Link
                  href={`/app/campaigns/${encodeURIComponent(c.id)}`}
                  className="inline-flex min-h-[44px] items-center rounded-lg bg-[#E85D2A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#C94A1C]"
                >
                  編輯
                </Link>
              </div>
            </li>
          ))}
        </ul>
      </StateContainer>

      <PaywallModal open={paywallOpen} reason="CAMPAIGN_LIMIT" onClose={() => setPaywallOpen(false)} />
    </div>
  );
}
