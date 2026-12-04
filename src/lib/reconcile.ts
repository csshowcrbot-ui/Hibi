import type {
  ReconcileDiscrepancyItem,
  ReconcileMatchResponse,
  ReconcileMatchedItem,
  ReconcilePendingItem,
} from '@contracts/types/api';
import { AppError } from './errors';

/**
 * 網銀明細純記憶體解析與三態比對引擎（對齊 ADR-002 與 docs/SDD_SECURITY.md §4.1）
 * 嚴格資安紅線：
 * 1. 所有網銀明細與 CSV 檔案僅於單次 HTTP 請求記憶體中處理，絕不寫入資料庫、Redis、磁碟或日誌。
 * 2. 解析輸出物件嚴禁保留完整銀行帳號，僅抽取 5 位半形數字末五碼（accountLast5）。
 */

export const MAX_RAW_STATEMENT_CHARS = 20_000;
export const MAX_CSV_BYTES = 2 * 1024 * 1024; // 2MB

/**
 * 記憶體內單筆銀行入帳摘要（不含完整帳號）
 */
export interface ParsedBankEntry {
  txDate: string; // YYYY-MM-DD
  amountTwd: number;
  accountLast5: string; // 嚴格 5 位半形數字
}

/**
 * 拒絕常見非純文字二進位檔案魔數（ZIP/PDF/EXE/PNG/JPEG/ELF）與 Null Byte
 */
function assertSafePlainTextBuffer(buffer: Uint8Array): void {
  if (buffer.byteLength === 0) {
    throw new AppError('INVALID_STATEMENT_FORMAT', '上傳的對帳檔案內容為空。');
  }
  if (buffer.byteLength > MAX_CSV_BYTES) {
    throw new AppError('PAYLOAD_TOO_LARGE', '網銀對帳檔案大小不得超過 2MB。');
  }

  // 檢查前 4 bytes Magic Bytes
  const b0 = buffer[0] ?? 0;
  const b1 = buffer[1] ?? 0;
  const b2 = buffer[2] ?? 0;
  const b3 = buffer[3] ?? 0;

  const isZip = b0 === 0x50 && b1 === 0x4b && (b2 === 0x03 || b2 === 0x05);
  const isPdf = b0 === 0x25 && b1 === 0x50 && b2 === 0x44 && b3 === 0x46;
  const isPng = b0 === 0x89 && b1 === 0x50 && b2 === 0x4e && b3 === 0x47;
  const isJpeg = b0 === 0xff && b1 === 0xd8 && b2 === 0xff;
  const isMzExe = b0 === 0x4d && b1 === 0x5a;
  const isElf = b0 === 0x7f && b1 === 0x45 && b2 === 0x4c && b3 === 0x46;

  if (isZip || isPdf || isPng || isJpeg || isMzExe || isElf) {
    throw new AppError(
      'INVALID_STATEMENT_FORMAT',
      '檔案格式不合法，僅支援純文字或標準 UTF-8／Big5 CSV 網銀明細。',
    );
  }

  // 檢查是否夾帶二進位 Null Byte
  const scanLen = Math.min(buffer.byteLength, 8192);
  for (let i = 0; i < scanLen; i += 1) {
    if (buffer[i] === 0x00) {
      throw new AppError(
        'INVALID_STATEMENT_FORMAT',
        '偵測到非純文字二進位內容，請上傳標準網銀 CSV 檔案。',
      );
    }
  }
}

/**
 * 將上傳之 CSV 位元組陣列於純記憶體中解碼為文字（優先 UTF-8，失敗時自動嘗試 Big5）
 */
export function decodeStatementBytesInMemory(buffer: Uint8Array): string {
  assertSafePlainTextBuffer(buffer);

  try {
    const utf8Decoder = new TextDecoder('utf-8', { fatal: true });
    return utf8Decoder.decode(buffer).replace(/^\uFEFF/, '');
  } catch {
    try {
      const big5Decoder = new TextDecoder('big5', { fatal: false });
      return big5Decoder.decode(buffer).replace(/^\uFEFF/, '');
    } catch {
      throw new AppError(
        'INVALID_STATEMENT_FORMAT',
        '無法辨識檔案編碼，請將網銀明細存為 UTF-8 或 Big5 格式之 CSV 後重試。',
      );
    }
  }
}

/**
 * 正規化日期格式（支援 YYYY/MM/DD、YYYY-MM-DD、YYYYMMDD 與民國年 YYY/MM/DD）
 */
function extractNormalizedDate(line: string, fallbackDate: string): string {
  // 西元年 2026/12/04 或 2026-12-04
  const isoMatch = line.match(/\b(20\d{2})[/-](\d{1,2})[/-](\d{1,2})\b/);
  if (isoMatch) {
    const y = isoMatch[1];
    const m = (isoMatch[2] ?? '01').padStart(2, '0');
    const d = (isoMatch[3] ?? '01').padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  // 緊湊西元年 20261204
  const compactMatch = line.match(/\b(20\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\b/);
  if (compactMatch) {
    return `${compactMatch[1]}-${compactMatch[2]}-${compactMatch[3]}`;
  }

  // 台灣民國年 115/12/04
  const rocMatch = line.match(/\b(1[0-4]\d)[/-](\d{1,2})[/-](\d{1,2})\b/);
  if (rocMatch) {
    const y = Number.parseInt(rocMatch[1] ?? '115', 10) + 1911;
    const m = (rocMatch[2] ?? '01').padStart(2, '0');
    const d = (rocMatch[3] ?? '01').padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  return fallbackDate;
}

/**
 * 簡易解析單行 CSV 欄位（處理引號包覆含逗號之金額如 "1,250"）
 */
function splitStatementCells(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i] ?? '';
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (!inQuotes && (ch === ',' || ch === '\t')) {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());

  if (cells.length === 1) {
    return line
      .split(/\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  }
  return cells;
}

/**
 * 從單行網銀文字或 CSV 列中提取「末五碼」與「新台幣金額」
 * 僅回傳末五碼，絕不保留完整銀行帳號。
 */
function parseSingleStatementLine(line: string, fallbackDate: string): ParsedBankEntry | null {
  const trimmed = line.trim();
  if (trimmed.length < 5) {
    return null;
  }

  // 忽略明顯的表頭列
  if (/^(日期|交易日期|date|時間|摘要)/i.test(trimmed) && !/\d{5}/.test(trimmed)) {
    return null;
  }

  const txDate = extractNormalizedDate(trimmed, fallbackDate);
  const cells = splitStatementCells(trimmed);

  let accountLast5: string | null = null;
  let amountTwd: number | null = null;

  // 第一輪：優先識別明確標示末五碼或長帳號之欄位，並即時截取末 5 碼
  for (const cell of cells) {
    const clean = cell.replaceAll('"', '').trim();
    if (!clean) {
      continue;
    }

    // 跳過日期欄位
    if (/^(20\d{2}|1[0-4]\d)[/-]\d{1,2}[/-]\d{1,2}$/.test(clean)) {
      continue;
    }
    if (/^20\d{6}$/.test(clean)) {
      continue;
    }

    // 明確「末五碼」關鍵字或純 5 位數字（不含千分位逗號與幣別符號）
    const explicitLast5 = clean.match(/(?:末五碼|帳號|後五碼|轉出帳號)[:：\s]*(\d{5,16})/);
    if (explicitLast5?.[1]) {
      accountLast5 = explicitLast5[1].slice(-5);
      continue;
    }

    // 10-16 位純數字銀行帳號：立即只擷取末 5 碼並丟棄完整帳號
    if (/^\d{10,16}$/.test(clean) && !accountLast5) {
      accountLast5 = clean.slice(-5);
      continue;
    }

    // 帶幣別符號或千分位逗號或正號之金額
    const currencyMatch = clean.match(/^(?:\+|NT\$|\$|TWD\s*)?(\d{1,3}(?:,\d{3})+|\d{1,7})(?:\.00)?$/i);
    if (currencyMatch?.[1]) {
      const hasCurrencyHint = /[,+$]|NT|TWD|\.00/i.test(clean);
      const numericVal = Number.parseInt(currencyMatch[1].replaceAll(',', ''), 10);

      if (hasCurrencyHint && numericVal > 0 && numericVal <= 9_999_999) {
        if (amountTwd === null) {
          amountTwd = numericVal;
        }
        continue;
      }

      // 純 5 位數字（如 12345）：若尚未取得末五碼且看起來以 0 開頭或緊跟在金額後
      if (/^\d{5}$/.test(clean)) {
        if (clean.startsWith('0') && !accountLast5) {
          accountLast5 = clean;
          continue;
        }
        if (amountTwd !== null && !accountLast5) {
          accountLast5 = clean;
          continue;
        }
        if (!accountLast5) {
          accountLast5 = clean;
          continue;
        }
      }

      if (numericVal > 0 && numericVal <= 9_999_999 && amountTwd === null) {
        amountTwd = numericVal;
      }
    }
  }

  // 第二輪 Fallback：若單行以自由文字混合（如「12/04 轉帳入帳 $1,250 帳號末五碼 54321」）
  if (!accountLast5) {
    const longAcctMatch = trimmed.match(/\b\d{10,16}\b/);
    if (longAcctMatch?.[0]) {
      accountLast5 = longAcctMatch[0].slice(-5);
    } else {
      const fiveDigitMatches = trimmed.match(/(?<!\d)\d{5}(?!\d)/g);
      if (fiveDigitMatches && fiveDigitMatches.length > 0) {
        accountLast5 = fiveDigitMatches[fiveDigitMatches.length - 1] ?? null;
      }
    }
  }

  if (amountTwd === null) {
    const moneyMatch = trimmed.match(/(?:NT\$|\$|\+)\s*(\d{1,3}(?:,\d{3})*|\d{2,7})/i);
    if (moneyMatch?.[1]) {
      amountTwd = Number.parseInt(moneyMatch[1].replaceAll(',', ''), 10);
    }
  }

  if (!accountLast5 || !/^\d{5}$/.test(accountLast5) || amountTwd === null || amountTwd <= 0) {
    return null;
  }

  return {
    txDate,
    amountTwd,
    accountLast5,
  };
}

/**
 * 純記憶體解析網銀明細純文字或 CSV 文字
 */
export function parseBankStatementInMemory(rawStatementText: string): ParsedBankEntry[] {
  const lines = rawStatementText.split(/\r?\n/);
  const fallbackDate = new Date().toISOString().slice(0, 10);
  const entries: ParsedBankEntry[] = [];

  for (const line of lines) {
    const parsed = parseSingleStatementLine(line, fallbackDate);
    if (parsed) {
      entries.push(parsed);
    }
  }

  if (entries.length === 0) {
    throw new AppError(
      'INVALID_STATEMENT_FORMAT',
      '無法從網銀明細中解析出任何有效入帳紀錄（需包含轉帳金額與帳號末五碼）。',
    );
  }

  return entries;
}

/**
 * 產生親切且可直接貼上 LINE 的繁體中文一鍵催款提醒文案
 */
export function buildPaymentReminderText(params: {
  buyerNickname: string;
  campaignTitle: string;
  orderNumber: string;
  totalAmountTwd: number;
  isOverdue48h: boolean;
}): string {
  const urgency = params.isOverdue48h
    ? '溫馨提醒您，這筆訂單已成立超過 48 小時囉，再麻煩撥冗完成轉帳以免影響出貨排程！'
    : '提醒您記得完成轉帳，並於訂單查詢頁填寫匯款帳號末五碼以便為您快速核對喔！';

  return `哈囉 ${params.buyerNickname} 您好～感謝您參加「${params.campaignTitle}」開團！您的訂單編號 ${params.orderNumber} 應付金額為 NT$${params.totalAmountTwd.toLocaleString('en-US')}。${urgency}`;
}

export interface ReconcilableOrderRecord {
  id: string;
  orderNumber: string;
  buyerNickname: string;
  totalAmountTwd: number;
  status: string;
  discrepancyNote: string | null;
  createdAt: Date;
  paymentReport: {
    accountLast5: string;
    reportedAmountTwd: number;
    transferDate: Date;
  } | null;
}

/**
 * 執行三態智慧比對（精準吻合 MATCHED / 異常待查 DISCREPANCY / 尚未匯款 PENDING_PAYMENT）
 */
export function executeThreeStateReconcile(
  orders: ReconcilableOrderRecord[],
  bankEntries: ParsedBankEntry[],
  campaignTitle: string,
): ReconcileMatchResponse {
  const matched: ReconcileMatchedItem[] = [];
  const discrepancy: ReconcileDiscrepancyItem[] = [];
  const pendingPayment: ReconcilePendingItem[] = [];

  const nowMs = Date.now();
  const fortyEightHoursMs = 48 * 60 * 60 * 1000;

  // 統計同一末五碼在待核對訂單中出現的次數（偵測撞碼 DUPLICATE_LAST5）
  const orderCountByLast5 = new Map<string, number>();
  for (const order of orders) {
    const last5 = order.paymentReport?.accountLast5;
    if (last5) {
      orderCountByLast5.set(last5, (orderCountByLast5.get(last5) ?? 0) + 1);
    }
  }

  // 依末五碼建立網銀入帳索引（純記憶體）
  const bankByLast5 = new Map<string, ParsedBankEntry[]>();
  for (const entry of bankEntries) {
    const list = bankByLast5.get(entry.accountLast5);
    if (list) {
      list.push(entry);
    } else {
      bankByLast5.set(entry.accountLast5, [entry]);
    }
  }

  // 追蹤已被一對一精準配對使用的網銀紀錄索引
  const usedBankEntrySet = new Set<ParsedBankEntry>();

  for (const order of orders) {
    // 尚未回報末五碼者歸類為尚未匯款
    if (!order.paymentReport) {
      const isOverdue48h = nowMs - order.createdAt.getTime() >= fortyEightHoursMs;
      pendingPayment.push({
        orderId: order.id,
        orderNumber: order.orderNumber,
        buyerNickname: order.buyerNickname,
        totalAmountTwd: order.totalAmountTwd,
        createdAt: order.createdAt.toISOString(),
        isOverdue48h,
        reminderText: buildPaymentReminderText({
          buyerNickname: order.buyerNickname,
          campaignTitle,
          orderNumber: order.orderNumber,
          totalAmountTwd: order.totalAmountTwd,
          isOverdue48h,
        }),
      });
      continue;
    }

    const report = order.paymentReport;
    const last5 = report.accountLast5;
    const candidates = (bankByLast5.get(last5) ?? []).filter((e) => !usedBankEntrySet.has(e));

    // 1. 網銀明細查無此末五碼
    if (candidates.length === 0) {
      discrepancy.push({
        orderId: order.id,
        orderNumber: order.orderNumber,
        buyerNickname: order.buyerNickname,
        accountLast5: last5,
        expectedAmountTwd: order.totalAmountTwd,
        reportedAmountTwd: report.reportedAmountTwd,
        bankAmountTwd: null,
        diffTwd: null,
        reasonCode: 'TX_NOT_FOUND',
        discrepancyNote: order.discrepancyNote ?? '網銀明細中查無此末五碼之入帳紀錄',
      });
      continue;
    }

    // 2. 多筆訂單撞末五碼（DUPLICATE_LAST5）
    const duplicateOrdersCount = orderCountByLast5.get(last5) ?? 1;
    if (duplicateOrdersCount > 1) {
      const firstBank = candidates[0] ?? null;
      discrepancy.push({
        orderId: order.id,
        orderNumber: order.orderNumber,
        buyerNickname: order.buyerNickname,
        accountLast5: last5,
        expectedAmountTwd: order.totalAmountTwd,
        reportedAmountTwd: report.reportedAmountTwd,
        bankAmountTwd: firstBank ? firstBank.amountTwd : null,
        diffTwd: firstBank ? firstBank.amountTwd - order.totalAmountTwd : null,
        reasonCode: 'DUPLICATE_LAST5',
        discrepancyNote:
          order.discrepancyNote ?? `共有 ${duplicateOrdersCount} 筆訂單回報相同末五碼 ${last5}，請人工核對`,
      });
      continue;
    }

    // 3. 嘗試尋找金額完全吻合之唯一網銀紀錄
    const exactMatch = candidates.find(
      (entry) =>
        entry.amountTwd === order.totalAmountTwd &&
        report.reportedAmountTwd === order.totalAmountTwd,
    );

    if (exactMatch) {
      usedBankEntrySet.add(exactMatch);
      matched.push({
        orderId: order.id,
        orderNumber: order.orderNumber,
        buyerNickname: order.buyerNickname,
        accountLast5: last5,
        expectedAmountTwd: order.totalAmountTwd,
        matchedAmountTwd: exactMatch.amountTwd,
        transferDate: exactMatch.txDate,
      });
      continue;
    }

    // 4. 金額不符（AMOUNT_MISMATCH）
    const bankSample = candidates[0] ?? null;
    const bankAmount = bankSample ? bankSample.amountTwd : null;
    const diffTwd =
      bankAmount !== null
        ? bankAmount - order.totalAmountTwd
        : report.reportedAmountTwd - order.totalAmountTwd;

    discrepancy.push({
      orderId: order.id,
      orderNumber: order.orderNumber,
      buyerNickname: order.buyerNickname,
      accountLast5: last5,
      expectedAmountTwd: order.totalAmountTwd,
      reportedAmountTwd: report.reportedAmountTwd,
      bankAmountTwd: bankAmount,
      diffTwd,
      reasonCode: 'AMOUNT_MISMATCH',
      discrepancyNote:
        order.discrepancyNote ??
        `應收 NT$${order.totalAmountTwd}，實際核對差額 ${diffTwd >= 0 ? `+${diffTwd}` : `${diffTwd}`} 元`,
    });
  }

  return {
    matched,
    discrepancy,
    pendingPayment,
  };
}
