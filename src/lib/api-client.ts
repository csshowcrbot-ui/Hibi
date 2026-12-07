/**
 * Hibi 前端型別安全 API Client
 *
 * 資安紅線（嚴格對齊 docs/SDD_SECURITY.md 與 docs/SDD_UI.md）：
 * 1. Access Token 僅存於模組記憶體變數（In-Memory），嚴禁寫入 localStorage / sessionStorage / 非 HttpOnly Cookie。
 * 2. Refresh Token 由後端透過 HttpOnly; Secure; SameSite=Strict Cookie 管理，前端以 credentials: 'include' 傳送。
 * 3. 遇到 401 時自動以 single-flight 方式靜默呼叫 /api/v1/auth/refresh 一次並重試原請求。
 * 4. 關鍵寫入端點自動帶入 UUIDv4 格式 Idempotency-Key 防重複提交。
 * 5. 嚴禁於 console.log / console.error 列印任何 PII、Token 或網銀明細。
 */

import type {
  AdminAdjustMemberQuotaRequest,
  AdminAdjustMemberQuotaResponse,
  AdminFinopsOverviewResponse,
  AdminMembersListResponse,
  AdminMembersQueryParams,
  AdminUnthrottleMemberRequest,
  AdminUnthrottleMemberResponse,
  AdminVerifyMemberEmailRequest,
  AdminVerifyMemberEmailResponse,
  AiCopywritingRequest,
  AiCopywritingResponse,
  AiCsReplyRequest,
  AiCsReplyResponse,
  AiHistoryResponse,
  AnonymizeCampaignPiiRequest,
  AnonymizeCampaignPiiResponse,
  ApiErrorCode,
  ApiErrorDetail,
  ApiErrorResponse,
  ApiResponseMeta,
  ApiSuccessResponse,
  BatchCreateOrdersRequest,
  BatchCreateOrdersResponse,
  BillingOverviewResponse,
  CampaignDetailResponse,
  CampaignListResponse,
  CampaignOrdersResponse,
  CampaignStatus,
  ChangePasswordRequest,
  ChangePasswordResponse,
  CheckoutStatusResponse,
  CreateCampaignRequest,
  CreateCheckoutRequest,
  CreateCheckoutResponse,
  CreatePublicOrderRequest,
  CreatePublicOrderResponse,
  DashboardSummaryResponse,
  LineParseRequest,
  LineParseResponse,
  LoginRequest,
  LoginResponse,
  OnboardingRequest,
  OnboardingResponse,
  OrderStatus,
  PublicCampaignResponse,
  PublicOrderDetailResponse,
  ReconcileConfirmRequest,
  ReconcileConfirmResponse,
  ReconcileMatchJsonRequest,
  ReconcileMatchResponse,
  RefreshTokenResponse,
  RegisterRequest,
  RegisterResponse,
  ResendVerificationResponse,
  SettingsResponse,
  SubmitPaymentReportRequest,
  SubmitPaymentReportResponse,
  ThrottleTenantRequest,
  ThrottleTenantResponse,
  UpdateAdminFinopsConfigRequest,
  UpdateAdminFinopsConfigResponse,
  UpdateAdminMemberStatusRequest,
  UpdateAdminMemberStatusResponse,
  UpdateCampaignRequest,
  UpdateOrderDiscrepancyRequest,
  UpdateOrderDiscrepancyResponse,
  UpdateSettingsRequest,
  UpdateSettingsResponse,
  VerifyEmailRequest,
  VerifyEmailResponse,
} from '@contracts/types/api';

// ============================================================================
// 記憶體 Access Token 管理（嚴禁落地至 localStorage / sessionStorage）
// ============================================================================

let inMemoryAccessToken: string | null = null;
let refreshInFlight: Promise<string | null> | null = null;
let unauthorizedListener: (() => void) | null = null;

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
}

export function clearAccessToken(): void {
  inMemoryAccessToken = null;
}

export function registerUnauthorizedListener(listener: (() => void) | null): void {
  unauthorizedListener = listener;
}

// ============================================================================
// 工具：UUIDv4 冪等鍵產生器
// ============================================================================

export function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// ============================================================================
// 統一 API 錯誤類別
// ============================================================================

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: ApiErrorCode | 'NETWORK_ERROR';
  public readonly requestId: string;
  public readonly details?: ApiErrorDetail;

  constructor(params: {
    status: number;
    code: ApiErrorCode | 'NETWORK_ERROR';
    message: string;
    requestId: string;
    details?: ApiErrorDetail;
  }) {
    super(params.message);
    this.name = 'ApiClientError';
    this.status = params.status;
    this.code = params.code;
    this.requestId = params.requestId;
    this.details = params.details;
  }
}

export function isApiClientError(err: unknown): err is ApiClientError {
  return err instanceof ApiClientError;
}

// ============================================================================
// 靜默 Refresh Token（Single-Flight 防併發重放觸發 RTR 吊銷）
// ============================================================================

export async function silentRefreshAccessToken(): Promise<string | null> {
  if (refreshInFlight) {
    return refreshInFlight;
  }

  refreshInFlight = (async () => {
    try {
      const response = await fetch('/api/v1/auth/refresh', {
        method: 'POST',
        credentials: 'include',
        headers: {
          Accept: 'application/json',
        },
      });

      if (!response.ok) {
        clearAccessToken();
        return null;
      }

      const payload = (await response.json()) as ApiSuccessResponse<RefreshTokenResponse>;
      if (payload?.data?.accessToken) {
        setAccessToken(payload.data.accessToken);
        return payload.data.accessToken;
      }
      clearAccessToken();
      return null;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

// ============================================================================
// 核心請求封裝
// ============================================================================

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  formData?: FormData;
  auth?: boolean;
  idempotent?: boolean;
  idempotencyKey?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

interface RequestResult<TData> {
  data: TData;
  meta: ApiResponseMeta;
}

async function parseErrorResponse(response: Response): Promise<ApiClientError> {
  try {
    const json = (await response.json()) as Partial<ApiErrorResponse>;
    if (json?.error?.code && json?.error?.message) {
      return new ApiClientError({
        status: response.status,
        code: json.error.code,
        message: json.error.message,
        requestId: json.error.requestId ?? '',
        details: json.error.details,
      });
    }
  } catch {
    // 非 JSON 錯誤回應時採用預設錯誤訊息
  }

  return new ApiClientError({
    status: response.status,
    code: response.status === 401 ? 'UNAUTHORIZED' : 'INTERNAL_SERVER_ERROR',
    message:
      response.status === 504
        ? 'AI 回應逾時或暫時忙碌，本次失敗未扣除您的任何配額，請點擊重試。'
        : '系統暫時無法處理您的請求，請稍後再試。',
    requestId: '',
  });
}

async function rawRequest<TData>(
  path: string,
  options: RequestOptions = {},
  isRetry = false,
): Promise<RequestResult<TData>> {
  const {
    method = 'GET',
    body,
    formData,
    auth = true,
    idempotent = false,
    idempotencyKey,
    timeoutMs,
    signal,
  } = options;

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (body !== undefined && !formData) {
    headers['Content-Type'] = 'application/json';
  }

  if (auth && inMemoryAccessToken) {
    headers['Authorization'] = `Bearer ${inMemoryAccessToken}`;
  }

  if (idempotent) {
    headers['Idempotency-Key'] = idempotencyKey ?? generateIdempotencyKey();
  }

  const controller = new AbortController();
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      controller.abort();
    } else {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  }

  if (timeoutMs && timeoutMs > 0) {
    timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  }

  try {
    const response = await fetch(path, {
      method,
      headers,
      credentials: auth ? 'include' : 'same-origin',
      body: formData ? formData : body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });

    if (response.status === 401 && auth && !isRetry && !path.startsWith('/api/v1/auth/')) {
      const refreshedToken = await silentRefreshAccessToken();
      if (refreshedToken) {
        return rawRequest<TData>(path, options, true);
      }
      if (unauthorizedListener) {
        unauthorizedListener();
      }
      throw await parseErrorResponse(response);
    }

    if (!response.ok) {
      throw await parseErrorResponse(response);
    }

    if (response.status === 204) {
      return {
        data: undefined as TData,
        meta: { requestId: '' },
      };
    }

    const payload = (await response.json()) as ApiSuccessResponse<TData>;
    return {
      data: payload.data,
      meta: payload.meta,
    };
  } catch (err) {
    if (isApiClientError(err)) {
      throw err;
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiClientError({
        status: 504,
        code: 'AI_TIMEOUT_NO_CHARGE',
        message: '請求逾時，系統未扣除您的任何配額，請稍後再試。',
        requestId: '',
      });
    }
    throw new ApiClientError({
      status: 0,
      code: 'NETWORK_ERROR',
      message: '目前無法連線至伺服器，請檢查網路連線後重試。',
      requestId: '',
    });
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
    if (signal) {
      signal.removeEventListener('abort', onAbort);
    }
  }
}

// ============================================================================
// Group A–H 具名 API 方法（100% 對齊 contracts/openapi.yaml）
// ============================================================================

export const apiClient = {
  // ---------------- Group A：認證與引導 ----------------
  auth: {
    register(body: RegisterRequest): Promise<RequestResult<RegisterResponse>> {
      return rawRequest<RegisterResponse>('/api/v1/auth/register', {
        method: 'POST',
        body,
        auth: false,
      });
    },
    async login(body: LoginRequest): Promise<RequestResult<LoginResponse>> {
      const result = await rawRequest<LoginResponse>('/api/v1/auth/login', {
        method: 'POST',
        body,
        auth: true,
      });
      setAccessToken(result.data.accessToken);
      return result;
    },
    async logout(): Promise<void> {
      try {
        await rawRequest<void>('/api/v1/auth/logout', {
          method: 'POST',
          auth: true,
        });
      } finally {
        clearAccessToken();
      }
    },
    verifyEmail(body: VerifyEmailRequest): Promise<RequestResult<VerifyEmailResponse>> {
      return rawRequest<VerifyEmailResponse>('/api/v1/auth/verify-email', {
        method: 'POST',
        body,
        auth: false,
      });
    },
    resendVerification(): Promise<RequestResult<ResendVerificationResponse>> {
      return rawRequest<ResendVerificationResponse>('/api/v1/auth/resend-verification', {
        method: 'POST',
        auth: true,
      });
    },
    completeOnboarding(body: OnboardingRequest): Promise<RequestResult<OnboardingResponse>> {
      return rawRequest<OnboardingResponse>('/api/v1/onboarding', {
        method: 'POST',
        body,
        auth: true,
      });
    },
  },

  // ---------------- Group B：工作台總覽與商家設定 ----------------
  dashboard: {
    getSummary(): Promise<RequestResult<DashboardSummaryResponse>> {
      return rawRequest<DashboardSummaryResponse>('/api/v1/dashboard/summary', {
        method: 'GET',
        auth: true,
      });
    },
  },

  settings: {
    get(): Promise<RequestResult<SettingsResponse>> {
      return rawRequest<SettingsResponse>('/api/v1/settings', {
        method: 'GET',
        auth: true,
      });
    },
    update(body: UpdateSettingsRequest): Promise<RequestResult<UpdateSettingsResponse>> {
      return rawRequest<UpdateSettingsResponse>('/api/v1/settings', {
        method: 'PATCH',
        body,
        auth: true,
      });
    },
    changePassword(body: ChangePasswordRequest): Promise<RequestResult<ChangePasswordResponse>> {
      return rawRequest<ChangePasswordResponse>('/api/v1/settings/change-password', {
        method: 'POST',
        body,
        auth: true,
      });
    },
    anonymizeCampaignPii(
      campaignId: string,
      body: AnonymizeCampaignPiiRequest,
    ): Promise<RequestResult<AnonymizeCampaignPiiResponse>> {
      return rawRequest<AnonymizeCampaignPiiResponse>(
        `/api/v1/privacy/campaigns/${encodeURIComponent(campaignId)}/anonymize`,
        {
          method: 'POST',
          body,
          auth: true,
        },
      );
    },
  },

  // ---------------- Group C：開團活動管理 ----------------
  campaigns: {
    list(params?: {
      status?: CampaignStatus;
      page?: number;
      pageSize?: number;
    }): Promise<RequestResult<CampaignListResponse>> {
      const search = new URLSearchParams();
      if (params?.status) search.set('status', params.status);
      if (params?.page) search.set('page', String(params.page));
      if (params?.pageSize) search.set('pageSize', String(params.pageSize));
      const qs = search.toString();
      return rawRequest<CampaignListResponse>(`/api/v1/campaigns${qs ? `?${qs}` : ''}`, {
        method: 'GET',
        auth: true,
      });
    },
    create(
      body: CreateCampaignRequest,
      idempotencyKey?: string,
    ): Promise<RequestResult<CampaignDetailResponse>> {
      return rawRequest<CampaignDetailResponse>('/api/v1/campaigns', {
        method: 'POST',
        body,
        auth: true,
        idempotent: true,
        idempotencyKey,
      });
    },
    get(campaignId: string): Promise<RequestResult<CampaignDetailResponse>> {
      return rawRequest<CampaignDetailResponse>(
        `/api/v1/campaigns/${encodeURIComponent(campaignId)}`,
        {
          method: 'GET',
          auth: true,
        },
      );
    },
    update(
      campaignId: string,
      body: UpdateCampaignRequest,
    ): Promise<RequestResult<CampaignDetailResponse>> {
      return rawRequest<CampaignDetailResponse>(
        `/api/v1/campaigns/${encodeURIComponent(campaignId)}`,
        {
          method: 'PATCH',
          body,
          auth: true,
        },
      );
    },
    listOrders(
      campaignId: string,
      params?: {
        status?: OrderStatus;
        q?: string;
        page?: number;
        pageSize?: number;
      },
    ): Promise<RequestResult<CampaignOrdersResponse>> {
      const search = new URLSearchParams();
      if (params?.status) search.set('status', params.status);
      if (params?.q) search.set('q', params.q);
      if (params?.page) search.set('page', String(params.page));
      if (params?.pageSize) search.set('pageSize', String(params.pageSize));
      const qs = search.toString();
      return rawRequest<CampaignOrdersResponse>(
        `/api/v1/campaigns/${encodeURIComponent(campaignId)}/orders${qs ? `?${qs}` : ''}`,
        {
          method: 'GET',
          auth: true,
        },
      );
    },
  },

  // ---------------- Group D：公開免登入開團下單與匯款回報 ----------------
  publicApi: {
    getCampaign(slug: string): Promise<RequestResult<PublicCampaignResponse>> {
      return rawRequest<PublicCampaignResponse>(
        `/api/v1/public/campaigns/${encodeURIComponent(slug)}`,
        {
          method: 'GET',
          auth: false,
        },
      );
    },
    createOrder(
      slug: string,
      body: CreatePublicOrderRequest,
      idempotencyKey?: string,
    ): Promise<RequestResult<CreatePublicOrderResponse>> {
      return rawRequest<CreatePublicOrderResponse>(
        `/api/v1/public/campaigns/${encodeURIComponent(slug)}/orders`,
        {
          method: 'POST',
          body,
          auth: false,
          idempotent: true,
          idempotencyKey,
        },
      );
    },
    getOrder(orderToken: string): Promise<RequestResult<PublicOrderDetailResponse>> {
      return rawRequest<PublicOrderDetailResponse>(
        `/api/v1/public/orders/${encodeURIComponent(orderToken)}`,
        {
          method: 'GET',
          auth: false,
        },
      );
    },
    submitPaymentReport(
      orderToken: string,
      body: SubmitPaymentReportRequest,
      idempotencyKey?: string,
    ): Promise<RequestResult<SubmitPaymentReportResponse>> {
      return rawRequest<SubmitPaymentReportResponse>(
        `/api/v1/public/orders/${encodeURIComponent(orderToken)}/payment-report`,
        {
          method: 'POST',
          body,
          auth: false,
          idempotent: true,
          idempotencyKey,
        },
      );
    },
  },

  // ---------------- Group E：AI 工作室與 LINE +1 喊單解析 ----------------
  ai: {
    generateCopywriting(
      body: AiCopywritingRequest,
      idempotencyKey?: string,
    ): Promise<RequestResult<AiCopywritingResponse>> {
      return rawRequest<AiCopywritingResponse>('/api/v1/ai/copywriting', {
        method: 'POST',
        body,
        auth: true,
        idempotent: true,
        idempotencyKey,
        timeoutMs: 28000,
      });
    },
    generateCsReply(
      body: AiCsReplyRequest,
      idempotencyKey?: string,
    ): Promise<RequestResult<AiCsReplyResponse>> {
      return rawRequest<AiCsReplyResponse>('/api/v1/ai/cs-reply', {
        method: 'POST',
        body,
        auth: true,
        idempotent: true,
        idempotencyKey,
        timeoutMs: 28000,
      });
    },
    getHistory(limit = 30): Promise<RequestResult<AiHistoryResponse>> {
      return rawRequest<AiHistoryResponse>(`/api/v1/ai/history?limit=${limit}`, {
        method: 'GET',
        auth: true,
      });
    },
    parseLineChat(
      campaignId: string,
      body: LineParseRequest,
      idempotencyKey?: string,
    ): Promise<RequestResult<LineParseResponse>> {
      return rawRequest<LineParseResponse>(
        `/api/v1/campaigns/${encodeURIComponent(campaignId)}/parse-line`,
        {
          method: 'POST',
          body,
          auth: true,
          idempotent: true,
          idempotencyKey,
          timeoutMs: 28000,
        },
      );
    },
    batchCreateOrders(
      campaignId: string,
      body: BatchCreateOrdersRequest,
      idempotencyKey?: string,
    ): Promise<RequestResult<BatchCreateOrdersResponse>> {
      return rawRequest<BatchCreateOrdersResponse>(
        `/api/v1/campaigns/${encodeURIComponent(campaignId)}/orders/batch`,
        {
          method: 'POST',
          body,
          auth: true,
          idempotent: true,
          idempotencyKey,
        },
      );
    },
  },

  // ---------------- Group F：末五碼智慧對帳與一鍵催款 ----------------
  reconcile: {
    matchText(
      campaignId: string,
      body: ReconcileMatchJsonRequest,
    ): Promise<RequestResult<ReconcileMatchResponse>> {
      return rawRequest<ReconcileMatchResponse>(
        `/api/v1/campaigns/${encodeURIComponent(campaignId)}/reconcile/match`,
        {
          method: 'POST',
          body,
          auth: true,
        },
      );
    },
    matchCsvFile(campaignId: string, file: File): Promise<RequestResult<ReconcileMatchResponse>> {
      const formData = new FormData();
      formData.append('file', file);
      return rawRequest<ReconcileMatchResponse>(
        `/api/v1/campaigns/${encodeURIComponent(campaignId)}/reconcile/match`,
        {
          method: 'POST',
          formData,
          auth: true,
        },
      );
    },
    confirm(
      campaignId: string,
      body: ReconcileConfirmRequest,
      idempotencyKey?: string,
    ): Promise<RequestResult<ReconcileConfirmResponse>> {
      return rawRequest<ReconcileConfirmResponse>(
        `/api/v1/campaigns/${encodeURIComponent(campaignId)}/reconcile/confirm`,
        {
          method: 'POST',
          body,
          auth: true,
          idempotent: true,
          idempotencyKey,
        },
      );
    },
    markDiscrepancy(
      campaignId: string,
      orderId: string,
      body: UpdateOrderDiscrepancyRequest,
    ): Promise<RequestResult<UpdateOrderDiscrepancyResponse>> {
      return rawRequest<UpdateOrderDiscrepancyResponse>(
        `/api/v1/campaigns/${encodeURIComponent(campaignId)}/orders/${encodeURIComponent(orderId)}/discrepancy`,
        {
          method: 'PATCH',
          body,
          auth: true,
        },
      );
    },
  },

  // ---------------- Group G：訂閱計費與點數加值 ----------------
  billing: {
    getOverview(): Promise<RequestResult<BillingOverviewResponse>> {
      return rawRequest<BillingOverviewResponse>('/api/v1/billing/overview', {
        method: 'GET',
        auth: true,
      });
    },
    createCheckout(
      body: CreateCheckoutRequest,
      idempotencyKey?: string,
    ): Promise<RequestResult<CreateCheckoutResponse>> {
      return rawRequest<CreateCheckoutResponse>('/api/v1/billing/checkout', {
        method: 'POST',
        body,
        auth: true,
        idempotent: true,
        idempotencyKey,
      });
    },
    getCheckoutStatus(transactionId: string): Promise<RequestResult<CheckoutStatusResponse>> {
      return rawRequest<CheckoutStatusResponse>(
        `/api/v1/billing/checkout/${encodeURIComponent(transactionId)}/status`,
        {
          method: 'GET',
          auth: true,
        },
      );
    },
  },

  // ---------------- Group H：SYS_ADMIN 百萬償債毛利與 FinOps 監控台 ----------------
  adminFinops: {
    getOverview(): Promise<RequestResult<AdminFinopsOverviewResponse>> {
      return rawRequest<AdminFinopsOverviewResponse>('/api/v1/admin/finops/overview', {
        method: 'GET',
        auth: true,
      });
    },
    updateConfig(
      body: UpdateAdminFinopsConfigRequest,
    ): Promise<RequestResult<UpdateAdminFinopsConfigResponse>> {
      return rawRequest<UpdateAdminFinopsConfigResponse>('/api/v1/admin/finops/config', {
        method: 'PATCH',
        body,
        auth: true,
      });
    },
    throttleTenant(
      tenantId: string,
      body: ThrottleTenantRequest,
    ): Promise<RequestResult<ThrottleTenantResponse>> {
      return rawRequest<ThrottleTenantResponse>(
        `/api/v1/admin/finops/tenants/${encodeURIComponent(tenantId)}/throttle`,
        {
          method: 'POST',
          body,
          auth: true,
        },
      );
    },
  },

  // ---------------- Group I：SYS_ADMIN 會員狀態檢視與管理台 ----------------
  adminMembers: {
    list(params?: AdminMembersQueryParams): Promise<RequestResult<AdminMembersListResponse>> {
      const search = new URLSearchParams();
      if (params?.page !== undefined) search.set('page', String(params.page));
      if (params?.pageSize !== undefined) search.set('pageSize', String(params.pageSize));
      if (params?.q && params.q.trim().length > 0) search.set('q', params.q.trim());
      if (params?.role && params.role !== 'ALL') search.set('role', params.role);
      if (params?.planTier && params.planTier !== 'ALL') search.set('planTier', params.planTier);
      if (params?.status && params.status !== 'ALL') search.set('status', params.status);
      if (params?.emailVerified && params.emailVerified !== 'ALL') {
        search.set('emailVerified', params.emailVerified);
      }
      const qs = search.toString();
      return rawRequest<AdminMembersListResponse>(`/api/v1/admin/members${qs ? `?${qs}` : ''}`, {
        method: 'GET',
        auth: true,
      });
    },
    updateStatus(
      userId: string,
      body: UpdateAdminMemberStatusRequest,
    ): Promise<RequestResult<UpdateAdminMemberStatusResponse>> {
      return rawRequest<UpdateAdminMemberStatusResponse>(
        `/api/v1/admin/members/${encodeURIComponent(userId)}/status`,
        {
          method: 'PATCH',
          body,
          auth: true,
        },
      );
    },
    verifyEmail(
      userId: string,
      body: AdminVerifyMemberEmailRequest,
    ): Promise<RequestResult<AdminVerifyMemberEmailResponse>> {
      return rawRequest<AdminVerifyMemberEmailResponse>(
        `/api/v1/admin/members/${encodeURIComponent(userId)}/verify-email`,
        {
          method: 'POST',
          body,
          auth: true,
        },
      );
    },
    adjustQuota(
      tenantId: string,
      body: AdminAdjustMemberQuotaRequest,
    ): Promise<RequestResult<AdminAdjustMemberQuotaResponse>> {
      return rawRequest<AdminAdjustMemberQuotaResponse>(
        `/api/v1/admin/members/${encodeURIComponent(tenantId)}/quota`,
        {
          method: 'POST',
          body,
          auth: true,
        },
      );
    },
    unthrottle(
      tenantId: string,
      body: AdminUnthrottleMemberRequest,
    ): Promise<RequestResult<AdminUnthrottleMemberResponse>> {
      return rawRequest<AdminUnthrottleMemberResponse>(
        `/api/v1/admin/members/${encodeURIComponent(tenantId)}/unthrottle`,
        {
          method: 'POST',
          body,
          auth: true,
        },
      );
    },
  },
};
