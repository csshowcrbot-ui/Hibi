/**
 * 前端共用格式化、驗證與安全純文字工具
 * 嚴禁使用 dangerouslySetInnerHTML，嚴禁允許 javascript: 或 data: 連結。
 */

export function formatTwd(amount: number): string {
  return `NT$ ${Math.round(amount).toLocaleString('zh-TW')}`;
}

export function formatUsd(amount: number): string {
  return `US$ ${amount.toFixed(2)}`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('zh-TW', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('zh-TW', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}

export function formatCountdown(closesAt: string | null | undefined): string | null {
  if (!closesAt) return null;
  const target = new Date(closesAt).getTime();
  if (Number.isNaN(target)) return null;
  const diffMs = target - Date.now();
  if (diffMs <= 0) return '已達結單時間';
  const totalMinutes = Math.floor(diffMs / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `距離結單還剩 ${days} 天 ${hours} 小時`;
  if (hours > 0) return `距離結單還剩 ${hours} 小時 ${minutes} 分`;
  return `距離結單還剩 ${Math.max(1, minutes)} 分鐘`;
}

export function getTodayIsoDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * 僅擷取合法的 https:// 連結（嚴格排除 http / javascript / data 協議）
 */
export function extractSafeHttpsUrls(text: string | null | undefined): string[] {
  if (!text) return [];
  const matches = text.match(/https:\/\/[^\s<>"{}|\\^`[\]]+/g) ?? [];
  const unique: string[] = [];
  for (const raw of matches) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'https:' && !unique.includes(parsed.toString())) {
        unique.push(parsed.toString());
      }
    } catch {
      // 忽略無效 URL
    }
  }
  return unique;
}

/**
 * 密碼強度四項即時檢核（對齊 SDD_SECURITY.md §1.1：≥12 字元含大小寫、數字、特殊符號）
 */
export interface PasswordStrengthResult {
  minLength: boolean;
  hasUpper: boolean;
  hasLower: boolean;
  hasDigit: boolean;
  hasSymbol: boolean;
  isValid: boolean;
}

export function checkPasswordStrength(password: string): PasswordStrengthResult {
  const minLength = password.length >= 12;
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasDigit = /\d/.test(password);
  const hasSymbol = /[^A-Za-z0-9]/.test(password);
  return {
    minLength,
    hasUpper,
    hasLower,
    hasDigit,
    hasSymbol,
    isValid: minLength && hasUpper && hasLower && hasDigit && hasSymbol,
  };
}

/**
 * 台灣手機號碼正規化與檢核（^09\d{8}$）
 */
export function normalizeTwPhone(raw: string): string {
  return raw.replace(/[\s-]/g, '');
}

export function isValidTwPhone(raw: string): boolean {
  return /^09\d{8}$/.test(normalizeTwPhone(raw));
}

/**
 * 嚴格 5 位半形數字（^\d{5}$）
 */
export function isValidAccountLast5(raw: string): boolean {
  return /^\d{5}$/.test(raw);
}

/**
 * 產生公開下單網址（客戶端使用目前 origin，SSR 降級為 https://hibi.tw）
 */
export function buildPublicCampaignUrl(slug: string): string {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://hibi.tw';
  return `${origin}/c/${encodeURIComponent(slug)}`;
}

export function buildPublicOrderUrl(orderToken: string): string {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://hibi.tw';
  return `${origin}/o/${encodeURIComponent(orderToken)}`;
}
