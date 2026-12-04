'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  MessageSquareText,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import type {
  AiConfidence,
  BatchCreateOrdersResponse,
  BatchOrderEntryInput,
  CampaignDetailResponse,
  CampaignItemDto,
  FinopsKillSwitchMode,
  ParsedLineOrderEntry,
} from '@contracts/types/api';
import { AiErrorPanel } from '@/components/ui/ai-error-panel';
import { ConfirmModal } from '@/components/ui/confirm-modal';
import { FinopsBanner, PaywallModal } from '@/components/ui/paywall-modal';
import { StateContainer, type ViewState } from '@/components/ui/state-container';
import { StatusBadge } from '@/components/ui/status-badge';
import { formatTwd } from '@/components/ui/format';
import { useToast } from '@/components/ui/toast';
import { apiClient, isApiClientError, type ApiClientError } from '@/lib/api-client';

const MAX_CHAT_CHARS = 4000;

interface EditableParsedRow {
  rowId: string;
  checked: boolean;
  rawLine: string;
  buyerNickname: string;
  campaignItemId: string;
  variant: string;
  quantity: number;
  confidence: AiConfidence;
  reason: string;
}

function ParseSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="載入喊單解析工作台中">
      <div className="h-16 animate-pulse rounded-xl bg-slate-200/80" />
      <div className="h-56 animate-pulse rounded-xl bg-slate-200/80" />
    </div>
  );
}

function buildEditableRows(
  entries: ParsedLineOrderEntry[],
  campaignItems: CampaignItemDto[],
): EditableParsedRow[] {
  const validItemIds = new Set(campaignItems.map((it) => it.id));
  return entries.map((entry, idx) => {
    const matchedId =
      entry.matchedItemId && validItemIds.has(entry.matchedItemId) ? entry.matchedItemId : '';
    const isLow = entry.confidence === 'LOW' || matchedId === '';
    const safeQty = Number.isInteger(entry.quantity) && entry.quantity >= 1 ? Math.min(99, entry.quantity) : 1;
    return {
      rowId: `row-${idx}-${Date.now()}`,
      // 低信心度或未對應到商品預設不自動勾選，強制人工檢查後再勾選
      checked: !isLow && entry.buyerNickname.trim().length > 0,
      rawLine: entry.rawLine,
      buyerNickname: entry.buyerNickname,
      campaignItemId: matchedId,
      variant: entry.variant ?? '',
      quantity: safeQty,
      confidence: entry.confidence,
      reason: entry.reason,
    };
  });
}

export default function CampaignLineParsePage() {
  const params = useParams<{ id: string }>();
  const campaignId = params.id;
  const { showToast } = useToast();

  // 開團資訊與商品載入
  const [pageState, setPageState] = useState<ViewState>('loading');
  const [pageError, setPageError] = useState<string | undefined>();
  const [detail, setDetail] = useState<CampaignDetailResponse | null>(null);
  const [finopsMode, setFinopsMode] = useState<FinopsKillSwitchMode>('NORMAL');

  // 兩步驟工作流：1 = 貼上對話，2 = 預覽修正與批次入單
  const [step, setStep] = useState<1 | 2>(1);

  // 步驟 1：貼上對話狀態
  const [rawChatText, setRawChatText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [parseValidationError, setParseValidationError] = useState<string | null>(null);
  const [parseApiError, setParseApiError] = useState<ApiClientError | null>(null);

  // Paywall 彈窗
  const [paywallOpen, setPaywallOpen] = useState(false);
  const [savedHoursEstimate, setSavedHoursEstimate] = useState<number | undefined>();

  // 步驟 2：預覽修正狀態
  const [generationId, setGenerationId] = useState<string | null>(null);
  const [rows, setRows] = useState<EditableParsedRow[]>([]);
  const [unparsedLines, setUnparsedLines] = useState<string[]>([]);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [submittingBatch, setSubmittingBatch] = useState(false);
  const [batchResult, setBatchResult] = useState<BatchCreateOrdersResponse | null>(null);

  const loadCampaign = useCallback(async () => {
    setPageState('loading');
    setPageError(undefined);
    try {
      const res = await apiClient.campaigns.get(campaignId);
      setDetail(res.data);
      setPageState(res.data.items.length === 0 ? 'empty' : 'normal');
    } catch (err) {
      setPageError(isApiClientError(err) ? err.message : '無法載入開團商品資料，請稍後重試。');
      setPageState('error');
    }
  }, [campaignId]);

  useEffect(() => {
    void loadCampaign();
    void apiClient.dashboard
      .getSummary()
      .then((res) => setFinopsMode(res.data.finopsMode))
      .catch(() => undefined);
  }, [loadCampaign]);

  const itemMap = useMemo(() => {
    const map = new Map<string, CampaignItemDto>();
    for (const item of detail?.items ?? []) {
      map.set(item.id, item);
    }
    return map;
  }, [detail]);

  const isOverLimit = rawChatText.length > MAX_CHAT_CHARS;

  const runParse = async () => {
    if (!detail) return;
    setParseValidationError(null);
    setParseApiError(null);

    const trimmed = rawChatText.trim();
    if (!trimmed) {
      setParseValidationError('請先貼上 LINE 群組喊單對話內容。');
      return;
    }
    if (isOverLimit) {
      setParseValidationError(`對話內容不可超過 ${MAX_CHAT_CHARS.toLocaleString('zh-TW')} 字元。`);
      return;
    }

    setParsing(true);
    try {
      const res = await apiClient.ai.parseLineChat(campaignId, {
        rawChatText: trimmed,
      });
      const editable = buildEditableRows(res.data.parsedEntries, detail.items);
      setGenerationId(res.data.generationId);
      setRows(editable);
      setUnparsedLines(res.data.unparsedLines);
      setBatchResult(null);
      setBatchError(null);
      setStep(2);
      showToast({
        variant: 'success',
        title: `AI 已解析出 ${editable.length} 筆喊單`,
        description: '請於下方預覽修正並勾選確認後，再執行批次入單。',
      });
    } catch (err) {
      if (isApiClientError(err)) {
        if (err.code === 'QUOTA_EXCEEDED') {
          setSavedHoursEstimate(err.details?.savedHoursEstimate);
          setPaywallOpen(true);
        } else {
          setParseApiError(err);
        }
      } else {
        setParseValidationError('AI 解析失敗，請稍後再試。');
      }
    } finally {
      setParsing(false);
    }
  };

  const updateRow = (rowId: string, patch: Partial<EditableParsedRow>) => {
    setRows((prev) => prev.map((r) => (r.rowId === rowId ? { ...r, ...patch } : r)));
  };

  const checkedRows = useMemo(() => rows.filter((r) => r.checked), [rows]);

  const lowConfidenceCount = useMemo(
    () => rows.filter((r) => r.confidence === 'LOW' || !r.campaignItemId).length,
    [rows],
  );

  const invalidCheckedRows = useMemo(
    () =>
      checkedRows.filter(
        (r) =>
          !r.buyerNickname.trim() ||
          !r.campaignItemId ||
          !Number.isInteger(r.quantity) ||
          r.quantity < 1 ||
          r.quantity > 99,
      ),
    [checkedRows],
  );

  const estimatedCheckedSubtotalTwd = useMemo(() => {
    return checkedRows.reduce((sum, r) => {
      const item = itemMap.get(r.campaignItemId);
      if (!item) return sum;
      return sum + item.priceTwd * r.quantity;
    }, 0);
  }, [checkedRows, itemMap]);

  const handleSelectAllValid = () => {
    setRows((prev) =>
      prev.map((r) => ({
        ...r,
        checked: Boolean(r.buyerNickname.trim() && r.campaignItemId && r.quantity >= 1),
      })),
    );
  };

  const handleOpenConfirmModal = () => {
    setBatchError(null);
    if (checkedRows.length === 0) {
      setBatchError('請至少勾選一筆要入單的喊單紀錄。');
      return;
    }
    if (invalidCheckedRows.length > 0) {
      setBatchError('已勾選的項目中仍有缺少買家暱稱、未選擇商品或數量不合法的欄位，請修正後再送出。');
      return;
    }
    setConfirmModalOpen(true);
  };

  const handleConfirmBatchCreate = async () => {
    if (checkedRows.length === 0 || invalidCheckedRows.length > 0) return;

    const entries: BatchOrderEntryInput[] = checkedRows.map((r) => ({
      buyerNickname: r.buyerNickname.trim(),
      campaignItemId: r.campaignItemId,
      variant: r.variant.trim() || null,
      quantity: r.quantity,
    }));

    setSubmittingBatch(true);
    setBatchError(null);
    try {
      const res = await apiClient.ai.batchCreateOrders(campaignId, {
        generationId,
        entries,
      });
      setBatchResult(res.data);
      setConfirmModalOpen(false);
      showToast({
        variant: 'success',
        title: `已成功批次建立 ${res.data.createdCount} 筆訂單`,
      });
    } catch (err) {
      setConfirmModalOpen(false);
      setBatchError(isApiClientError(err) ? err.message : '批次入單失敗，請檢查庫存或稍後重試。');
    } finally {
      setSubmittingBatch(false);
    }
  };

  const handleResetToStep1 = () => {
    setStep(1);
    setBatchResult(null);
    setBatchError(null);
  };

  return (
    <div className="space-y-5">
      {/* 頂部導覽與標題 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            href={`/app/campaigns/${encodeURIComponent(campaignId)}`}
            className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-[#E85D2A]"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>返回開團管理</span>
          </Link>
          <h1 className="text-[22px] font-bold leading-[30px] text-slate-900 lg:text-[28px] lg:leading-9">
            LINE +1 喊單 AI 解析工作台
          </h1>
          {detail ? (
            <p className="mt-0.5 text-sm text-slate-600">活動：{detail.campaign.title}</p>
          ) : null}
        </div>
        {detail ? <StatusBadge status={detail.campaign.status} /> : null}
      </div>

      {/* FinOps 熔斷橫幅 */}
      <FinopsBanner mode={finopsMode} compact />

      {/* 兩步驟防呆流程指示器 */}
      <ol className="grid grid-cols-2 gap-3" aria-label="解析入單步驟">
        <li
          className={`flex items-center gap-2.5 rounded-xl border p-3.5 text-sm font-bold ${
            step === 1
              ? 'border-[#E85D2A] bg-[#FFF3EE] text-[#8F2D0B]'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          <span
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
              step === 1 ? 'bg-[#E85D2A] text-white' : 'bg-emerald-600 text-white'
            }`}
          >
            1
          </span>
          <span>貼上 LINE 喊單對話</span>
        </li>
        <li
          className={`flex items-center gap-2.5 rounded-xl border p-3.5 text-sm font-bold ${
            step === 2
              ? 'border-[#E85D2A] bg-[#FFF3EE] text-[#8F2D0B]'
              : 'border-slate-200 bg-white text-slate-500'
          }`}
        >
          <span
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
              step === 2 ? 'bg-[#E85D2A] text-white' : 'bg-slate-200 text-slate-600'
            }`}
          >
            2
          </span>
          <span>預覽修正 → 確認批次入單</span>
        </li>
      </ol>

      <StateContainer
        state={pageState}
        loadingSkeleton={<ParseSkeleton />}
        emptyTitle="此開團尚未建立任何商品"
        emptyDescription="AI 需要依據開團商品清單來對應買家喊單品項。請先返回開團頁新增至少一項商品。"
        emptyAction={
          <Link
            href={`/app/campaigns/${encodeURIComponent(campaignId)}`}
            className="inline-flex min-h-[44px] items-center rounded-lg bg-[#E85D2A] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#C94A1C]"
          >
            前往編輯開團商品
          </Link>
        }
        errorTitle="無法載入開團資料"
        errorMessage={pageError}
        onRetry={() => void loadCampaign()}
      >
        {detail ? (
          <div className="space-y-5">
            {/* 步驟 1：貼上對話 */}
            {step === 1 ? (
              <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    步驟 1：貼上 LINE 群組喊單對話
                  </h2>
                  <p className="mt-1 text-xs leading-5 text-slate-600">
                    直接複製 LINE 群組內買家「+1」、「草莓*2」、「原味各一」等對話貼上。
                    <strong>AI 解析後不會直接建立訂單</strong>
                    ，您可在下一步逐筆核對修正後再批次入單。
                  </p>
                </div>

                {/* 本次開團商品摘要參考 */}
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs font-semibold text-slate-700">
                    本開團可對應商品（共 {detail.items.length} 項）：
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {detail.items.map((item) => (
                      <span
                        key={item.id}
                        className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs text-slate-700 tabular-nums"
                      >
                        {item.name}（{formatTwd(item.priceTwd)}）
                      </span>
                    ))}
                  </div>
                </div>

                <div>
                  <label htmlFor="line-raw-chat" className="sr-only">
                    LINE 喊單對話內容
                  </label>
                  <textarea
                    id="line-raw-chat"
                    rows={8}
                    value={rawChatText}
                    onChange={(e) => setRawChatText(e.target.value)}
                    placeholder={`範例：\n王小美：草莓大福 +2\n陳大明：抹茶原味各1\n林阿花：我要一盒綜合的`}
                    className={`w-full rounded-lg border bg-white px-3.5 py-2.5 text-base text-slate-900 focus:outline-none focus:ring-2 ${
                      isOverLimit
                        ? 'border-red-400 focus:border-red-500 focus:ring-red-500/20'
                        : 'border-slate-300 focus:border-[#E85D2A] focus:ring-[#E85D2A]/20'
                    }`}
                  />
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-slate-500">
                      單次最多解析 {MAX_CHAT_CHARS.toLocaleString('zh-TW')} 字元
                    </span>
                    <span
                      className={`font-semibold tabular-nums ${
                        isOverLimit ? 'text-red-700' : 'text-slate-500'
                      }`}
                    >
                      {rawChatText.length.toLocaleString('zh-TW')} /{' '}
                      {MAX_CHAT_CHARS.toLocaleString('zh-TW')} 字
                    </span>
                  </div>
                </div>

                {parseValidationError ? (
                  <div
                    role="alert"
                    className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
                  >
                    {parseValidationError}
                  </div>
                ) : null}

                {parseApiError ? (
                  <AiErrorPanel error={parseApiError} onRetry={() => void runParse()} />
                ) : null}

                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={parsing || !rawChatText.trim() || isOverLimit}
                    onClick={() => void runParse()}
                    className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#E85D2A] px-6 py-2.5 text-sm font-bold text-white transition hover:bg-[#C94A1C] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Sparkles className="h-4 w-4" aria-hidden="true" />
                    <span>{parsing ? 'AI 正在解析喊單...' : '開始 AI 解析（預覽不直接入單）'}</span>
                  </button>
                </div>
              </section>
            ) : null}

            {/* 步驟 2：預覽修正與批次入單 */}
            {step === 2 ? (
              <div className="space-y-5">
                {/* 若已完成批次入單，顯示成功總結 */}
                {batchResult ? (
                  <section className="space-y-4 rounded-xl border border-emerald-300 bg-emerald-50/70 p-5">
                    <div className="flex items-start gap-3">
                      <CheckCircle2
                        className="mt-0.5 h-6 w-6 shrink-0 text-emerald-700"
                        aria-hidden="true"
                      />
                      <div>
                        <h2 className="text-lg font-bold text-emerald-950">
                          批次入單完成！已建立{' '}
                          <span className="tabular-nums">{batchResult.createdCount}</span> 筆訂單
                        </h2>
                        <p className="mt-1 text-sm text-emerald-900">
                          所有訂單來源皆已標記為「LINE AI 解析」，您可前往開團管理頁查看訂單或執行末五碼對帳。
                        </p>
                      </div>
                    </div>

                    <ul className="divide-y divide-emerald-200 rounded-xl border border-emerald-200 bg-white">
                      {batchResult.orders.map((order) => (
                        <li
                          key={order.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm"
                        >
                          <span className="font-mono font-bold text-slate-900">
                            {order.orderNumber}
                          </span>
                          <span className="font-semibold tabular-nums text-slate-800">
                            {formatTwd(order.totalAmountTwd)}
                          </span>
                        </li>
                      ))}
                    </ul>

                    <div className="flex flex-wrap gap-2">
                      <Link
                        href={`/app/campaigns/${encodeURIComponent(campaignId)}`}
                        className="inline-flex min-h-[44px] items-center rounded-lg bg-[#E85D2A] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#C94A1C]"
                      >
                        前往開團訂單列表
                      </Link>
                      <Link
                        href={`/app/campaigns/${encodeURIComponent(campaignId)}/reconcile`}
                        className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50"
                      >
                        前往末五碼對帳
                      </Link>
                      <button
                        type="button"
                        onClick={() => {
                          setRawChatText('');
                          handleResetToStep1();
                        }}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <RotateCcw className="h-4 w-4" aria-hidden="true" />
                        <span>繼續解析下一批對話</span>
                      </button>
                    </div>
                  </section>
                ) : (
                  <>
                    {/* 摘要與防呆提示列 */}
                    <section className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs sm:flex-row sm:items-center sm:justify-between">
                      <div className="space-y-1">
                        <h2 className="text-base font-bold text-slate-900">
                          步驟 2：核對與修正解析結果
                        </h2>
                        <p className="text-xs tabular-nums text-slate-600">
                          共解析 {rows.length} 筆｜已勾選入單{' '}
                          <strong className="text-[#E85D2A]">{checkedRows.length}</strong> 筆｜
                          低信心度／待確認{' '}
                          <strong className={lowConfidenceCount > 0 ? 'text-red-700' : 'text-slate-900'}>
                            {lowConfidenceCount}
                          </strong>{' '}
                          筆｜未解析 {unparsedLines.length} 行
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={handleResetToStep1}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <RotateCcw className="h-4 w-4" aria-hidden="true" />
                          <span>返回修改對話</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleSelectAllValid}
                          className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50"
                        >
                          全選有效項目
                        </button>
                      </div>
                    </section>

                    {/* 可編輯預覽清單 */}
                    <StateContainer
                      state={rows.length === 0 ? 'empty' : 'normal'}
                      emptyTitle="AI 未能從對話中辨識出明確的喊單項目"
                      emptyDescription="請檢查下方「無法解析的對話行」，或返回步驟 1 補充商品名稱與數量後重新解析。"
                      emptyAction={
                        <button
                          type="button"
                          onClick={handleResetToStep1}
                          className="inline-flex min-h-[44px] items-center rounded-lg bg-[#E85D2A] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#C94A1C]"
                        >
                          返回修改對話
                        </button>
                      }
                    >
                      <ul className="space-y-3">
                        {rows.map((row) => {
                          const selectedItem = itemMap.get(row.campaignItemId);
                          const isLow = row.confidence === 'LOW' || !row.campaignItemId;
                          const lineSubtotal = selectedItem
                            ? selectedItem.priceTwd * row.quantity
                            : null;
                          const variants = selectedItem?.variants ?? [];

                          return (
                            <li
                              key={row.rowId}
                              className={`rounded-xl border p-4 shadow-2xs transition ${
                                isLow
                                  ? 'border-red-300 bg-red-50/55'
                                  : row.checked
                                    ? 'border-slate-300 bg-white'
                                    : 'border-slate-200 bg-slate-50/60 opacity-85'
                              }`}
                            >
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2.5 text-sm font-bold text-slate-900">
                                  <input
                                    type="checkbox"
                                    checked={row.checked}
                                    onChange={(e) =>
                                      updateRow(row.rowId, { checked: e.target.checked })
                                    }
                                    className="h-5 w-5 rounded border-slate-300 text-[#E85D2A] focus:ring-[#E85D2A]"
                                  />
                                  <span>列入本次批次入單</span>
                                </label>
                                <StatusBadge status={isLow ? 'LOW' : row.confidence} />
                              </div>

                              {/* 原始 LINE 對話與 AI 判斷依據 */}
                              <div className="mt-2 rounded-lg border border-slate-200/80 bg-white/90 px-3 py-2 text-xs text-slate-700">
                                <p className="font-medium text-slate-900">
                                  原始訊息：{row.rawLine}
                                </p>
                                {row.reason ? (
                                  <p
                                    className={`mt-1 ${
                                      isLow ? 'font-semibold text-red-700' : 'text-slate-500'
                                    }`}
                                  >
                                    AI 說明：{row.reason}
                                  </p>
                                ) : null}
                              </div>

                              {/* 可編輯表單欄位 */}
                              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                                <div>
                                  <label
                                    htmlFor={`buyer-${row.rowId}`}
                                    className="mb-1 block text-xs font-semibold text-slate-700"
                                  >
                                    買家暱稱 <span className="text-red-600">*</span>
                                  </label>
                                  <input
                                    id={`buyer-${row.rowId}`}
                                    type="text"
                                    maxLength={60}
                                    value={row.buyerNickname}
                                    onChange={(e) =>
                                      updateRow(row.rowId, { buyerNickname: e.target.value })
                                    }
                                    placeholder="請輸入買家暱稱"
                                    className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
                                  />
                                </div>

                                <div>
                                  <label
                                    htmlFor={`item-${row.rowId}`}
                                    className="mb-1 block text-xs font-semibold text-slate-700"
                                  >
                                    對應商品 <span className="text-red-600">*</span>
                                  </label>
                                  <select
                                    id={`item-${row.rowId}`}
                                    value={row.campaignItemId}
                                    onChange={(e) => {
                                      const nextId = e.target.value;
                                      const nextItem = itemMap.get(nextId);
                                      updateRow(row.rowId, {
                                        campaignItemId: nextId,
                                        variant:
                                          nextItem && nextItem.variants.length > 0
                                            ? nextItem.variants[0] ?? ''
                                            : '',
                                      });
                                    }}
                                    className={`min-h-[44px] w-full rounded-lg border bg-white px-3 py-2 text-base text-slate-900 focus:outline-none focus:ring-2 ${
                                      !row.campaignItemId
                                        ? 'border-red-400 focus:border-red-500 focus:ring-red-500/20'
                                        : 'border-slate-300 focus:border-[#E85D2A] focus:ring-[#E85D2A]/20'
                                    }`}
                                  >
                                    <option value="">請選擇對應商品</option>
                                    {detail.items.map((item) => (
                                      <option key={item.id} value={item.id}>
                                        {item.name}（{formatTwd(item.priceTwd)}）
                                      </option>
                                    ))}
                                  </select>
                                </div>

                                <div>
                                  <label
                                    htmlFor={`variant-${row.rowId}`}
                                    className="mb-1 block text-xs font-semibold text-slate-700"
                                  >
                                    規格／口味
                                  </label>
                                  {variants.length > 0 ? (
                                    <select
                                      id={`variant-${row.rowId}`}
                                      value={row.variant}
                                      onChange={(e) =>
                                        updateRow(row.rowId, { variant: e.target.value })
                                      }
                                      className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
                                    >
                                      <option value="">未指定規格</option>
                                      {variants.map((v) => (
                                        <option key={v} value={v}>
                                          {v}
                                        </option>
                                      ))}
                                    </select>
                                  ) : (
                                    <input
                                      id={`variant-${row.rowId}`}
                                      type="text"
                                      maxLength={40}
                                      value={row.variant}
                                      onChange={(e) =>
                                        updateRow(row.rowId, { variant: e.target.value })
                                      }
                                      placeholder="無規格可留空"
                                      className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
                                    />
                                  )}
                                </div>

                                <div>
                                  <label
                                    htmlFor={`qty-${row.rowId}`}
                                    className="mb-1 block text-xs font-semibold text-slate-700"
                                  >
                                    數量（1–99）
                                  </label>
                                  <div className="flex items-center gap-2">
                                    <input
                                      id={`qty-${row.rowId}`}
                                      type="number"
                                      inputMode="numeric"
                                      min={1}
                                      max={99}
                                      step={1}
                                      value={row.quantity}
                                      onChange={(e) => {
                                        const parsed = Number.parseInt(e.target.value, 10);
                                        updateRow(row.rowId, {
                                          quantity: Number.isNaN(parsed)
                                            ? 1
                                            : Math.max(1, Math.min(99, parsed)),
                                        });
                                      }}
                                      className="min-h-[44px] w-24 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base tabular-nums text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
                                    />
                                    <span className="text-sm font-bold tabular-nums text-slate-800">
                                      {lineSubtotal !== null ? formatTwd(lineSubtotal) : '—'}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </StateContainer>

                    {/* 無法解析的對話行 */}
                    {unparsedLines.length > 0 ? (
                      <section className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
                        <div className="flex items-center gap-2 text-sm font-bold text-amber-950">
                          <AlertTriangle className="h-4 w-4 text-amber-700" aria-hidden="true" />
                          <span>
                            無法解析或非喊單的對話行（{unparsedLines.length} 行，建議人工確認有無漏單）
                          </span>
                        </div>
                        <ul className="mt-2.5 space-y-1.5 text-xs text-amber-950">
                          {unparsedLines.map((line, idx) => (
                            <li
                              key={`${idx}-${line.slice(0, 12)}`}
                              className="rounded-lg bg-white/80 px-3 py-2 font-mono"
                            >
                              {line}
                            </li>
                          ))}
                        </ul>
                      </section>
                    ) : null}

                    {batchError ? (
                      <div
                        role="alert"
                        className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
                      >
                        {batchError}
                      </div>
                    ) : null}

                    {/* 底部確認批次入單列 */}
                    {rows.length > 0 ? (
                      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs sm:flex-row sm:items-center sm:justify-between">
                        <div className="text-sm tabular-nums text-slate-700">
                          已勾選{' '}
                          <strong className="text-slate-900">
                            {checkedRows.length.toLocaleString('zh-TW')}
                          </strong>{' '}
                          筆喊單，預估商品小計{' '}
                          <strong className="text-[#E85D2A]">
                            {formatTwd(estimatedCheckedSubtotalTwd)}
                          </strong>
                          （實際總金額將自動套用開團運費規則）
                        </div>
                        <button
                          type="button"
                          disabled={checkedRows.length === 0 || submittingBatch}
                          onClick={handleOpenConfirmModal}
                          className="inline-flex min-h-[48px] shrink-0 items-center justify-center gap-2 rounded-xl bg-[#E85D2A] px-6 py-2.5 text-sm font-bold text-white transition hover:bg-[#C94A1C] disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <MessageSquareText className="h-4 w-4" aria-hidden="true" />
                          <span>確認批次入單（{checkedRows.length} 筆）</span>
                        </button>
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            ) : null}
          </div>
        ) : null}
      </StateContainer>

      {/* 批次入單二次確認彈窗 */}
      <ConfirmModal
        open={confirmModalOpen}
        mode="standard"
        title="確認批次建立 LINE 喊單訂單？"
        description="系統將為已勾選的喊單紀錄建立正式訂單並扣減商品庫存，請確認清單皆已核對無誤。"
        details={
          <div className="space-y-1 tabular-nums">
            <p className="font-semibold text-slate-900">
              入單筆數：{checkedRows.length.toLocaleString('zh-TW')} 筆
            </p>
            <p className="font-semibold text-[#8F2D0B]">
              預估商品小計：{formatTwd(estimatedCheckedSubtotalTwd)}
            </p>
          </div>
        }
        confirmLabel="確認建立訂單"
        loading={submittingBatch}
        onCancel={() => {
          if (!submittingBatch) setConfirmModalOpen(false);
        }}
        onConfirm={handleConfirmBatchCreate}
      />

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
