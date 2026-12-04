'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { CampaignForm, emptyCampaignForm, type CampaignSubmitPayload } from '@/components/campaign/campaign-form';
import { PaywallModal } from '@/components/ui/paywall-modal';
import { useToast } from '@/components/ui/toast';
import { apiClient, generateIdempotencyKey, isApiClientError } from '@/lib/api-client';

function NewCampaignContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { showToast } = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [slugTaken, setSlugTaken] = useState(false);
  const [paywallOpen, setPaywallOpen] = useState(false);
  // 同一表單生命週期共用冪等鍵，避免重試造成重複建團
  const [idempotencyKey] = useState(() => generateIdempotencyKey());

  // 自 AI 工作室「一鍵帶入」預填品名與規格
  const [initial] = useState(() => {
    const base = emptyCampaignForm();
    const prefillName = searchParams.get('prefillName');
    const prefillSpecs = searchParams.get('prefillSpecs');
    if (prefillName) {
      base.title = prefillName.slice(0, 80);
      const first = base.items[0];
      if (first) first.name = prefillName.slice(0, 60);
    }
    if (prefillSpecs) base.description = prefillSpecs.slice(0, 2000);
    return base;
  });

  useEffect(() => {
    setServerError(null);
  }, []);

  const handleSubmit = async (payload: CampaignSubmitPayload) => {
    setSubmitting(true);
    setServerError(null);
    setSlugTaken(false);
    try {
      const status = payload.status === 'CLOSED' ? 'OPEN' : payload.status;
      const res = await apiClient.campaigns.create(
        {
          title: payload.title,
          slug: payload.slug,
          description: payload.description,
          status,
          closesAt: payload.closesAt,
          shippingFeeTwd: payload.shippingFeeTwd,
          freeShippingThresholdTwd: payload.freeShippingThresholdTwd,
          paymentInstructionsOverride: payload.paymentInstructionsOverride,
          items: payload.items.map((it) => ({
            name: it.name,
            priceTwd: it.priceTwd,
            variants: it.variants,
            stockLimit: it.stockLimit,
          })),
        },
        idempotencyKey,
      );
      showToast({ variant: 'success', title: '開團活動建立成功！' });
      router.replace(`/app/campaigns/${encodeURIComponent(res.data.campaign.id)}`);
    } catch (err) {
      if (isApiClientError(err)) {
        if (err.code === 'CAMPAIGN_LIMIT_EXCEEDED' || err.code === 'QUOTA_EXCEEDED') {
          setPaywallOpen(true);
        } else if (err.code === 'SLUG_TAKEN') {
          setSlugTaken(true);
        } else {
          setServerError(err.message);
        }
      } else {
        setServerError('儲存失敗，請稍後再試');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <h1 className="text-[22px] font-bold text-slate-900 lg:text-[28px]">建立開團活動</h1>
      <CampaignForm
        initial={initial}
        submitLabel="建立開團"
        submitting={submitting}
        serverError={serverError}
        slugTaken={slugTaken}
        onSubmit={handleSubmit}
      />
      <PaywallModal open={paywallOpen} reason="CAMPAIGN_LIMIT" onClose={() => setPaywallOpen(false)} />
    </div>
  );
}

export default function NewCampaignPage() {
  return (
    <Suspense fallback={<div className="h-64 animate-pulse rounded-xl bg-slate-200/80" />}>
      <NewCampaignContent />
    </Suspense>
  );
}
