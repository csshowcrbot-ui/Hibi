'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileSpreadsheet,
  FileText,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import type {
  CampaignDetailResponse,
  ReconcileDiscrepancyItem,
  ReconcileDiscrepancyReason,
  ReconcileMatchResponse,
} from '@contracts/types/api';
import { ConfirmModal } from '@/components/ui/confirm-modal';
import { CopyButton } from '@/components/ui/copy-button';
import { StateContainer, type ViewState } from '@/components/ui/state-container';
import { StatusBadge } from '@/components/ui/status-badge';
import { formatDate, formatDateTime, formatTwd } from '@/components/ui/format';
import { useToast } from '@/components/ui/toast';
import { apiClient, isApiClientError } from '@/lib/api-client';

const MAX_STATEMENT_CHARS = 20000;
const MAX_CSV_BYTES = 5 * 1024 * 1024; // 5MB

type InputMode = 'text' | 'csv';
type ResultTab = 'matched' | 'discrepancy' | 'pendingPayment';

const REASON_LABELS: Record<ReconcileDiscrepancyReason, string> = {
  AMOUNT_MISMATCH: '入帳金額與訂單金額不符',
  DUPLICATE_LAST5: '帳號末五碼重複，請人工核對',
  TX_NOT_FOUND: '網銀明細中查無相符入帳紀錄',
};

function ReconcileSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="載入對帳工作台中">
      <div className="h-20 animate-pulse rounded-xl bg-slate-200/80" />
      <div className="h-56 animate-pulse rounded-xl bg-slate-200/80" />
      <div className="h-44 animate-pulse rounded-xl bg-slate-200/80" />
    </div>
  );
}

export default function CampaignReconcilePage() {
  const params = useParams<{ id: string }>();
  const campaignId = params.id;
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // 開團基本資訊載入狀態
  const [pageState, setPageState] = useState<ViewState>('loading');
  const [pageError, setPageError] = useState<string | undefined>();
  const [detail, setDetail] = useState<CampaignDetailResponse | null>(null);

  // 對帳輸入狀態
  const [inputMode, setInputMode] = useState<InputMode>('text');
  const [rawStatementText, setRawStatementText] = useState('');
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [matching, setMatching] = useState(false);
  const [matchError, setMatchError] = useState<string | null>(null);

  // 對帳結果狀態
  const [result, setResult] = useState<ReconcileMatchResponse | null>(null);
  const [activeTab, setActiveTab] = useState<ResultTab>('matched');

  // 精準吻合批次勾選與確認
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [confirmingBatch, setConfirmingBatch] = useState(false);

  // 異常備註草稿與送出狀態
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [savingNoteId, setSavingNoteId] = useState<string | null>(null);

  // 異常單強制人工核銷彈窗
  const [overrideTarget, setOverrideTarget] = useState<ReconcileDiscrepancyItem | null>(null);
  const [overriding, setOverriding] = useState(false);

  const loadCampaign = useCallback(async () => {
    setPageState('loading');
    setPageError(undefined);
    try {
      const res = await apiClient.campaigns.get(campaignId);
      setDetail(res.data);
      setPageState('normal');
    } catch (err) {
      setPageError(isApiClientError(err) ? err.message : '無法載入開團資料，請稍後重試。');
      setPageState('error');
    }
  }, [campaignId]);

  useEffect(() => {
    void loadCampaign();
  }, [loadCampaign]);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    setMatchError(null);
    const file = e.target.files?.[0] ?? null;
    if (!file) {
      setCsvFile(null);
      return;
    }
    if (file.size > MAX_CSV_BYTES) {
      setMatchError('CSV 檔案大小不可超過 5 MB，請縮小日期區間後重新匯出。');
      setCsvFile(null);
      return;
    }
    setCsvFile(file);
  };

  const handleClearFile = () => {
    setCsvFile(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const isTextOverLimit = rawStatementText.length > MAX_STATEMENT_CHARS;

  const handleRunMatch = async () => {
    setMatchError(null);

    if (inputMode === 'text') {
      const trimmed = rawStatementText.trim();
      if (!trimmed) {
        setMatchError('請先貼上網銀明細文字。');
        return;
      }
      if (isTextOverLimit) {
        setMatchError(`網銀明細文字不可超過 ${MAX_STATEMENT_CHARS.toLocaleString('zh-TW')} 字元。`);
        return;
      }
    } else if (!csvFile) {
      setMatchError('請先選擇要上傳的網銀明細 CSV 檔案。');
      return;
    }

    setMatching(true);
    try {
      const res =
        inputMode === 'text'
          ? await apiClient.reconcile.matchText(campaignId, {
              rawStatementText: rawStatementText.trim(),
            })
          : await apiClient.reconcile.matchCsvFile(campaignId, csvFile as File);

      const data = res.data;
      setResult(data);
      // 精準吻合項目預設全選，方便商家快速批次核銷
      setSelectedOrderIds(data.matched.map((item) => item.orderId));

      // 同步異常備註草稿
      const nextDrafts: Record<string, string> = {};
      for (const item of data.discrepancy) {
        nextDrafts[item.orderId] = item.discrepancyNote ?? '';
      }
      setNoteDrafts(nextDrafts);

      // 自動切到最有待辦的頁籤
      if (data.matched.length > 0) {
        setActiveTab('matched');
      } else if (data.discrepancy.length > 0) {
        setActiveTab('discrepancy');
      } else {
        setActiveTab('pendingPayment');
      }

      showToast({
        variant: 'success',
        title: '智慧對帳比對完成',
        description: `精準吻合 ${data.matched.length} 筆、異常待查 ${data.discrepancy.length} 筆、尚未匯款 ${data.pendingPayment.length} 筆`,
      });
    } catch (err) {
      setMatchError(isApiClientError(err) ? err.message : '對帳比對失敗，請確認格式後重試。');
    } finally {
      setMatching(false);
    }
  };

  const toggleSelectOrder = (orderId: string) => {
    setSelectedOrderIds((prev) =>
      prev.includes(orderId) ? prev.filter((id) => id !== orderId) : [...prev, orderId],
    );
  };

  const matchedItems = result?.matched ?? [];
  const allMatchedSelected =
    matchedItems.length > 0 && selectedOrderIds.length === matchedItems.length;

  const toggleSelectAll = () => {
    if (allMatchedSelected) {
      setSelectedOrderIds([]);
    } else {
      setSelectedOrderIds(matchedItems.map((item) => item.orderId));
    }
  };

  const selectedTotalTwd = useMemo(() => {
    if (!result) return 0;
    const selectedSet = new Set(selectedOrderIds);
    return result.matched
      .filter((item) => selectedSet.has(item.orderId))
      .reduce((sum, item) => sum + item.matchedAmountTwd, 0);
  }, [result, selectedOrderIds]);

  const handleConfirmBatchReconcile = async () => {
    if (selectedOrderIds.length === 0) return;
    setConfirmingBatch(true);
    try {
      const res = await apiClient.reconcile.confirm(campaignId, {
        orderIds: selectedOrderIds,
      });
      const confirmedSet = new Set(selectedOrderIds);
      setResult((prev) =>
        prev
          ? {
              ...prev,
              matched: prev.matched.filter((item) => !confirmedSet.has(item.orderId)),
            }
          : prev,
      );
      setSelectedOrderIds([]);
      setBatchModalOpen(false);
      showToast({
        variant: 'success',
        title: `已成功核銷 ${res.data.reconciledCount} 筆訂單`,
        description: `核銷總金額 ${formatTwd(res.data.totalReconciledTwd)}`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: '批次核銷失敗',
        description: isApiClientError(err) ? err.message : '請稍後再試。',
      });
    } finally {
      setConfirmingBatch(false);
    }
  };

  const handleSaveDiscrepancyNote = async (orderId: string) => {
    const note = (noteDrafts[orderId] ?? '').trim();
    if (!note) {
      showToast({ variant: 'warning', title: '請先輸入異常備註內容' });
      return;
    }
    setSavingNoteId(orderId);
    try {
      const res = await apiClient.reconcile.markDiscrepancy(campaignId, orderId, {
        discrepancyNote: note,
      });
      setResult((prev) =>
        prev
          ? {
              ...prev,
              discrepancy: prev.discrepancy.map((item) =>
                item.orderId === orderId
                  ? { ...item, discrepancyNote: res.data.discrepancyNote }
                  : item,
              ),
            }
          : prev,
      );
      showToast({ variant: 'success', title: '異常備註已更新' });
    } catch (err) {
      showToast({
        variant: 'error',
        title: '儲存異常備註失敗',
        description: isApiClientError(err) ? err.message : '請稍後再試。',
      });
    } finally {
      setSavingNoteId(null);
    }
  };

  const handleConfirmForceOverride = async (payload: { reason?: string }) => {
    if (!overrideTarget || !payload.reason) return;
    setOverriding(true);
    try {
      const res = await apiClient.reconcile.confirm(campaignId, {
        orderIds: [overrideTarget.orderId],
        forceOverride: true,
        overrideReason: payload.reason,
      });
      setResult((prev) =>
        prev
          ? {
              ...prev,
              discrepancy: prev.discrepancy.filter(
                (item) => item.orderId !== overrideTarget.orderId,
              ),
            }
          : prev,
      );
      setOverrideTarget(null);
      showToast({
        variant: 'success',
        title: '已完成強制人工核銷',
        description: `核銷 ${res.data.reconciledCount} 筆，金額 ${formatTwd(res.data.totalReconciledTwd)}`,
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: '強制人工核銷失敗',
        description: isApiClientError(err) ? err.message : '請稍後再試。',
      });
    } finally {
      setOverriding(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* 返回列與頁面標題 */}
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
            末五碼智慧對帳與催款
          </h1>
          {detail ? (
            <p className="mt-0.5 text-sm text-slate-600">活動：{detail.campaign.title}</p>
          ) : null}
        </div>
        {detail ? <StatusBadge status={detail.campaign.status} /> : null}
      </div>

      {/* 零落地資安宣告橫幅 */}
      <div
        role="note"
        className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-3 text-sm text-emerald-950"
      >
        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" aria-hidden="true" />
        <p className="leading-6">
          <strong>純記憶體即時比對・零落地承諾：</strong>
          您貼上或上傳的網銀對帳明細僅於記憶體中即時比對末五碼與金額，系統
          <strong>絕不寫入資料庫、絕不保存檔案、絕不留存任何日誌</strong>。
        </p>
      </div>

      <StateContainer
        state={pageState}
        loadingSkeleton={<ReconcileSkeleton />}
        errorTitle="無法載入開團資訊"
        errorMessage={pageError}
        onRetry={() => void loadCampaign()}
      >
        {detail ? (
          <div className="space-y-6">
            {/* 對帳輸入區 */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900">步驟 1：提供網銀入帳明細</h2>
                  <p className="text-xs text-slate-500">
                    支援直接貼上網銀明細文字，或上傳銀行匯出的 CSV 對帳檔
                  </p>
                </div>

                {/* 模式切換 */}
                <div
                  role="tablist"
                  aria-label="選擇對帳資料來源"
                  className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-1"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={inputMode === 'text'}
                    onClick={() => {
                      setInputMode('text');
                      setMatchError(null);
                    }}
                    className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-md px-3.5 py-2 text-sm font-semibold transition ${
                      inputMode === 'text'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <FileText className="h-4 w-4" aria-hidden="true" />
                    <span>貼上文字</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={inputMode === 'csv'}
                    onClick={() => {
                      setInputMode('csv');
                      setMatchError(null);
                    }}
                    className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-md px-3.5 py-2 text-sm font-semibold transition ${
                      inputMode === 'csv'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
                    <span>上傳 CSV</span>
                  </button>
                </div>
              </div>

              {inputMode === 'text' ? (
                <div>
                  <label htmlFor="reconcile-raw-text" className="sr-only">
                    貼上網銀明細文字
                  </label>
                  <textarea
                    id="reconcile-raw-text"
                    rows={6}
                    value={rawStatementText}
                    onChange={(e) => setRawStatementText(e.target.value)}
                    placeholder="請直接貼上網銀入帳明細（每行包含日期、金額與轉入帳號末五碼，例如：2026/12/04 轉帳存入 +1,280 帳號 *****12345）"
                    className={`w-full rounded-lg border bg-white px-3.5 py-2.5 text-base text-slate-900 focus:outline-none focus:ring-2 ${
                      isTextOverLimit
                        ? 'border-red-400 focus:border-red-500 focus:ring-red-500/20'
                        : 'border-slate-300 focus:border-[#E85D2A] focus:ring-[#E85D2A]/20'
                    }`}
                  />
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-slate-500">
                      最多可貼上 {MAX_STATEMENT_CHARS.toLocaleString('zh-TW')} 字元
                    </span>
                    <span
                      className={`font-semibold tabular-nums ${
                        isTextOverLimit ? 'text-red-700' : 'text-slate-500'
                      }`}
                    >
                      {rawStatementText.length.toLocaleString('zh-TW')} /{' '}
                      {MAX_STATEMENT_CHARS.toLocaleString('zh-TW')} 字
                    </span>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <label
                    htmlFor="reconcile-csv-input"
                    className="flex min-h-[120px] cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center transition hover:border-[#E85D2A] hover:bg-[#FFF3EE]/40"
                  >
                    <Upload className="h-7 w-7 text-[#E85D2A]" aria-hidden="true" />
                    <span className="mt-2 text-sm font-semibold text-slate-900">
                      點擊選擇銀行明細 CSV 檔案
                    </span>
                    <span className="mt-1 text-xs text-slate-500">
                      僅支援 .csv 格式，檔案上限 5 MB（純記憶體即時解析）
                    </span>
                    <input
                      ref={fileInputRef}
                      id="reconcile-csv-input"
                      type="file"
                      accept=".csv,text/csv"
                      onChange={handleFileChange}
                      className="sr-only"
                    />
                  </label>

                  {csvFile ? (
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm">
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-slate-900">{csvFile.name}</p>
                        <p className="text-xs tabular-nums text-slate-500">
                          {(csvFile.size / 1024).toFixed(1)} KB
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleClearFile}
                        aria-label="移除已選檔案"
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200 hover:text-slate-800"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  ) : null}
                </div>
              )}

              {matchError ? (
                <div
                  role="alert"
                  className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
                >
                  {matchError}
                </div>
              ) : null}

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs tabular-nums text-slate-500">
                  目前開團統計：總訂單 {detail.stats.totalOrders} 筆｜已收款 {detail.stats.paidCount}{' '}
                  筆｜待付款 {detail.stats.pendingCount} 筆｜異常 {detail.stats.discrepancyCount} 筆
                </p>
                <button
                  type="button"
                  disabled={
                    matching ||
                    (inputMode === 'text' ? !rawStatementText.trim() || isTextOverLimit : !csvFile)
                  }
                  onClick={() => void handleRunMatch()}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#E85D2A] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#C94A1C] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                  <span>{matching ? '比對中...' : '開始智慧比對'}</span>
                </button>
              </div>
            </section>

            {/* 對帳結果區 */}
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-slate-900">步驟 2：檢視比對結果與核銷催款</h2>
              </div>

              <StateContainer
                state={result === null ? 'empty' : 'normal'}
                emptyTitle="尚未執行智慧比對"
                emptyDescription="請於上方貼上網銀入帳明細或上傳 CSV，系統將自動分類為「精準吻合」、「異常待查」與「尚未匯款」。"
              >
                {result ? (
                  <div className="space-y-4">
                    {/* 三頁籤切換 */}
                    <div
                      role="tablist"
                      aria-label="對帳結果分類"
                      className="grid grid-cols-1 gap-2 sm:grid-cols-3"
                    >
                      {(
                        [
                          {
                            key: 'matched' as const,
                            label: '精準吻合',
                            count: result.matched.length,
                            icon: CheckCircle2,
                            activeCls: 'border-emerald-500 bg-emerald-50 text-emerald-900',
                          },
                          {
                            key: 'discrepancy' as const,
                            label: '異常待查',
                            count: result.discrepancy.length,
                            icon: AlertTriangle,
                            activeCls: 'border-amber-500 bg-amber-50 text-amber-950',
                          },
                          {
                            key: 'pendingPayment' as const,
                            label: '尚未匯款',
                            count: result.pendingPayment.length,
                            icon: Clock,
                            activeCls: 'border-[#E85D2A] bg-[#FFF3EE] text-[#8F2D0B]',
                          },
                        ] as const
                      ).map((tab) => {
                        const Icon = tab.icon;
                        const isActive = activeTab === tab.key;
                        return (
                          <button
                            key={tab.key}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            onClick={() => setActiveTab(tab.key)}
                            className={`flex min-h-[52px] items-center justify-between rounded-xl border px-4 py-3 text-sm font-bold transition ${
                              isActive
                                ? tab.activeCls
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <span className="inline-flex items-center gap-2">
                              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                              {tab.label}
                            </span>
                            <span className="rounded-full bg-white/80 px-2.5 py-0.5 text-xs font-bold tabular-nums text-slate-900">
                              {tab.count.toLocaleString('zh-TW')} 筆
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {/* 頁籤一：精準吻合 */}
                    {activeTab === 'matched' ? (
                      <StateContainer
                        state={result.matched.length === 0 ? 'empty' : 'normal'}
                        emptyTitle="沒有待核銷的精準吻合訂單"
                        emptyDescription="所有精準吻合的匯款項目已完成核銷，或目前明細中無完全吻合的紀錄。"
                      >
                        <div className="space-y-3">
                          {/* 批次操作列 */}
                          <div className="flex flex-col gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 sm:flex-row sm:items-center sm:justify-between">
                            <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2.5 text-sm font-semibold text-slate-900">
                              <input
                                type="checkbox"
                                checked={allMatchedSelected}
                                onChange={toggleSelectAll}
                                className="h-5 w-5 rounded border-slate-300 text-[#E85D2A] focus:ring-[#E85D2A]"
                              />
                              <span>
                                全選（已選{' '}
                                <span className="tabular-nums">{selectedOrderIds.length}</span> /{' '}
                                <span className="tabular-nums">{result.matched.length}</span> 筆）
                              </span>
                            </label>

                            <div className="flex flex-wrap items-center gap-3">
                              <span className="text-sm font-bold tabular-nums text-emerald-900">
                                合計 {formatTwd(selectedTotalTwd)}
                              </span>
                              <button
                                type="button"
                                disabled={selectedOrderIds.length === 0}
                                onClick={() => setBatchModalOpen(true)}
                                className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[#E85D2A] px-5 py-2 text-sm font-semibold text-white transition hover:bg-[#C94A1C] disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                批次確認核銷（{selectedOrderIds.length} 筆）
                              </button>
                            </div>
                          </div>

                          <ul className="space-y-2.5">
                            {result.matched.map((item) => {
                              const checked = selectedOrderIds.includes(item.orderId);
                              return (
                                <li
                                  key={item.orderId}
                                  className={`rounded-xl border p-4 transition ${
                                    checked
                                      ? 'border-emerald-300 bg-white shadow-2xs'
                                      : 'border-slate-200 bg-white'
                                  }`}
                                >
                                  <div className="flex items-start gap-3">
                                    <input
                                      type="checkbox"
                                      aria-label={`勾選核銷訂單 ${item.orderNumber}`}
                                      checked={checked}
                                      onChange={() => toggleSelectOrder(item.orderId)}
                                      className="mt-1 h-5 w-5 shrink-0 rounded border-slate-300 text-[#E85D2A] focus:ring-[#E85D2A]"
                                    />
                                    <div className="min-w-0 flex-1">
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <p className="font-mono text-sm font-bold text-slate-900">
                                          {item.orderNumber}
                                        </p>
                                        <StatusBadge status="MATCHED" />
                                      </div>
                                      <p className="mt-1 text-sm font-medium text-slate-800">
                                        {item.buyerNickname}｜末五碼{' '}
                                        <span className="font-mono font-bold">
                                          {item.accountLast5}
                                        </span>
                                      </p>
                                      <p className="mt-1 text-xs tabular-nums text-slate-600">
                                        應收 {formatTwd(item.expectedAmountTwd)}｜入帳{' '}
                                        <strong className="text-emerald-800">
                                          {formatTwd(item.matchedAmountTwd)}
                                        </strong>
                                        ｜轉帳日 {formatDate(item.transferDate)}
                                      </p>
                                    </div>
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      </StateContainer>
                    ) : null}

                    {/* 頁籤二：異常待查 */}
                    {activeTab === 'discrepancy' ? (
                      <StateContainer
                        state={result.discrepancy.length === 0 ? 'empty' : 'normal'}
                        emptyTitle="太棒了，目前沒有異常待查訂單"
                        emptyDescription="本次比對未發現金額不符、末五碼重複或查無入帳的異常回報。"
                      >
                        <ul className="space-y-3">
                          {result.discrepancy.map((item) => {
                            const draft = noteDrafts[item.orderId] ?? '';
                            const isSaving = savingNoteId === item.orderId;
                            return (
                              <li
                                key={item.orderId}
                                className="rounded-xl border border-amber-300 bg-white p-4 shadow-2xs"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <p className="font-mono text-sm font-bold text-slate-900">
                                      {item.orderNumber}
                                    </p>
                                    <span className="text-sm font-semibold text-slate-800">
                                      {item.buyerNickname}
                                    </span>
                                  </div>
                                  <StatusBadge status="DISCREPANCY" />
                                </div>

                                <p className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900">
                                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                  {REASON_LABELS[item.reasonCode]}
                                </p>

                                <div className="mt-2.5 grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-3 text-xs tabular-nums text-slate-700 sm:grid-cols-4">
                                  <div>
                                    <span className="block text-slate-500">末五碼</span>
                                    <strong className="font-mono text-slate-900">
                                      {item.accountLast5 ?? '—'}
                                    </strong>
                                  </div>
                                  <div>
                                    <span className="block text-slate-500">應收金額</span>
                                    <strong className="text-slate-900">
                                      {formatTwd(item.expectedAmountTwd)}
                                    </strong>
                                  </div>
                                  <div>
                                    <span className="block text-slate-500">買家回報</span>
                                    <strong className="text-slate-900">
                                      {item.reportedAmountTwd !== null
                                        ? formatTwd(item.reportedAmountTwd)
                                        : '—'}
                                    </strong>
                                  </div>
                                  <div>
                                    <span className="block text-slate-500">銀行入帳 / 差額</span>
                                    <strong
                                      className={
                                        item.diffTwd !== null && item.diffTwd !== 0
                                          ? 'text-red-700'
                                          : 'text-slate-900'
                                      }
                                    >
                                      {item.bankAmountTwd !== null
                                        ? formatTwd(item.bankAmountTwd)
                                        : '查無'}
                                      {item.diffTwd !== null
                                        ? `（${item.diffTwd > 0 ? '+' : ''}${item.diffTwd}）`
                                        : ''}
                                    </strong>
                                  </div>
                                </div>

                                {/* 異常備註表單 */}
                                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                                  <label htmlFor={`note-${item.orderId}`} className="sr-only">
                                    異常備註
                                  </label>
                                  <input
                                    id={`note-${item.orderId}`}
                                    type="text"
                                    maxLength={200}
                                    value={draft}
                                    onChange={(e) =>
                                      setNoteDrafts((prev) => ({
                                        ...prev,
                                        [item.orderId]: e.target.value,
                                      }))
                                    }
                                    placeholder="記錄查帳備註（例如：買家少匯 60 元運費，已私訊通知補匯）"
                                    className="min-h-[44px] flex-1 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-base text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
                                  />
                                  <button
                                    type="button"
                                    disabled={isSaving}
                                    onClick={() => void handleSaveDiscrepancyNote(item.orderId)}
                                    className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                                  >
                                    {isSaving ? '儲存中...' : '儲存備註'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setOverrideTarget(item)}
                                    className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-900 hover:bg-amber-100"
                                  >
                                    強制人工核銷
                                  </button>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      </StateContainer>
                    ) : null}

                    {/* 頁籤三：尚未匯款（一鍵催款） */}
                    {activeTab === 'pendingPayment' ? (
                      <StateContainer
                        state={result.pendingPayment.length === 0 ? 'empty' : 'normal'}
                        emptyTitle="所有買家皆已回報或完成匯款"
                        emptyDescription="目前沒有尚未匯款的待催款訂單。"
                      >
                        <ul className="space-y-3">
                          {result.pendingPayment.map((item) => (
                            <li
                              key={item.orderId}
                              className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <p className="font-mono text-sm font-bold text-slate-900">
                                    {item.orderNumber}
                                  </p>
                                  <span className="text-sm font-semibold text-slate-800">
                                    {item.buyerNickname}
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                  {item.isOverdue48h ? (
                                    <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-bold text-red-800">
                                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                                      已逾 48 小時
                                    </span>
                                  ) : null}
                                  <StatusBadge status="PENDING_PAYMENT" />
                                </div>
                              </div>

                              <p className="mt-1.5 text-xs tabular-nums text-slate-600">
                                應付金額{' '}
                                <strong className="text-slate-900">
                                  {formatTwd(item.totalAmountTwd)}
                                </strong>
                                ｜下單時間 {formatDateTime(item.createdAt)}
                              </p>

                              <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                                <p className="mb-1 text-xs font-semibold text-slate-500">
                                  系統建議催款文案：
                                </p>
                                <p className="whitespace-pre-wrap text-sm leading-6 text-slate-800">
                                  {item.reminderText}
                                </p>
                              </div>

                              <div className="mt-3 flex justify-end">
                                <CopyButton
                                  text={item.reminderText}
                                  label="一鍵複製催款文案"
                                  copiedLabel="已複製催款文案"
                                  variant="primary"
                                />
                              </div>
                            </li>
                          ))}
                        </ul>
                      </StateContainer>
                    ) : null}
                  </div>
                ) : null}
              </StateContainer>
            </section>
          </div>
        ) : null}
      </StateContainer>

      {/* 批次核銷確認彈窗 */}
      <ConfirmModal
        open={batchModalOpen}
        mode="standard"
        title="確認批次核銷已勾選訂單？"
        description="核銷後，這些訂單狀態將變更為「已收款」，並即時更新開團實收金額統計。"
        details={
          <div className="space-y-1 tabular-nums">
            <p className="font-semibold text-slate-900">
              核銷筆數：{selectedOrderIds.length.toLocaleString('zh-TW')} 筆
            </p>
            <p className="font-semibold text-emerald-800">
              核銷總金額：{formatTwd(selectedTotalTwd)}
            </p>
          </div>
        }
        confirmLabel="確認批次核銷"
        loading={confirmingBatch}
        onCancel={() => {
          if (!confirmingBatch) setBatchModalOpen(false);
        }}
        onConfirm={handleConfirmBatchReconcile}
      />

      {/* 異常訂單強制人工核銷確認彈窗 */}
      <ConfirmModal
        open={overrideTarget !== null}
        mode="danger"
        title="確定要強制人工核銷此異常訂單？"
        description="此筆訂單與網銀明細存在異常，強制核銷將直接標記為「已收款」並寫入系統審計日誌。"
        details={
          overrideTarget ? (
            <div className="space-y-1 text-sm">
              <p className="font-semibold text-slate-900">
                訂單編號：<span className="font-mono">{overrideTarget.orderNumber}</span>（
                {overrideTarget.buyerNickname}）
              </p>
              <p className="tabular-nums text-slate-700">
                應收金額：{formatTwd(overrideTarget.expectedAmountTwd)}｜異常原因：
                {REASON_LABELS[overrideTarget.reasonCode]}
              </p>
            </div>
          ) : null
        }
        requireReason
        reasonLabel="強制核銷原因（必填 5–200 字，將寫入審計日誌）"
        reasonPlaceholder="例如：已與買家核對轉帳截圖，確認買家改用先生帳戶轉帳並全額入帳。"
        confirmLabel="確認強制核銷"
        loading={overriding}
        onCancel={() => {
          if (!overriding) setOverrideTarget(null);
        }}
        onConfirm={handleConfirmForceOverride}
      />
    </div>
  );
}
