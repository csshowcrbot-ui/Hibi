import pino, { type Logger } from 'pino';

/**
 * 全域敏感欄位遮罩清單（對齊 docs/SDD_SECURITY.md §8.3）
 * 強制屏蔽所有密碼、權杖、買家 PII、聯絡信箱、銀行帳號與原始對帳／聊天文本。
 */
const SENSITIVE_FIELD_NAMES = [
  'password',
  'currentPassword',
  'newPassword',
  'passwordHash',
  'token',
  'accessToken',
  'refreshToken',
  'orderToken',
  'authorization',
  'cookie',
  'buyerName',
  'buyerPhone',
  'buyerAddress',
  'deliveryInfo',
  'email',
  'bankAccount',
  'rawStatementText',
  'rawChatText',
] as const;

const VALID_LOG_LEVELS = new Set(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']);

/**
 * 產生覆蓋頂層與常見巢狀深度（1 至 3 層）的 Pino redact 路徑清單
 */
export const LOGGER_REDACT_PATHS: string[] = [
  ...SENSITIVE_FIELD_NAMES,
  ...SENSITIVE_FIELD_NAMES.map((field) => `*.${field}`),
  ...SENSITIVE_FIELD_NAMES.map((field) => `*.*.${field}`),
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
];

let rootLogger: Logger | null = null;

function resolveLogLevel(): string {
  const raw = process.env.LOG_LEVEL;
  if (raw && VALID_LOG_LEVELS.has(raw)) {
    return raw;
  }
  return process.env.NODE_ENV === 'test' ? 'silent' : 'info';
}

/**
 * 取得全域 Pino 結構化日誌實例
 * 獨立於 getEnv() 以避免 Next.js 建置期（Collecting page data）過早觸發執行期機密驗證。
 */
export function getLogger(): Logger {
  if (rootLogger) {
    return rootLogger;
  }

  rootLogger = pino({
    level: resolveLogLevel(),
    base: {
      service: 'hibi-api',
      env: process.env.NODE_ENV ?? 'development',
    },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: LOGGER_REDACT_PATHS,
      remove: false,
      censor: '[REDACTED]',
    },
  });

  return rootLogger;
}

/**
 * 預設匯出之單例 Logger（延遲初始化以支援測試環境動態切換環境變數）
 */
export const logger: Logger = getLogger();

/**
 * 建立綁定 requestId 與選用內容的請求級子日誌器
 */
export function createRequestLogger(
  requestId: string,
  bindings?: Record<string, unknown>,
): Logger {
  return getLogger().child({
    requestId,
    ...bindings,
  });
}
