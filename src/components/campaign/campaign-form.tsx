'use client';

import { useState, type FormEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type {
  CampaignStatus,
  CreateCampaignItemInput,
  UpdateCampaignItemInput,
} from '@contracts/types/api';
import { buildPublicCampaignUrl } from '@/components/ui/format';

export interface CampaignFormValues {
  title: string;
  slug: string;
  description: string;
  status: CampaignStatus;
  closesAtLocal: string; // datetime-local 格式
  shippingFeeTwd: string;
  freeShippingThresholdTwd: string;
  paymentInstructionsOverride: string;
  items: Array<{
    id?: string;
    name: string;
    priceTwd: string;
    variantsText: string; // 以逗號或換行分隔
    stockLimit: string;
  }>;
}

export function emptyCampaignForm(): CampaignFormValues {
  return {
    title: '',
    slug: '',
    description: '',
    status: 'OPEN',
    closesAtLocal: '',
    shippingFeeTwd: '60',
    freeShippingThresholdTwd: '',
    paymentInstructionsOverride: '',
    items: [{ name: '', priceTwd: '', variantsText: '', stockLimit: '' }],
  };
}

export interface CampaignSubmitPayload {
  title: string;
  slug?: string;
  description: string | null;
  status: CampaignStatus;
  closesAt: string | null;
  shippingFeeTwd: number;
  freeShippingThresholdTwd: number | null;
  paymentInstructionsOverride: string | null;
  items: UpdateCampaignItemInput[];
}

interface CampaignFormProps {
  readonly initial: CampaignFormValues;
  readonly submitLabel: string;
  readonly submitting: boolean;
  readonly serverError?: string | null;
  readonly slugTaken?: boolean;
  readonly onSubmit: (payload: CampaignSubmitPayload) => void | Promise<void>;
}

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{2,30}[a-z0-9]$/;

function parseVariants(text: string): string[] {
  return text
    .split(/[,，\n]/)
    .map((v) => v.trim())
    .filter((v) => v.length > 0)
    .slice(0, 20);
}

export function CampaignForm({
  initial,
  submitLabel,
  submitting,
  serverError,
  slugTaken = false,
  onSubmit,
}: CampaignFormProps) {
  const [values, setValues] = useState<CampaignFormValues>(initial);
  const [errors, setErrors] = useState<string[]>([]);

  const update = <K extends keyof CampaignFormValues>(key: K, value: CampaignFormValues[K]) =>
    setValues((prev) => ({ ...prev, [key]: value }));

  const updateItem = (
    index: number,
    key: 'name' | 'priceTwd' | 'variantsText' | 'stockLimit',
    value: string,
  ) =>
    setValues((prev) => ({
      ...prev,
      items: prev.items.map((it, i) => (i === index ? { ...it, [key]: value } : it)),
    }));

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    const errs: string[] = [];

    const title = values.title.trim();
    if (title.length < 2 || title.length > 80) errs.push('活動標題需為 2–80 字');

    const slug = values.slug.trim();
    if (slug && !SLUG_PATTERN.test(slug)) {
      errs.push('連結代碼僅限小寫英數與連字號，長度 4–32 字，且不可以連字號開頭或結尾');
    }

    const shipping = Number.parseInt(values.shippingFeeTwd || '0', 10);
    if (!Number.isInteger(shipping) || shipping < 0) errs.push('運費需為 0 以上整數');

    const threshold =
      values.freeShippingThresholdTwd.trim() === ''
        ? null
        : Number.parseInt(values.freeShippingThresholdTwd, 10);
    if (threshold !== null && (!Number.isInteger(threshold) || threshold < 0)) {
      errs.push('免運門檻需為 0 以上整數');
    }

    if (values.items.length === 0) errs.push('至少需要 1 個商品品項');

    const items: UpdateCampaignItemInput[] = [];
    values.items.forEach((it, idx) => {
      const name = it.name.trim();
      const price = Number.parseInt(it.priceTwd, 10);
      const stock = it.stockLimit.trim() === '' ? null : Number.parseInt(it.stockLimit, 10);
      if (name.length < 1 || name.length > 60) errs.push(`品項 ${idx + 1}：名稱需為 1–60 字`);
      if (!Number.isInteger(price) || price < 1 || price > 999999) {
        errs.push(`品項 ${idx + 1}：單價需為 1–999,999 的正整數`);
      }
      if (stock !== null && (!Number.isInteger(stock) || stock < 1)) {
        errs.push(`品項 ${idx + 1}：限量庫存需為正整數（留空代表不限量）`);
      }
      const base: CreateCampaignItemInput = {
        name,
        priceTwd: price,
        variants: parseVariants(it.variantsText),
        stockLimit: stock,
      };
      items.push(it.id ? { ...base, id: it.id } : base);
    });

    if (values.description.length > 2000) errs.push('活動說明不得超過 2,000 字');
    if (values.paymentInstructionsOverride.length > 1000) errs.push('收款指引不得超過 1,000 字');

    setErrors(errs);
    if (errs.length > 0) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    const closesAt = values.closesAtLocal ? new Date(values.closesAtLocal).toISOString() : null;
    void onSubmit({
      title,
      slug: slug || undefined,
      description: values.description.trim() || null,
      status: values.status,
      closesAt,
      shippingFeeTwd: shipping,
      freeShippingThresholdTwd: threshold,
      paymentInstructionsOverride: values.paymentInstructionsOverride.trim() || null,
      items,
    });
  };

  const inputClass =
    'min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20';
  const labelClass = 'mb-1.5 block text-sm font-semibold text-slate-800';

  return (
    <form onSubmit={handleSubmit} className="space-y-5" noValidate>
      {errors.length > 0 || serverError || slugTaken ? (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <p className="font-bold">請修正以下問題：</p>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
            {slugTaken ? <li>此連結代碼已被使用</li> : null}
            {serverError ? <li>{serverError}</li> : null}
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
        <h2 className="text-lg font-bold text-slate-900">基本設定</h2>
        <div>
          <label htmlFor="cf-title" className={labelClass}>活動標題 *</label>
          <input id="cf-title" type="text" maxLength={80} value={values.title}
            onChange={(e) => update('title', e.target.value)} className={inputClass}
            placeholder="例如：日本空運零食團" />
        </div>
        <div>
          <label htmlFor="cf-slug" className={labelClass}>自訂連結代碼（選填，留空自動產生）</label>
          <input id="cf-slug" type="text" maxLength={32} value={values.slug}
            onChange={(e) => update('slug', e.target.value.toLowerCase())} className={`${inputClass} font-mono`}
            placeholder="my-snack-group" />
          <p className="mt-1 break-all text-xs text-slate-500">
            預覽：{buildPublicCampaignUrl(values.slug || 'xxxxxxxx')}
          </p>
        </div>
        <div>
          <label htmlFor="cf-desc" className={labelClass}>活動說明（選填）</label>
          <textarea id="cf-desc" rows={3} maxLength={2000} value={values.description}
            onChange={(e) => update('description', e.target.value)} className={inputClass} />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="cf-closes" className={labelClass}>結單時間（選填）</label>
            <input id="cf-closes" type="datetime-local" value={values.closesAtLocal}
              onChange={(e) => update('closesAtLocal', e.target.value)} className={`${inputClass} tabular-nums`} />
          </div>
          <div>
            <label htmlFor="cf-status" className={labelClass}>狀態</label>
            <select id="cf-status" value={values.status}
              onChange={(e) => update('status', e.target.value as CampaignStatus)} className={inputClass}>
              <option value="OPEN">進行中 (OPEN)</option>
              <option value="DRAFT">草稿 (DRAFT)</option>
              <option value="CLOSED">已結單 (CLOSED)</option>
            </select>
          </div>
          <div>
            <label htmlFor="cf-ship" className={labelClass}>運費（NT$）</label>
            <input id="cf-ship" type="number" min={0} inputMode="numeric" value={values.shippingFeeTwd}
              onChange={(e) => update('shippingFeeTwd', e.target.value)} className={`${inputClass} tabular-nums`} />
          </div>
          <div>
            <label htmlFor="cf-free" className={labelClass}>免運門檻（選填）</label>
            <input id="cf-free" type="number" min={0} inputMode="numeric" value={values.freeShippingThresholdTwd}
              onChange={(e) => update('freeShippingThresholdTwd', e.target.value)} className={`${inputClass} tabular-nums`} />
          </div>
        </div>
        <div>
          <label htmlFor="cf-pay" className={labelClass}>本團專屬收款指引（選填，覆蓋預設）</label>
          <textarea id="cf-pay" rows={3} maxLength={1000} value={values.paymentInstructionsOverride}
            onChange={(e) => update('paymentInstructionsOverride', e.target.value)} className={inputClass} />
        </div>
      </section>

      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-900">商品品項</h2>
          <button
            type="button"
            onClick={() =>
              setValues((prev) => ({
                ...prev,
                items: [...prev.items, { name: '', priceTwd: '', variantsText: '', stockLimit: '' }],
              }))
            }
            disabled={values.items.length >= 50}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            新增品項
          </button>
        </div>

        {values.items.map((it, idx) => (
          <div key={it.id ?? `new-${idx}`} className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-bold text-slate-800">品項 {idx + 1}</p>
              <button
                type="button"
                disabled={values.items.length <= 1}
                onClick={() =>
                  setValues((prev) => ({ ...prev, items: prev.items.filter((_, i) => i !== idx) }))
                }
                aria-label={`刪除品項 ${idx + 1}`}
                className="flex h-11 w-11 items-center justify-center rounded-lg text-red-700 hover:bg-red-50 disabled:opacity-40"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor={`it-name-${idx}`} className={labelClass}>品項名稱 *</label>
                <input id={`it-name-${idx}`} type="text" maxLength={60} value={it.name}
                  onChange={(e) => updateItem(idx, 'name', e.target.value)} className={inputClass} />
              </div>
              <div>
                <label htmlFor={`it-price-${idx}`} className={labelClass}>單價（NT$） *</label>
                <input id={`it-price-${idx}`} type="number" min={1} max={999999} inputMode="numeric" value={it.priceTwd}
                  onChange={(e) => updateItem(idx, 'priceTwd', e.target.value)} className={`${inputClass} tabular-nums`} />
              </div>
              <div>
                <label htmlFor={`it-var-${idx}`} className={labelClass}>規格選項（以逗號分隔，最多 20 個）</label>
                <input id={`it-var-${idx}`} type="text" value={it.variantsText}
                  onChange={(e) => updateItem(idx, 'variantsText', e.target.value)} className={inputClass}
                  placeholder="白色 M, 黑色 L" />
              </div>
              <div>
                <label htmlFor={`it-stock-${idx}`} className={labelClass}>限量庫存（留空不限量）</label>
                <input id={`it-stock-${idx}`} type="number" min={1} inputMode="numeric" value={it.stockLimit}
                  onChange={(e) => updateItem(idx, 'stockLimit', e.target.value)} className={`${inputClass} tabular-nums`} />
              </div>
            </div>
          </div>
        ))}
      </section>

      <div className="sticky bottom-[72px] z-20 -mx-1 rounded-xl border border-slate-200 bg-white/95 p-3 shadow-[0_-4px_12px_rgba(15,23,42,0.08)] backdrop-blur lg:static lg:bottom-auto lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none">
        <button
          type="submit"
          disabled={submitting}
          className="min-h-[48px] w-full rounded-xl bg-[#E85D2A] px-6 py-3 text-base font-bold text-white hover:bg-[#C94A1C] disabled:opacity-60 lg:w-auto"
        >
          {submitting ? '儲存中...' : submitLabel}
        </button>
      </div>
    </form>
  );
}
