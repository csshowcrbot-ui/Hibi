import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import type {
  ApiErrorCode,
  ApiErrorDetail,
  ApiErrorResponse,
  ApiSuccessResponse,
  PaginationMeta,
} from '@contracts/types/api';
import { createRequestLogger } from './logger';

/**
 * 全數 40 個 ApiErrorCode 與 HTTP Status Code 之完整映射表
 * TypeScript Record 型別確保與 contracts/types/api.ts 100% 同步，缺漏即編譯錯誤。
 */
export const API_ERROR_HTTP_STATUS: Record<ApiErrorCode, number> = {
  // 400 Bad Request
  VALIDATION_ERROR: 400,
  INVALID_LAST5: 400,
  CAMPAIGN_CLOSED: 400,
  CAMPAIGN_NOT_CLOSED: 400,
  VERIFY_TOKEN_EXPIRED: 400,
  INVALID_CURRENT_PASSWORD: 400,
  WEAK_PASSWORD: 400,
  INVALID_STATEMENT_FORMAT: 400,
  OVERRIDE_REASON_REQUIRED: 400,
  INVALID_SIGNATURE: 400,
  CONFIRM_KEYWORD_INVALID: 400,

  // 401 Unauthorized
  UNAUTHORIZED: 401,
  INVALID_CREDENTIALS: 401,
  TOKEN_INVALID_OR_REPLAYED: 401,

  // 402 Payment Required / Quota
  QUOTA_EXCEEDED: 402,
  CAMPAIGN_LIMIT_EXCEEDED: 402,

  // 403 Forbidden
  FORBIDDEN: 403,
  EMAIL_NOT_VERIFIED: 403,
  PLAN_UPGRADE_REQUIRED: 403,

  // 404 Not Found
  NOT_FOUND: 404,
  CAMPAIGN_NOT_FOUND: 404,
  ORDER_NOT_FOUND: 404,

  // 409 Conflict
  EMAIL_EXISTS: 409,
  SLUG_TAKEN: 409,
  OUT_OF_STOCK: 409,
  ORDER_ALREADY_PAID: 409,
  REVISION_LIMIT_EXCEEDED: 409,
  ORDER_STATUS_CONFLICT: 409,
  EARLY_BIRD_SOLD_OUT: 409,
  IDEMPOTENCY_IN_PROGRESS: 409,

  // 413 Payload Too Large
  PAYLOAD_TOO_LARGE: 413,

  // 429 Too Many Requests
  RATE_LIMITED: 429,
  ACCOUNT_LOCKED: 429,
  COOLDOWN_ACTIVE: 429,
  AI_CONCURRENT_LIMIT: 429,

  // 500 / 502 / 503 / 504
  INTERNAL_SERVER_ERROR: 500,
  PAYMENT_PROVIDER_ERROR: 502,
  FINOPS_FREE_PAUSED: 503,
  FINOPS_GLOBAL_PAUSED: 503,
  AI_TIMEOUT_NO_CHARGE: 504,
};

/**
 * 預設繁體中文使用者友善錯誤訊息
 */
const DEFAULT_ERROR_MESSAGES: Partial<Record<ApiErrorCode, string>> = {
  VALIDATION_ERROR: '輸入資料格式有誤，請檢查後重試。',
  INVALID_LAST5: '請輸入正確的 5 位半形數字匯款帳號末五碼。',
  UNAUTHORIZED: '請先登入後再進行操作。',
  INVALID_CREDENTIALS: '電子郵件或密碼不正確。',
  TOKEN_INVALID_OR_REPLAYED: '登入憑證無效或已失效，請重新登入。',
  FORBIDDEN: '您沒有權限執行此操作。',
  NOT_FOUND: '找不到指定的資源。',
  CAMPAIGN_NOT_FOUND: '找不到指定的開團活動。',
  ORDER_NOT_FOUND: '找不到指定的訂單。',
  RATE_LIMITED: '操作過於頻繁，請稍後再試。',
  INTERNAL_SERVER_ERROR: '系統發生未預期的錯誤，請稍後再試。',
};

/**
 * 系統統一業務與資安錯誤類別
 */
export class AppError extends Error {
  public readonly code: ApiErrorCode;
  public readonly statusCode: number;
  public readonly details?: ApiErrorDetail;

  constructor(
    code: ApiErrorCode,
    message?: string,
    options?: {
      details?: ApiErrorDetail;
      cause?: unknown;
    },
  ) {
    super(message ?? DEFAULT_ERROR_MESSAGES[code] ?? '操作失敗，請稍後再試。', {
      cause: options?.cause,
    });
    this.name = 'AppError';
    this.code = code;
    this.statusCode = API_ERROR_HTTP_STATUS[code];
    this.details = options?.details;
  }
}

/**
 * 產生單次請求追蹤編號（UUIDv4）
 */
export function generateRequestId(existingHeader?: string | null): string {
  if (existingHeader && existingHeader.trim().length > 0 && existingHeader.length <= 64) {
    return existingHeader.trim();
  }
  return crypto.randomUUID();
}

export interface JsonSuccessOptions {
  status?: number;
  requestId?: string;
  pagination?: PaginationMeta;
  headers?: HeadersInit;
}

/**
 * 建立符合契約規範的標準成功 JSON 回應（ApiSuccessResponse）
 */
export function jsonSuccess<TData>(
  data: TData,
  options: JsonSuccessOptions = {},
): NextResponse<ApiSuccessResponse<TData>> {
  const requestId = generateRequestId(options.requestId);
  const body: ApiSuccessResponse<TData> = {
    data,
    meta: {
      requestId,
      ...(options.pagination ? { pagination: options.pagination } : {}),
    },
  };

  const headers = new Headers(options.headers);
  headers.set('X-Request-Id', requestId);

  return NextResponse.json(body, {
    status: options.status ?? 200,
    headers,
  });
}

export interface JsonErrorOptions {
  requestId?: string;
  headers?: HeadersInit;
}

/**
 * 建立符合契約規範的標準錯誤 JSON 回應（ApiErrorResponse）
 * 資安紅線：永遠不向前端外洩 Stack Trace、SQL 語句或內部錯誤細節。
 */
export function jsonError(
  error: unknown,
  options: JsonErrorOptions = {},
): NextResponse<ApiErrorResponse> {
  const requestId = generateRequestId(options.requestId);
  const reqLogger = createRequestLogger(requestId);
  const headers = new Headers(options.headers);
  headers.set('X-Request-Id', requestId);

  if (error instanceof AppError) {
    if (error.statusCode >= 500) {
      reqLogger.error({ err: error, errorCode: error.code }, '處理請求時發生伺服器錯誤');
    } else {
      reqLogger.warn({ errorCode: error.code, statusCode: error.statusCode }, error.message);
    }

    const body: ApiErrorResponse = {
      error: {
        code: error.code,
        message: error.message,
        requestId,
        ...(error.details ? { details: error.details } : {}),
      },
    };
    return NextResponse.json(body, { status: error.statusCode, headers });
  }

  if (error instanceof ZodError) {
    const firstIssue = error.issues[0];
    const field = firstIssue && firstIssue.path.length > 0 ? firstIssue.path.join('.') : undefined;
    const reason = firstIssue?.message;
    reqLogger.warn({ errorCode: 'VALIDATION_ERROR', field }, '請求參數驗證失敗');

    const body: ApiErrorResponse = {
      error: {
        code: 'VALIDATION_ERROR',
        message: reason ?? DEFAULT_ERROR_MESSAGES.VALIDATION_ERROR ?? '輸入資料格式有誤。',
        requestId,
        details: {
          ...(field ? { field } : {}),
          ...(reason ? { reason } : {}),
        },
      },
    };
    return NextResponse.json(body, { status: 400, headers });
  }

  // 未預期例外：僅寫入內部日誌（含遮罩後之錯誤摘要以便平台純文字日誌排查），對外一律回傳安全通用訊息
  const errName = error instanceof Error ? error.name : typeof error;
  const rawErrMsg = error instanceof Error ? error.message : String(error);
  const safeErrSummary = rawErrMsg
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, 'postgresql://[REDACTED]')
    .replace(/\s+/g, ' ')
    .slice(0, 300);
  reqLogger.error(
    { err: error },
    `處理請求時發生未預期例外 [${errName}]: ${safeErrSummary}`,
  );
  const body: ApiErrorResponse = {
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: DEFAULT_ERROR_MESSAGES.INTERNAL_SERVER_ERROR ?? '系統發生未預期的錯誤，請稍後再試。',
      requestId,
    },
  };
  return NextResponse.json(body, { status: 500, headers });
}
