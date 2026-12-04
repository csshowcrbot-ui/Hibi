'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  ChevronDown,
  ChevronUp,
  History,
  MessageCircle,
  Scale,
  Sparkles,
} from 'lucide-react';
import type {
  AiChannel,
  AiCopywritingResponse,
  AiCsReplyResponse,
  AiFeatureType,
  AiHistoryItem,
  AiTone,
  FinopsKillSwitchMode,
  QuotaSummaryDto,
} from '@contracts/types/api';
import { AiErrorPanel } from '@/components/ui/ai-error-panel';
import { CopyButton } from '@/components/ui/copy-button';
import { FinopsBanner, PaywallModal } from '@/components/ui/paywall-modal';
import { QuotaBar } from '@/components/ui/quota-bar';
import { StateContainer, type ViewState } from '@/components/ui/state-container';
import { formatDateTime } from '@/components/ui/format';
import { useToast } from '@/components/ui/toast';
import { apiClient, isApiClientError, type ApiClientError } from '@/lib/api-client';

const MAX_INPUT_CHARS = 1500;

type StudioTab = 'COPYWRITING' | 'CS_REPLY';

const CHANNEL_OPTIONS: ReadonlyArray<{ value: AiChannel; label: string; hint: string }> = [
  { value: 'LINE', label: 'LINE 群組團購', hint: '條列亮點 +1 呼喚行動' },
  { value: 'IG_FB', label: 'IG / FB 社群貼文', hint: '吸睛開頭與互動話題' },
  { value: 'SHOPEE', label: '蝦皮賣場描述', hint: '規格清晰與信任背書' },
];

const TONE_OPTIONS: ReadonlyArray<{ value: AiTone; label: string }> = [
  { value: 'FRIENDLY', label: '親切團媽' },
  { value: 'PROFESSIONAL', label: '專業選物' },
  { value: 'CONCISE', label: '簡潔重點' },
];

const FEATURE_LABELS: Record<AiFeatureType, string> = {
  COPYWRITING: '行銷文案',
  CS_REPLY: '客服回覆',
  LINE_PARSE: 'LINE 喊單解析',
};

const CHANNEL_LABELS: Record<AiChannel, string> = {
  LINE: 'LINE 群組團購',
  IG_FB: 'IG / FB 社群貼文',
  SHOPEE: '蝦皮賣場描述',
};

function extractHistoryTexts(item: AiHistoryItem): Array<{ label: string; text: string }> {
  const json = item.outputJson;
  if (!json) return [];

  if (typeof json.replyText === 'string' && json.replyText.trim().length > 0) {
    return [{ label: '客服回覆建議', text: json.replyText }];
  }

  const outputsRaw = json.outputs;
  if (outputsRaw && typeof outputsRaw === 'object' && !Array.isArray(outputsRaw)) {
    const entries: Array<{ label: string; text: string }> = [];
    const record = outputsRaw as Record<string, unknown>;
    const channels: AiChannel[] = ['LINE', 'IG_FB', 'SHOPEE'];
    for (const ch of channels) {
      const val = record[ch];
      if (typeof val === 'string' && val.trim().length > 0) {
        entries.push({ label: CHANNEL_LABELS[ch], text: val });
      }
    }
    if (entries.length > 0) return entries;
  }

  const fallback: Array<{ label: string; text: string }> = [];
  for (const [key, val] of Object.entries(json)) {
    if (typeof val === 'string' && val.trim().length > 0) {
      fallback.push({ label: key, text: val });
    }
  }
  return fallback;
}

export default function AiStudioPage() {
  const { showToast } = useToast();

  // 配額與 FinOps 狀態
  const [quota, setQuota] = useState<QuotaSummaryDto | null>(null);
  const [finopsMode, setFinopsMode] = useState<FinopsKillSwitchMode>('NORMAL');

  // 雙頁籤狀態
  const [activeTab, setActiveTab] = useState<StudioTab>('COPYWRITING');

  // 行銷文案表單
  const [productName, setProductName] = useState('');
  const [priceAndSpecs, setPriceAndSpecs] = useState('');
  const [sellingPoints, setSellingPoints] = useState('');
  const [channels, setChannels] = useState<AiChannel[]>(['LINE', 'IG_FB']);
  const [copyTone, setCopyTone] = useState<AiTone>('FRIENDLY');
  const [copyLoading, setCopyLoading] = useState(false);
  const [copyError, setCopyError] = useState<ApiClientError | null>(null);
  const [copyValidationError, setCopyValidationError] = useState<string | null>(null);
  const [copyResult, setCopyResult] = useState<AiCopywritingResponse | null>(null);

  // 客服回覆表單
  const [buyerQuestion, setBuyerQuestion] = useState('');
  const [storeRules, setStoreRules] = useState('');
  const [csTone, setCsTone] = useState<AiTone>('FRIENDLY');
  const [csLoading, setCsLoading] = useState(false);
  const [csError, setCsError] = useState<ApiClientError | null>(null);
  const [csValidationError, setCsValidationError] = useState<string | null>(null);
  const [csResult, setCsResult] = useState<AiCsReplyResponse | null>(null);

  // Paywall 彈窗
  const [paywallOpen, setPaywallOpen] = useState(false);
  const [savedHoursEstimate, setSavedHoursEstimate] = useState<number | undefined>();

  // 歷史紀錄狀態
  const [historyState, setHistoryState] = useState<ViewState>('loading');
  const [historyError, setHistoryError] = useState<string | undefined>();
  const [historyItems, setHistoryItems] = useState<AiHistoryItem[]>([]);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);

  const loadQuotaSummary = useCallback(async () => {
    try {
      const res = await apiClient.dashboard.getSummary();
      setQuota(res.data.quota);
      setFinopsMode(res.data.finopsMode);
    } catch {
      // 配額區塊載入失敗時不阻擋主操作
    }
  }, []);

  const loadHistory = useCallback(async () => {
    setHistoryState('loading');
    setHistoryError(undefined);
    try {
      const res = await apiClient.ai.getHistory(30);
      setHistoryItems(res.data.items);
      setHistoryState(res.data.items.length === 0 ? 'empty' : 'normal');
    } catch (err) {
      setHistoryError(isApiClientError(err) ? err.message : '無法載入 AI 生成歷史紀錄。');
      setHistoryState('error');
    }
  }, []);

  useEffect(() => {
    void loadQuotaSummary();
    void loadHistory();
  }, [loadQuotaSummary, loadHistory]);

  const applyRemainingQuota = (remaining: { plan: number; addon: number }) => {
    setQuota((prev) =>
      prev
        ? {
            ...prev,
            aiUsed: Math.max(0, prev.aiLimit - remaining.plan),
            planAiRemaining: remaining.plan,
            addonCredits: remaining.addon,
          }
        : prev,
    );
  };

  const toggleChannel = (ch: AiChannel) => {
    setChannels((prev) =>
      prev.includes(ch) ? prev.filter((item) => item !== ch) : [...prev, ch],
    );
  };

  const copyTotalChars = productName.length + priceAndSpecs.length + sellingPoints.length;
  const copyOverLimit = copyTotalChars > MAX_INPUT_CHARS;

  const csTotalChars = buyerQuestion.length + storeRules.length;
  const csOverLimit = csTotalChars > MAX_INPUT_CHARS;

  const runCopywriting = async () => {
    setCopyError(null);
    setCopyValidationError(null);

    if (!productName.trim() || !priceAndSpecs.trim() || !sellingPoints.trim()) {
      setCopyValidationError('請完整填寫商品名稱、價格規格與商品賣點。');
      return;
    }
    if (channels.length === 0) {
      setCopyValidationError('請至少選擇一個發布通路。');
      return;
    }
    if (copyOverLimit) {
      setCopyValidationError(`輸入總字數不可超過 ${MAX_INPUT_CHARS.toLocaleString('zh-TW')} 字元。`);
      return;
    }

    setCopyLoading(true);
    try {
      const res = await apiClient.ai.generateCopywriting({
        productName: productName.trim(),
        priceAndSpecs: priceAndSpecs.trim(),
        sellingPoints: sellingPoints.trim(),
        channels,
        tone: copyTone,
      });
      setCopyResult(res.data);
      applyRemainingQuota(res.data.remainingQuota);
      showToast({ variant: 'success', title: '行銷文案已生成完成' });
      void loadHistory();
    } catch (err) {
      if (isApiClientError(err)) {
        if (err.code === 'QUOTA_EXCEEDED') {
          setSavedHoursEstimate(err.details?.savedHoursEstimate);
          setPaywallOpen(true);
        } else {
          setCopyError(err);
        }
      } else {
        setCopyValidationError('生成失敗，請稍後再試。');
      }
    } finally {
      setCopyLoading(false);
    }
  };

  const handleCopySubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void runCopywriting();
  };

  const runCsReply = async () => {
    setCsError(null);
    setCsValidationError(null);

    if (!buyerQuestion.trim()) {
      setCsValidationError('請貼上買家提問內容。');
      return;
    }
    if (csOverLimit) {
      setCsValidationError(`輸入總字數不可超過 ${MAX_INPUT_CHARS.toLocaleString('zh-TW')} 字元。`);
      return;
    }

    setCsLoading(true);
    try {
      const res = await apiClient.ai.generateCsReply({
        buyerQuestion: buyerQuestion.trim(),
        storeRules: storeRules.trim() || null,
        tone: csTone,
      });
      setCsResult(res.data);
      applyRemainingQuota(res.data.remainingQuota);
      showToast({ variant: 'success', title: '客服回覆建議已生成' });
      void loadHistory();
    } catch (err) {
      if (isApiClientError(err)) {
        if (err.code === 'QUOTA_EXCEEDED') {
          setSavedHoursEstimate(err.details?.savedHoursEstimate);
          setPaywallOpen(true);
        } else {
          setCsError(err);
        }
      } else {
        setCsValidationError('生成失敗，請稍後再試。');
      }
    } finally {
      setCsLoading(false);
    }
  };

  const handleCsSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void runCsReply();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[22px] font-bold leading-[30px] text-slate-900 lg:text-[28px] lg:leading-9">
          AI 文案與客服工作室
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          一鍵產出多通路團購開團文案與高情商客服回覆，省下繁瑣撰稿時間。
        </p>
      </div>

      {/* FinOps 熔斷橫幅 */}
      <FinopsBanner mode={finopsMode} />

      {/* AI 額度進度條 */}
      {quota ? (
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <QuotaBar
            label="本月 AI 生成額度"
            used={quota.aiUsed}
            limit={quota.aiLimit}
            extraLabel={
              quota.addonCredits > 0 ? `加值包 +${quota.addonCredits.toLocaleString('zh-TW')}` : undefined
            }
          />
        </section>
      ) : null}

      {/* 雙頁籤切換 */}
      <div
        role="tablist"
        aria-label="選擇 AI 工作室功能"
        className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-slate-100 p-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'COPYWRITING'}
          onClick={() => setActiveTab('COPYWRITING')}
          className={`inline-flex min-h-[48px] items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-bold transition ${
            activeTab === 'COPYWRITING'
              ? 'bg-white text-[#E85D2A] shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Sparkles className="h-4 w-4" aria-hidden="true" />
          <span>行銷文案</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'CS_REPLY'}
          onClick={() => setActiveTab('CS_REPLY')}
          className={`inline-flex min-h-[48px] items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-bold transition ${
            activeTab === 'CS_REPLY'
              ? 'bg-white text-[#E85D2A] shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <MessageCircle className="h-4 w-4" aria-hidden="true" />
          <span>客服回覆</span>
        </button>
      </div>

      {/* 頁籤一：行銷文案 */}
      {activeTab === 'COPYWRITING' ? (
        <div className="space-y-5">
          <form
            onSubmit={handleCopySubmit}
            className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-2xs"
          >
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label
                  htmlFor="ai-product-name"
                  className="mb-1.5 block text-sm font-semibold text-slate-800"
                >
                  商品名稱 <span className="text-red-600">*</span>
                </label>
                <input
                  id="ai-product-name"
                  type="text"
                  required
                  value={productName}
                  onChange={(e) => setProductName(e.target.value)}
                  placeholder="例如：青森蜜蘋果禮盒 5kg"
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
                />
              </div>

              <div>
                <label
                  htmlFor="ai-price-specs"
                  className="mb-1.5 block text-sm font-semibold text-slate-800"
                >
                  價格與規格 <span className="text-red-600">*</span>
                </label>
                <input
                  id="ai-price-specs"
                  type="text"
                  required
                  value={priceAndSpecs}
                  onChange={(e) => setPriceAndSpecs(e.target.value)}
                  placeholder="例如：團購價 NT$ 890／盒（14-16 顆），滿 2 盒免運"
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="ai-selling-points"
                className="mb-1.5 block text-sm font-semibold text-slate-800"
              >
                商品賣點與開團亮點 <span className="text-red-600">*</span>
              </label>
              <textarea
                id="ai-selling-points"
                rows={4}
                required
                value={sellingPoints}
                onChange={(e) => setSellingPoints(e.target.value)}
                placeholder="例如：日本產地直送、甜度高多汁、本週五晚上 10 點結單、預計下週三依匯款順序冷藏出貨。"
                className={`w-full rounded-lg border bg-white px-3.5 py-2.5 text-base text-slate-900 focus:outline-none focus:ring-2 ${
                  copyOverLimit
                    ? 'border-red-400 focus:border-red-500 focus:ring-red-500/20'
                    : 'border-slate-300 focus:border-[#E85D2A] focus:ring-[#E85D2A]/20'
                }`}
              />
              <div className="mt-1 flex items-center justify-between text-xs">
                <span className="text-slate-500">
                  合併商品名稱、價格規格與賣點總字數上限 {MAX_INPUT_CHARS.toLocaleString('zh-TW')} 字
                </span>
                <span
                  className={`font-semibold tabular-nums ${
                    copyOverLimit ? 'text-red-700' : 'text-slate-500'
                  }`}
                >
                  {copyTotalChars.toLocaleString('zh-TW')} /{' '}
                  {MAX_INPUT_CHARS.toLocaleString('zh-TW')} 字
                </span>
              </div>
            </div>

            {/* 通路複選 */}
            <div>
              <p className="mb-2 text-sm font-semibold text-slate-800">
                發布通路（可複選，至少 1 個）
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {CHANNEL_OPTIONS.map((opt) => {
                  const selected = channels.includes(opt.value);
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => toggleChannel(opt.value)}
                      className={`min-h-[56px] rounded-xl border p-3 text-left transition ${
                        selected
                          ? 'border-[#E85D2A] bg-[#FFF3EE] text-[#8F2D0B]'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span className="block text-sm font-bold">{opt.label}</span>
                      <span className="mt-0.5 block text-xs opacity-80">{opt.hint}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 語氣選擇 */}
            <div>
              <p className="mb-2 text-sm font-semibold text-slate-800">文案語氣</p>
              <div className="flex flex-wrap gap-2">
                {TONE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={copyTone === opt.value}
                    onClick={() => setCopyTone(opt.value)}
                    className={`min-h-[44px] rounded-full border px-4 py-2 text-sm font-semibold transition ${
                      copyTone === opt.value
                        ? 'border-[#E85D2A] bg-[#FFF3EE] text-[#8F2D0B]'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* 法規免責提醒 */}
            <div
              role="note"
              className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-3 text-xs leading-5 text-amber-950"
            >
              <Scale className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
              <p>
                <strong>廣告法規提醒：</strong>
                AI 生成之文案僅供參考。若商品屬食品、保健食品、化妝品或醫療器材，依衛福部食藥署相關法規，
                <strong>嚴禁宣稱醫療效能、誇大不實或涉及療效字眼</strong>
                ，發布前請務必人工複核並自行承擔法規責任。
              </p>
            </div>

            {copyValidationError ? (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
              >
                {copyValidationError}
              </div>
            ) : null}

            {copyError ? (
              <AiErrorPanel error={copyError} onRetry={() => void runCopywriting()} />
            ) : null}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={copyLoading || copyOverLimit || channels.length === 0}
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#E85D2A] px-6 py-2.5 text-sm font-bold text-white transition hover:bg-[#C94A1C] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                <span>{copyLoading ? 'AI 撰寫中...' : '生成多通路文案（消耗 1 次額度）'}</span>
              </button>
            </div>
          </form>

          {/* 行銷文案生成結果 */}
          {copyResult ? (
            <section className="space-y-3">
              <h2 className="text-base font-bold text-slate-900">本次生成結果</h2>
              <div className="grid grid-cols-1 gap-4">
                {(['LINE', 'IG_FB', 'SHOPEE'] as const).map((ch) => {
                  const text = copyResult.outputs[ch];
                  if (!text) return null;
                  return (
                    <article
                      key={ch}
                      className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs"
                    >
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center rounded-full bg-[#FFF3EE] px-3 py-1 text-xs font-bold text-[#8F2D0B]">
                          {CHANNEL_LABELS[ch]}
                        </span>
                        <CopyButton text={text} label="一鍵複製文案" variant="primary" />
                      </div>
                      <p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-4 text-sm leading-6 text-slate-800">
                        {text}
                      </p>
                    </article>
                  );
                })}
              </div>
            </section>
          ) : null}
        </div>
      ) : null}

      {/* 頁籤二：客服回覆 */}
      {activeTab === 'CS_REPLY' ? (
        <div className="space-y-5">
          <form
            onSubmit={handleCsSubmit}
            className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-2xs"
          >
            <div>
              <label
                htmlFor="ai-buyer-question"
                className="mb-1.5 block text-sm font-semibold text-slate-800"
              >
                買家提問內容 <span className="text-red-600">*</span>
              </label>
              <textarea
                id="ai-buyer-question"
                rows={4}
                required
                value={buyerQuestion}
                onChange={(e) => setBuyerQuestion(e.target.value)}
                placeholder="例如：請問我昨天已經匯款了但忘記填末五碼，而且這週五前能收到貨嗎？"
                className={`w-full rounded-lg border bg-white px-3.5 py-2.5 text-base text-slate-900 focus:outline-none focus:ring-2 ${
                  csOverLimit
                    ? 'border-red-400 focus:border-red-500 focus:ring-red-500/20'
                    : 'border-slate-300 focus:border-[#E85D2A] focus:ring-[#E85D2A]/20'
                }`}
              />
            </div>

            <div>
              <label
                htmlFor="ai-store-rules"
                className="mb-1.5 block text-sm font-semibold text-slate-800"
              >
                賣場規定／補充說明（選填）
              </label>
              <textarea
                id="ai-store-rules"
                rows={3}
                value={storeRules}
                onChange={(e) => setStoreRules(e.target.value)}
                placeholder="例如：預購商品結單後 5-7 個工作天出貨，生鮮食品拆封恕不退換。"
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
              />
              <div className="mt-1 flex items-center justify-between text-xs">
                <span className="text-slate-500">
                  合併買家提問與賣場規定總字數上限 {MAX_INPUT_CHARS.toLocaleString('zh-TW')} 字
                </span>
                <span
                  className={`font-semibold tabular-nums ${
                    csOverLimit ? 'text-red-700' : 'text-slate-500'
                  }`}
                >
                  {csTotalChars.toLocaleString('zh-TW')} / {MAX_INPUT_CHARS.toLocaleString('zh-TW')}{' '}
                  字
                </span>
              </div>
            </div>

            <div>
              <p className="mb-2 text-sm font-semibold text-slate-800">回覆語氣</p>
              <div className="flex flex-wrap gap-2">
                {TONE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={csTone === opt.value}
                    onClick={() => setCsTone(opt.value)}
                    className={`min-h-[44px] rounded-full border px-4 py-2 text-sm font-semibold transition ${
                      csTone === opt.value
                        ? 'border-[#E85D2A] bg-[#FFF3EE] text-[#8F2D0B]'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* 法規免責提醒 */}
            <div
              role="note"
              className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-3 text-xs leading-5 text-amber-950"
            >
              <Scale className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
              <p>
                <strong>客服回覆提醒：</strong>
                涉及退換貨、鑑賞期或消費爭議之回覆，請依《消費者保護法》及貴賣場實際規定審核後再發送給買家。
              </p>
            </div>

            {csValidationError ? (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
              >
                {csValidationError}
              </div>
            ) : null}

            {csError ? <AiErrorPanel error={csError} onRetry={() => void runCsReply()} /> : null}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={csLoading || csOverLimit}
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#E85D2A] px-6 py-2.5 text-sm font-bold text-white transition hover:bg-[#C94A1C] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <MessageCircle className="h-4 w-4" aria-hidden="true" />
                <span>{csLoading ? 'AI 思考回覆中...' : '生成客服回覆（消耗 1 次額度）'}</span>
              </button>
            </div>
          </form>

          {/* 客服回覆生成結果 */}
          {csResult ? (
            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-slate-900">建議客服回覆</h2>
                <CopyButton text={csResult.replyText} label="一鍵複製回覆" variant="primary" />
              </div>
              <p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-4 text-sm leading-6 text-slate-800">
                {csResult.replyText}
              </p>
            </section>
          ) : null}
        </div>
      ) : null}

      {/* 最近生成歷史紀錄 */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <History className="h-5 w-5 text-slate-600" aria-hidden="true" />
          <h2 className="text-lg font-bold text-slate-900">最近生成歷史紀錄</h2>
        </div>

        <StateContainer
          state={historyState}
          emptyTitle="尚未有 AI 生成紀錄"
          emptyDescription="使用上方工具產生第一篇團購文案或客服回覆後，歷史紀錄將保留在此方便重複取用。"
          errorTitle="無法載入歷史紀錄"
          errorMessage={historyError}
          onRetry={() => void loadHistory()}
        >
          <ul className="space-y-2.5">
            {historyItems.map((item) => {
              const isExpanded = expandedHistoryId === item.id;
              const extracted = extractHistoryTexts(item);
              return (
                <li
                  key={item.id}
                  className="rounded-xl border border-slate-200 bg-white shadow-2xs"
                >
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() => setExpandedHistoryId(isExpanded ? null : item.id)}
                    className="flex min-h-[56px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-slate-50"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                          {FEATURE_LABELS[item.featureType]}
                        </span>
                        <span className="text-xs tabular-nums text-slate-500">
                          {formatDateTime(item.createdAt)}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-sm font-medium text-slate-900">
                        {item.inputSummary}
                      </p>
                    </div>
                    {isExpanded ? (
                      <ChevronUp className="h-5 w-5 shrink-0 text-slate-400" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-5 w-5 shrink-0 text-slate-400" aria-hidden="true" />
                    )}
                  </button>

                  {isExpanded ? (
                    <div className="space-y-3 border-t border-slate-100 px-4 py-4">
                      {extracted.length === 0 ? (
                        <p className="text-xs text-slate-500">此筆紀錄無可顯示的純文字輸出內容。</p>
                      ) : (
                        extracted.map((entry) => (
                          <div key={entry.label} className="space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-bold text-slate-700">
                                {entry.label}
                              </span>
                              <CopyButton text={entry.text} label="複製內容" variant="secondary" />
                            </div>
                            <p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm leading-6 text-slate-800">
                              {entry.text}
                            </p>
                          </div>
                        ))
                      )}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </StateContainer>
      </section>

      {/* AI 配額用罄付費牆彈窗 */}
      <PaywallModal
        open={paywallOpen}
        reason="AI_QUOTA"
        savedHoursEstimate={savedHoursEstimate}
        onClose={() => setPaywallOpen(false)}
      />
    </div>
  );
}
