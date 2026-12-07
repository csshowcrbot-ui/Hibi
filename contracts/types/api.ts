/**
 * Hibi 前後端共用 API 凍結契約型別定義（v1.0.0-frozen）
 *
 * 最後更新：2026-12-04
 * 上游基準：docs/SDD_UI.md、docs/SDD_SYSTEM.md、docs/SDD_SECURITY.md、ADR.md
 * 規範：
 *   1. 本檔為唯一型別事實來源，嚴禁使用 `any`。
 *   2. 所有金額欄位統一以新台幣正整數（`Twd` 後綴）表示（詳見 ADR-005）。
 *   3. 嚴禁於任何 DTO 中新增完整銀行帳號、信用卡號或未遮罩買家敏感個資（公開端點）。
 */

// ============================================================================
// 1. 共用列舉與基礎型別（Enums & Primitives）
// ============================================================================

export type IsoDateTimeString = string; // RFC 3339 / ISO 8601 UTC (e.g. "2026-12-04T06:30:00.000Z")
export type IsoDateString = string; // YYYY-MM-DD (e.g. "2026-12-04")
export type UuidString = string;

export type UserRole = 'MERCHANT_OWNER' | 'MERCHANT_STAFF' | 'SYS_ADMIN';
export type AuditActorRole = UserRole | 'SYSTEM' | 'PUBLIC_BUYER';
export type AuditSeverity = 'INFO' | 'WARN' | 'CRITICAL';

export type PlanTier = 'FREE' | 'STARTER' | 'PRO';
export type BillingCycle = 'NONE' | 'MONTHLY' | 'YEARLY' | 'EARLY_BIRD';
export type SubscriptionStatus = 'ACTIVE' | 'PAST_DUE' | 'CANCELLED';
export type PaymentProvider = 'STRIPE' | 'ECPAY' | 'NEWEBPAY' | 'MANUAL_TRANSFER';
export type WebhookProvider = 'stripe' | 'ecpay' | 'newebpay';

export type BillingItemType =
  | 'STARTER_MONTHLY'
  | 'STARTER_YEARLY'
  | 'PRO_MONTHLY'
  | 'PRO_YEARLY'
  | 'EARLY_BIRD_YEARLY'
  | 'ADDON_200';

export type TransactionStatus = 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED';

export type CampaignStatus = 'DRAFT' | 'OPEN' | 'CLOSED';
export type OrderSource = 'ORDER_LINK' | 'LINE_AI_PARSE' | 'MANUAL';
export type OrderStatus = 'PENDING_PAYMENT' | 'REPORTED' | 'DISCREPANCY' | 'PAID' | 'CANCELLED';

export type AiFeatureType = 'COPYWRITING' | 'CS_REPLY' | 'LINE_PARSE';
export type AiChannel = 'LINE' | 'IG_FB' | 'SHOPEE';
export type AiTone = 'FRIENDLY' | 'PROFESSIONAL' | 'CONCISE';
export type AiConfidence = 'HIGH' | 'MEDIUM' | 'LOW';

export type FinopsKillSwitchMode = 'NORMAL' | 'PAUSE_FREE' | 'GLOBAL_PAUSE';

export type ReconcileDiscrepancyReason =
  | 'AMOUNT_MISMATCH'
  | 'DUPLICATE_LAST5'
  | 'TX_NOT_FOUND';

// ============================================================================
// 2. 全域錯誤碼與統一回應封包（Envelope & Error Codes）
// ============================================================================

export type ApiErrorCode =
  // 400 Bad Request
  | 'VALIDATION_ERROR'
  | 'INVALID_LAST5'
  | 'CAMPAIGN_CLOSED'
  | 'CAMPAIGN_NOT_CLOSED'
  | 'VERIFY_TOKEN_EXPIRED'
  | 'INVALID_CURRENT_PASSWORD'
  | 'WEAK_PASSWORD'
  | 'INVALID_STATEMENT_FORMAT'
  | 'OVERRIDE_REASON_REQUIRED'
  | 'INVALID_SIGNATURE'
  | 'CONFIRM_KEYWORD_INVALID'
  // 401 Unauthorized
  | 'UNAUTHORIZED'
  | 'INVALID_CREDENTIALS'
  | 'TOKEN_INVALID_OR_REPLAYED'
  // 402 Payment Required / Quota
  | 'QUOTA_EXCEEDED'
  | 'CAMPAIGN_LIMIT_EXCEEDED'
  // 403 Forbidden
  | 'FORBIDDEN'
  | 'EMAIL_NOT_VERIFIED'
  | 'PLAN_UPGRADE_REQUIRED'
  // 404 Not Found
  | 'NOT_FOUND'
  | 'CAMPAIGN_NOT_FOUND'
  | 'ORDER_NOT_FOUND'
  // 409 Conflict
  | 'EMAIL_EXISTS'
  | 'SLUG_TAKEN'
  | 'OUT_OF_STOCK'
  | 'ORDER_ALREADY_PAID'
  | 'REVISION_LIMIT_EXCEEDED'
  | 'ORDER_STATUS_CONFLICT'
  | 'EARLY_BIRD_SOLD_OUT'
  | 'IDEMPOTENCY_IN_PROGRESS'
  // 413 Payload Too Large
  | 'PAYLOAD_TOO_LARGE'
  // 429 Too Many Requests
  | 'RATE_LIMITED'
  | 'ACCOUNT_LOCKED'
  | 'COOLDOWN_ACTIVE'
  | 'AI_CONCURRENT_LIMIT'
  // 500 / 502 / 503 / 504
  | 'INTERNAL_SERVER_ERROR'
  | 'PAYMENT_PROVIDER_ERROR'
  | 'FINOPS_FREE_PAUSED'
  | 'FINOPS_GLOBAL_PAUSED'
  | 'AI_TIMEOUT_NO_CHARGE';

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
}

export interface ApiResponseMeta {
  requestId: string;
  pagination?: PaginationMeta;
}

export interface ApiSuccessResponse<TData> {
  data: TData;
  meta: ApiResponseMeta;
}

export interface ApiErrorDetail {
  field?: string;
  reason?: string;
  retryAfterSeconds?: number;
  savedHoursEstimate?: number;
  remainingStockByItemId?: Record<UuidString, number>;
}

export interface ApiErrorResponse {
  error: {
    code: ApiErrorCode;
    message: string;
    requestId: string;
    details?: ApiErrorDetail;
  };
}

// ============================================================================
// 3. 共用領域 DTO（Shared Domain DTOs）
// ============================================================================

export interface TenantProfileDto {
  id: UuidString;
  merchantName: string;
  contactHandle: string | null;
  paymentInstructions: string | null;
  defaultShippingFeeTwd: number;
  defaultFreeShippingTwd: number | null;
  hideBranding: boolean;
  onboardingCompletedAt: IsoDateTimeString | null;
}

export interface QuotaSummaryDto {
  planTier: PlanTier;
  aiUsed: number;
  aiLimit: number;
  planAiRemaining: number;
  addonCredits: number;
  activeCampaigns: number;
  campaignLimit: number;
  monthlyOrders: number;
  monthlyOrderLimit: number;
  periodResetAt: IsoDateTimeString | null;
}

export interface RemainingAiQuotaDto {
  plan: number;
  addon: number;
}

export interface CampaignItemDto {
  id: UuidString;
  name: string;
  priceTwd: number;
  variants: string[];
  stockLimit: number | null;
  stockUsed: number;
  remainingStock: number | null; // null 代表不限量
  sortOrder: number;
}

export interface PaymentReportDto {
  accountLast5: string; // 嚴格 5 位半形數字 ^\d{5}$
  reportedAmountTwd: number; // ADR-005 統一定案
  transferDate: IsoDateString;
  revisionCount: number;
  updatedAt: IsoDateTimeString;
}

export interface OrderItemSnapshotDto {
  id: UuidString;
  campaignItemId: UuidString;
  itemNameSnapshot: string;
  variant: string | null;
  unitPriceTwd: number;
  quantity: number;
  lineTotalTwd: number;
}

// ============================================================================
// 4. Group A：認證與引導（P01a–P01e）
// ============================================================================

export interface RegisterRequest {
  email: string;
  password: string; // >= 12 字元含大小寫、數字、特殊符號
  acceptedTerms: true;
  utmSource?: string;
  ref?: string;
}

export interface RegisterResponse {
  userId: UuidString;
  tenantId: UuidString;
  email: string;
  emailVerified: false;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface AuthenticatedUserDto {
  id: UuidString;
  role: UserRole;
  tenantId: UuidString | null;
  emailVerified: boolean;
  onboardingCompleted: boolean;
}

export interface LoginResponse {
  accessToken: string;
  expiresIn: 900;
  user: AuthenticatedUserDto;
}

export interface RefreshTokenResponse {
  accessToken: string;
  expiresIn: 900;
}

export interface VerifyEmailRequest {
  token: string;
}

export interface VerifyEmailResponse {
  emailVerified: true;
}

export interface ResendVerificationResponse {
  cooldownSeconds: number;
}

export interface OnboardingRequest {
  merchantName: string;
  contactHandle?: string | null;
  paymentInstructions?: string | null;
  defaultShippingFeeTwd?: number;
  defaultFreeShippingTwd?: number | null;
}

export interface OnboardingResponse {
  tenant: TenantProfileDto;
}

// ============================================================================
// 5. Group B：工作台總覽與商家設定（P02, P10）
// ============================================================================

export interface ActiveCampaignOverviewItem {
  id: UuidString;
  slug: string;
  title: string;
  status: CampaignStatus;
  closesAt: IsoDateTimeString | null;
  orderCount: number;
  pendingReconcileCount: number;
}

export interface DashboardSummaryResponse {
  summary: {
    totalOrders: number;
    estimatedRevenueTwd: number;
    reconciledRevenueTwd: number;
    pendingCollectionTwd: number;
  };
  quota: QuotaSummaryDto;
  subscriptionStatus: SubscriptionStatus;
  gracePeriodEndsAt: IsoDateTimeString | null;
  finopsMode: FinopsKillSwitchMode;
  activeCampaignList: ActiveCampaignOverviewItem[];
}

export interface ClosedCampaignCleanupItem {
  id: UuidString;
  title: string;
  closedAt: IsoDateTimeString;
  orderCount: number;
  piiAnonymizedAt: IsoDateTimeString | null;
}

export interface SettingsResponse {
  merchantName: string;
  contactHandle: string | null;
  paymentInstructions: string | null;
  defaultShippingFeeTwd: number;
  defaultFreeShippingTwd: number | null;
  hideBranding: boolean;
  canHideBranding: boolean;
  closedCampaignsForCleanup: ClosedCampaignCleanupItem[];
}

export interface UpdateSettingsRequest {
  merchantName?: string;
  contactHandle?: string | null;
  paymentInstructions?: string | null;
  defaultShippingFeeTwd?: number;
  defaultFreeShippingTwd?: number | null;
  hideBranding?: boolean;
}

export interface UpdateSettingsResponse {
  tenant: TenantProfileDto;
}

export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}

export interface ChangePasswordResponse {
  changed: true;
}

export interface AnonymizeCampaignPiiRequest {
  confirmKeyword: 'CONFIRM';
}

export interface AnonymizeCampaignPiiResponse {
  campaignId: UuidString;
  anonymizedOrderCount: number;
  anonymizedAt: IsoDateTimeString;
}

// ============================================================================
// 6. Group C：開團活動管理（P05a–P05c）
// ============================================================================

export interface CampaignListResponse {
  items: ActiveCampaignOverviewItem[];
}

export interface CreateCampaignItemInput {
  name: string;
  priceTwd: number;
  variants: string[];
  stockLimit?: number | null;
}

export interface CreateCampaignRequest {
  title: string;
  slug?: string;
  description?: string | null;
  status?: Extract<CampaignStatus, 'DRAFT' | 'OPEN'>;
  closesAt?: IsoDateTimeString | null;
  shippingFeeTwd: number;
  freeShippingThresholdTwd?: number | null;
  paymentInstructionsOverride?: string | null;
  items: CreateCampaignItemInput[];
}

export interface UpdateCampaignItemInput extends CreateCampaignItemInput {
  id?: UuidString;
}

export interface UpdateCampaignRequest {
  title?: string;
  slug?: string;
  description?: string | null;
  status?: CampaignStatus;
  closesAt?: IsoDateTimeString | null;
  shippingFeeTwd?: number;
  freeShippingThresholdTwd?: number | null;
  paymentInstructionsOverride?: string | null;
  items?: UpdateCampaignItemInput[];
}

export interface CampaignDetailDto {
  id: UuidString;
  slug: string;
  title: string;
  description: string | null;
  status: CampaignStatus;
  closesAt: IsoDateTimeString | null;
  shippingFeeTwd: number;
  freeShippingThresholdTwd: number | null;
  paymentInstructionsOverride: string | null;
  piiAnonymizedAt: IsoDateTimeString | null;
  createdAt: IsoDateTimeString;
  updatedAt: IsoDateTimeString;
}

export interface CampaignDetailResponse {
  campaign: CampaignDetailDto;
  items: CampaignItemDto[];
  stats: {
    totalOrders: number;
    paidCount: number;
    pendingCount: number;
    discrepancyCount: number;
  };
}

export interface MerchantOrderListItem {
  id: UuidString;
  orderNumber: string;
  source: OrderSource;
  buyerNickname: string;
  buyerPhoneMasked: string | null;
  subtotalTwd: number;
  shippingFeeTwd: number;
  totalAmountTwd: number;
  status: OrderStatus;
  accountLast5: string | null;
  discrepancyNote: string | null;
  createdAt: IsoDateTimeString;
}

export interface CampaignOrdersResponse {
  items: MerchantOrderListItem[];
}

// ============================================================================
// 7. Group D：公開免登入開團下單與匯款回報（P03, P04）
// ============================================================================

export interface PublicCampaignItemDto {
  id: UuidString;
  name: string;
  priceTwd: number;
  variants: string[];
  remainingStock: number | null;
}

export interface PublicCampaignResponse {
  merchantName: string;
  contactHandle: string | null;
  showBranding: boolean;
  campaign: {
    slug: string;
    title: string;
    description: string | null;
    status: CampaignStatus;
    closesAt: IsoDateTimeString | null;
    shippingFeeTwd: number;
    freeShippingThresholdTwd: number | null;
    items: PublicCampaignItemDto[];
  };
}

export interface PublicOrderItemInput {
  campaignItemId: UuidString;
  variant?: string | null;
  quantity: number; // 1..99
}

export interface CreatePublicOrderRequest {
  items: PublicOrderItemInput[];
  buyerNickname: string;
  buyerName?: string | null;
  buyerPhone: string; // ^09\d{8}$
  deliveryInfo: string;
  buyerNote?: string | null;
  acceptedPrivacy: true;
}

export interface CreatePublicOrderResponse {
  orderNumber: string;
  orderToken: string; // 144-bit 高熵 Base64URL 字串
  subtotalTwd: number;
  shippingFeeTwd: number;
  totalAmountTwd: number;
}

export interface PublicOrderDetailResponse {
  orderNumber: string;
  campaignTitle: string;
  merchantName: string;
  showBranding: boolean;
  status: OrderStatus;
  items: OrderItemSnapshotDto[];
  subtotalTwd: number;
  shippingFeeTwd: number;
  totalAmountTwd: number;
  buyerNickname: string;
  buyerNameMasked: string | null;
  buyerPhoneMasked: string | null;
  paymentInstructions: string | null;
  paymentReport: PaymentReportDto | null;
  discrepancyNote: string | null;
  createdAt: IsoDateTimeString;
}

export interface SubmitPaymentReportRequest {
  transferDate: IsoDateString;
  reportedAmountTwd: number; // ADR-005 統一定案
  accountLast5: string; // 嚴格 ^\d{5}$
}

export interface SubmitPaymentReportResponse {
  status: 'REPORTED';
  paymentReport: PaymentReportDto;
}

// ============================================================================
// 8. Group E：AI 工作室與 LINE `+1` 喊單解析（P06, P07）
// ============================================================================

export interface AiCopywritingRequest {
  productName: string;
  priceAndSpecs: string;
  sellingPoints: string;
  channels: AiChannel[]; // 至少 1 個
  tone: AiTone;
}

export interface AiCopywritingResponse {
  generationId: UuidString;
  outputs: Partial<Record<AiChannel, string>>;
  remainingQuota: RemainingAiQuotaDto;
}

export interface AiCsReplyRequest {
  buyerQuestion: string;
  storeRules?: string | null;
  tone: AiTone;
}

export interface AiCsReplyResponse {
  generationId: UuidString;
  replyText: string;
  remainingQuota: RemainingAiQuotaDto;
}

export interface AiHistoryItem {
  id: UuidString;
  featureType: AiFeatureType;
  inputSummary: string;
  outputJson: Record<string, unknown> | null;
  createdAt: IsoDateTimeString;
}

export interface AiHistoryResponse {
  items: AiHistoryItem[];
}

export interface LineParseRequest {
  rawChatText: string; // <= 4,000 字元
}

export interface ParsedLineOrderEntry {
  rawLine: string;
  buyerNickname: string;
  matchedItemId: UuidString | null;
  variant: string | null;
  quantity: number;
  unitPriceTwd: number | null;
  subtotalTwd: number | null;
  confidence: AiConfidence;
  reason: string;
}

export interface LineParseResponse {
  generationId: UuidString;
  parsedEntries: ParsedLineOrderEntry[];
  unparsedLines: string[];
  remainingQuota: RemainingAiQuotaDto;
}

export interface BatchOrderEntryInput {
  buyerNickname: string;
  campaignItemId: UuidString;
  variant?: string | null;
  quantity: number;
}

export interface BatchCreateOrdersRequest {
  generationId?: UuidString | null;
  entries: BatchOrderEntryInput[];
}

export interface BatchCreateOrdersResponse {
  createdCount: number;
  orders: Array<{
    id: UuidString;
    orderNumber: string;
    orderToken: string;
    totalAmountTwd: number;
  }>;
}

// ============================================================================
// 9. Group F：末五碼智慧對帳與一鍵催款（P08）
// ============================================================================

export interface ReconcileMatchJsonRequest {
  rawStatementText: string; // <= 20,000 字元，純記憶體解析零落地
}

export interface ReconcileMatchedItem {
  orderId: UuidString;
  orderNumber: string;
  buyerNickname: string;
  accountLast5: string;
  expectedAmountTwd: number;
  matchedAmountTwd: number;
  transferDate: IsoDateString;
}

export interface ReconcileDiscrepancyItem {
  orderId: UuidString;
  orderNumber: string;
  buyerNickname: string;
  accountLast5: string | null;
  expectedAmountTwd: number;
  reportedAmountTwd: number | null;
  bankAmountTwd: number | null;
  diffTwd: number | null;
  reasonCode: ReconcileDiscrepancyReason;
  discrepancyNote: string | null;
}

export interface ReconcilePendingItem {
  orderId: UuidString;
  orderNumber: string;
  buyerNickname: string;
  totalAmountTwd: number;
  createdAt: IsoDateTimeString;
  isOverdue48h: boolean;
  reminderText: string;
}

export interface ReconcileMatchResponse {
  matched: ReconcileMatchedItem[];
  discrepancy: ReconcileDiscrepancyItem[];
  pendingPayment: ReconcilePendingItem[];
}

export interface ReconcileConfirmRequest {
  orderIds: UuidString[];
  forceOverride?: boolean;
  overrideReason?: string; // forceOverride=true 時必填 5..200 字
}

export interface ReconcileConfirmResponse {
  reconciledCount: number;
  totalReconciledTwd: number;
}

export interface UpdateOrderDiscrepancyRequest {
  discrepancyNote: string;
}

export interface UpdateOrderDiscrepancyResponse {
  orderId: UuidString;
  status: 'DISCREPANCY';
  discrepancyNote: string;
}

// ============================================================================
// 10. Group G：訂閱計費、加值包與 Webhook（P09a–P09b）
// ============================================================================

export interface SubscriptionDto {
  planTier: PlanTier;
  billingCycle: BillingCycle;
  status: SubscriptionStatus;
  currentPeriodStart: IsoDateTimeString | null;
  currentPeriodEnd: IsoDateTimeString | null;
  gracePeriodEndsAt: IsoDateTimeString | null;
  cancelAtPeriodEnd: boolean;
}

export interface BillingTransactionDto {
  id: UuidString;
  receiptNumber: string;
  itemType: BillingItemType;
  amountTwd: number;
  status: TransactionStatus;
  paidAt: IsoDateTimeString | null;
  createdAt: IsoDateTimeString;
}

export interface BillingOverviewResponse {
  subscription: SubscriptionDto;
  quota: QuotaSummaryDto;
  earlyBirdRemaining: number;
  transactions: BillingTransactionDto[];
}

export interface CreateCheckoutRequest {
  itemType: BillingItemType;
}

export interface CreateCheckoutResponse {
  checkoutUrl: string;
  transactionId: UuidString;
}

export interface CheckoutStatusResponse {
  status: TransactionStatus;
  updatedQuota: QuotaSummaryDto | null;
  subscription: SubscriptionDto | null;
}

export interface WebhookAckResponse {
  received: true;
  deduplicated: boolean;
}

// ============================================================================
// 11. Group H：`SYS_ADMIN` 百萬償債毛利與 FinOps 監控台（P11）
// ============================================================================

export interface AdminTopTenantUsageDto {
  tenantId: UuidString;
  planTier: PlanTier;
  callCount: number;
  costUsd: number;
  isThrottled: boolean;
  aiThrottledUntil: IsoDateTimeString | null;
}

export interface AdminFinopsOverviewResponse {
  debtProgress: {
    targetTwd: number;
    cumulativeNetProfitTwd: number;
    percent: number;
  };
  financial: {
    mrrTwd: number;
    paidTenants: {
      starter: number;
      pro: number;
      earlyBird: number;
    };
    grossMarginPercent: number;
  };
  aiCostToday: {
    usd: number;
    twd: number;
    dailyWarnCapUsd: number;
    dailyEmergencyCapUsd: number;
  };
  killSwitchMode: FinopsKillSwitchMode;
  topTenantsToday: AdminTopTenantUsageDto[];
}

export interface AdminFinopsConfigDto {
  killSwitchMode: FinopsKillSwitchMode;
  dailyWarnCapUsd: number;
  dailyEmergencyCapUsd: number;
  updatedAt: IsoDateTimeString;
}

export interface UpdateAdminFinopsConfigRequest {
  killSwitchMode?: FinopsKillSwitchMode;
  dailyWarnCapUsd?: number;
  dailyEmergencyCapUsd?: number;
  confirmKeyword: 'CONFIRM'; // ADR-005 & SDD_SECURITY §2.4 強制要求
  reason: string; // 必填 5..200 字元
}

export interface UpdateAdminFinopsConfigResponse {
  config: AdminFinopsConfigDto;
  auditEventId: UuidString;
}

export interface ThrottleTenantRequest {
  durationMinutes: number; // 15..10080 (7 天)
  confirmKeyword: 'CONFIRM'; // ADR-005 & SDD_SECURITY §2.4 強制要求
  reason: string; // 必填 5..200 字元
}

export interface ThrottleTenantResponse {
  tenantId: UuidString;
  aiThrottledUntil: IsoDateTimeString;
  auditEventId: UuidString;
}

// ============================================================================
// 12. Group I：`SYS_ADMIN` 會員狀態檢視與管理台（/admin/members）
// ============================================================================

export type AdminMemberStatusFilter = 'ALL' | 'ACTIVE' | 'SUSPENDED';
export type AdminEmailVerifiedFilter = 'ALL' | 'VERIFIED' | 'UNVERIFIED';

export interface AdminMembersQueryParams {
  page?: number;
  pageSize?: number;
  q?: string;
  role?: UserRole | 'ALL';
  planTier?: PlanTier | 'ALL';
  status?: AdminMemberStatusFilter;
  emailVerified?: AdminEmailVerifiedFilter;
}

export interface AdminMembersSummaryDto {
  totalUsers: number;
  verifiedUsers: number;
  unverifiedUsers: number;
  suspendedUsers: number;
  throttledTenants: number;
  planDistribution: {
    free: number;
    starter: number;
    pro: number;
  };
}

export interface AdminMemberItemDto {
  userId: UuidString;
  email: string;
  role: UserRole;
  emailVerified: boolean;
  emailVerifiedAt: IsoDateTimeString | null;
  isSuspended: boolean;
  createdAt: IsoDateTimeString;
  tenantId: UuidString | null;
  merchantName: string | null;
  planTier: PlanTier | null;
  billingCycle: BillingCycle | null;
  subscriptionStatus: SubscriptionStatus | null;
  onboardingCompleted: boolean;
  isThrottled: boolean;
  aiThrottledUntil: IsoDateTimeString | null;
  planAiRemaining: number | null;
  addonAiRemaining: number | null;
  campaignCount: number;
  orderCount: number;
}

export interface AdminMembersListResponse {
  summary: AdminMembersSummaryDto;
  items: AdminMemberItemDto[];
}

export interface UpdateAdminMemberStatusRequest {
  isSuspended: boolean;
  confirmKeyword: 'CONFIRM'; // 強制二次確認，嚴格大寫比對
  reason: string; // 必填 5..200 字元
}

export interface UpdateAdminMemberStatusResponse {
  userId: UuidString;
  isSuspended: boolean;
  revokedSessionCount: number;
  auditEventId: UuidString;
}

export interface AdminVerifyMemberEmailRequest {
  confirmKeyword: 'CONFIRM'; // 強制二次確認，嚴格大寫比對
  reason: string; // 必填 5..200 字元
}

export interface AdminVerifyMemberEmailResponse {
  userId: UuidString;
  emailVerified: true;
  emailVerifiedAt: IsoDateTimeString;
  auditEventId: UuidString;
}

export interface AdminAdjustMemberQuotaRequest {
  delta: number; // 非 0 整數（-10000..10000）
  confirmKeyword: 'CONFIRM'; // 強制二次確認，嚴格大寫比對
  reason: string; // 必填 5..200 字元
}

export interface AdminAdjustMemberQuotaResponse {
  tenantId: UuidString;
  delta: number;
  addonAiRemainingBefore: number;
  addonAiRemainingAfter: number;
  ledgerEntryId: UuidString;
  auditEventId: UuidString;
}

export interface AdminUnthrottleMemberRequest {
  confirmKeyword: 'CONFIRM'; // 強制二次確認，嚴格大寫比對
  reason: string; // 必填 5..200 字元
}

export interface AdminUnthrottleMemberResponse {
  tenantId: UuidString;
  previousThrottledUntil: IsoDateTimeString | null;
  aiThrottledUntil: null;
  auditEventId: UuidString;
}
