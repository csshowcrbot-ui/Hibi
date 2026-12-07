'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  Ban,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Coins,
  MailCheck,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Unlock,
  UserCheck,
  Users,
  XCircle,
} from 'lucide-react';
import type {
  AdminEmailVerifiedFilter,
  AdminMemberItemDto,
  AdminMembersListResponse,
  AdminMemberStatusFilter,
  BillingCycle,
  PlanTier,
  SubscriptionStatus,
  UserRole,
} from '@contracts/types/api';
import { useAuth } from '@/components/auth/auth-context';
import { AdminShell } from '@/components/layout/admin-shell';
import { ConfirmModal } from '@/components/ui/confirm-modal';
import { StateContainer, type ViewState } from '@/components/ui/state-container';
import { useToast } from '@/components/ui/toast';
import { formatDateTime } from '@/components/ui/format';
import { apiClient, isApiClientError } from '@/lib/api-client';

const PAGE_SIZE = 20;
const MIN_QUOTA_DELTA = -10000;
const MAX_QUOTA_DELTA = 10000;

const ROLE_LABELS: Record<UserRole, string> = {
  SYS_ADMIN: '系統管理員',
  MERCHANT_OWNER: '商家負責人',
  MERCHANT_STAFF: '商家成員',
};

const ROLE_BADGE_CLASSES: Record<UserRole, string> = {
  SYS_ADMIN: 'border-indigo-200 bg-indigo-50 text-indigo-800',
  MERCHANT_OWNER: 'border-orange-200 bg-[#FFF3EE] text-[#8F2D0B]',
  MERCHANT_STAFF: 'border-slate-200 bg-slate-100 text-slate-700',
};

const PLAN_TIER_LABELS: Record<PlanTier, string> = {
  FREE: 'Free',
  STARTER: 'Starter',
  PRO: 'Pro',
};

const PLAN_BADGE_CLASSES: Record<PlanTier, string> = {
  FREE: 'border-slate-200 bg-slate-100 text-slate-700',
  STARTER: 'border-sky-200 bg-sky-50 text-sky-800',
  PRO: 'border-amber-200 bg-amber-50 text-amber-900',
};

const BILLING_CYCLE_LABELS: Record<BillingCycle, string> = {
  NONE: '免費方案',
  MONTHLY: '月繳',
  YEARLY: '年繳',
  EARLY_BIRD: '早鳥年繳',
};

const SUBSCRIPTION_STATUS_LABELS: Record<SubscriptionStatus, string> = {
  ACTIVE: '啟用中',
  PAST_DUE: '逾期未繳',
  CANCELLED: '已取消',
};

const QUOTA_DELTA_PRESETS: readonly { readonly delta: number; readonly label: string }[] = [
  { delta: 10, label: '+10 點' },
  { delta: 50, label: '+50 點' },
  { delta: 100, label: '+100 點' },
  { delta: 500, label: '+500 點' },
  { delta: -10, label: '-10 點' },
  { delta: -50, label: '-50 點' },
];

type MemberActionModalState =
  | { type: 'suspend'; member: AdminMemberItemDto; nextSuspended: boolean }
  | { type: 'verify-email'; member: AdminMemberItemDto }
  | { type: 'adjust-quota'; member: AdminMemberItemDto }
  | { type: 'unthrottle'; member: AdminMemberItemDto }
  | null;

function MembersSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="載入會員資料中">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-32 animate-pulse rounded-2xl bg-slate-200/80" />
        ))}
      </div>
      <div className="h-28 animate-pulse rounded-2xl bg-slate-200/80" />
      <div className="h-96 animate-pulse rounded-2xl bg-slate-200/80" />
    </div>
  );
}

export default function AdminMembersPage() {
  const { user, isHydrating } = useAuth();
  const { showToast } = useToast();

  // 檢視與資料狀態
  const [viewState, setViewState] = useState<ViewState>('loading');
  const [data, setData] = useState<AdminMembersListResponse | null>(null);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [errorMessage, setErrorMessage] = useState<string | undefined>();
  const [forbiddenMessage, setForbiddenMessage] = useState<string | null>(null);

  // 搜尋與篩選條件
  const [searchInput, setSearchInput] = useState<string>('');
  const [appliedQuery, setAppliedQuery] = useState<string>('');
  const [roleFilter, setRoleFilter] = useState<UserRole | 'ALL'>('ALL');
  const [planFilter, setPlanFilter] = useState<PlanTier | 'ALL'>('ALL');
  const [statusFilter, setStatusFilter] = useState<AdminMemberStatusFilter>('ALL');
  const [emailVerifiedFilter, setEmailVerifiedFilter] = useState<AdminEmailVerifiedFilter>('ALL');
  const [page, setPage] = useState<number>(1);

  // 高風險操作彈窗狀態
  const [actionModal, setActionModal] = useState<MemberActionModalState>(null);
  const [quotaDeltaInput, setQuotaDeltaInput] = useState<string>('50');
  const [isSubmittingAction, setIsSubmittingAction] = useState<boolean>(false);

  const loadMembers = useCallback(async () => {
    setViewState('loading');
    setErrorMessage(undefined);
    setForbiddenMessage(null);
    try {
      const res = await apiClient.adminMembers.list({
        page,
        pageSize: PAGE_SIZE,
        q: appliedQuery || undefined,
        role: roleFilter,
        planTier: planFilter,
        status: statusFilter,
        emailVerified: emailVerifiedFilter,
      });
      setData(res.data);
      setTotalCount(res.meta?.pagination?.total ?? res.data.items.length);
      setViewState('normal');
    } catch (err) {
      if (isApiClientError(err) && (err.status === 403 || err.code === 'FORBIDDEN')) {
        setForbiddenMessage(err.message || '此會員管理台僅限系統管理員（SYS_ADMIN）存取。');
        setViewState('error');
        return;
      }
      setErrorMessage(
        isApiClientError(err) ? err.message : '無法載入會員清單資料，請稍後再試。',
      );
      setViewState('error');
    }
  }, [appliedQuery, emailVerifiedFilter, page, planFilter, roleFilter, statusFilter]);

  useEffect(() => {
    if (isHydrating) return;
    if (user && user.role !== 'SYS_ADMIN') {
      setForbiddenMessage('您目前的帳號權限無法檢視系統管理員會員管理台。');
      setViewState('error');
      return;
    }
    void loadMembers();
  }, [isHydrating, user, loadMembers]);

  const hasActiveFilters = useMemo(
    () =>
      appliedQuery.length > 0 ||
      roleFilter !== 'ALL' ||
      planFilter !== 'ALL' ||
      statusFilter !== 'ALL' ||
      emailVerifiedFilter !== 'ALL',
    [appliedQuery, emailVerifiedFilter, planFilter, roleFilter, statusFilter],
  );

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPage(1);
    setAppliedQuery(searchInput.trim());
  };

  const handleResetFilters = () => {
    setSearchInput('');
    setAppliedQuery('');
    setRoleFilter('ALL');
    setPlanFilter('ALL');
    setStatusFilter('ALL');
    setEmailVerifiedFilter('ALL');
    setPage(1);
  };

  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  // 配額調整輸入驗證
  const parsedQuotaDelta = Number(quotaDeltaInput);
  const currentAddonQuota =
    actionModal?.type === 'adjust-quota' ? (actionModal.member.addonAiRemaining ?? 0) : 0;
  const projectedAddonQuota = currentAddonQuota + parsedQuotaDelta;
  const quotaDeltaError = useMemo(() => {
    if (actionModal?.type !== 'adjust-quota') return null;
    if (!quotaDeltaInput.trim() || !Number.isInteger(parsedQuotaDelta)) {
      return '請輸入有效的整數點數（不可含小數）。';
    }
    if (parsedQuotaDelta === 0) {
      return '調整點數不可為 0。';
    }
    if (parsedQuotaDelta < MIN_QUOTA_DELTA || parsedQuotaDelta > MAX_QUOTA_DELTA) {
      return `單次調整範圍限制為 ${MIN_QUOTA_DELTA.toLocaleString('zh-TW')} 至 +${MAX_QUOTA_DELTA.toLocaleString('zh-TW')} 點。`;
    }
    if (projectedAddonQuota < 0) {
      return `調整後加值餘額不可小於 0（目前餘額為 ${currentAddonQuota.toLocaleString('zh-TW')} 點）。`;
    }
    return null;
  }, [actionModal?.type, currentAddonQuota, parsedQuotaDelta, projectedAddonQuota, quotaDeltaInput]);

  const handleConfirmAction = useCallback(
    async (payload: { confirmKeyword?: 'CONFIRM'; reason?: string }) => {
      if (!actionModal || !payload.confirmKeyword || !payload.reason) return;

      if (actionModal.type === 'adjust-quota') {
        if (quotaDeltaError || !actionModal.member.tenantId) {
          showToast({
            variant: 'error',
            title: '配額輸入未通過檢核',
            description: quotaDeltaError ?? '此帳號未綁定租戶，無法調整 AI 配額。',
          });
          return;
        }
      }

      setIsSubmittingAction(true);
      try {
        if (actionModal.type === 'suspend') {
          const res = await apiClient.adminMembers.updateStatus(actionModal.member.userId, {
            isSuspended: actionModal.nextSuspended,
            confirmKeyword: payload.confirmKeyword,
            reason: payload.reason,
          });
          showToast({
            variant: 'success',
            title: actionModal.nextSuspended ? '帳號已停權並撤銷連線' : '帳號已解除停權',
            description: actionModal.nextSuspended
              ? `已撤銷 ${res.data.revokedSessionCount} 筆有效工作階段（稽核：${res.data.auditEventId}）`
              : `稽核編號：${res.data.auditEventId}`,
          });
        } else if (actionModal.type === 'verify-email') {
          const res = await apiClient.adminMembers.verifyEmail(actionModal.member.userId, {
            confirmKeyword: payload.confirmKeyword,
            reason: payload.reason,
          });
          showToast({
            variant: 'success',
            title: '已手動完成 Email 驗證',
            description: `稽核編號：${res.data.auditEventId}`,
          });
        } else if (actionModal.type === 'adjust-quota') {
          const tenantId = actionModal.member.tenantId;
          if (!tenantId) return;
          const res = await apiClient.adminMembers.adjustQuota(tenantId, {
            delta: parsedQuotaDelta,
            confirmKeyword: payload.confirmKeyword,
            reason: payload.reason,
          });
          showToast({
            variant: 'success',
            title: '已更新租戶 AI 加值配額',
            description: `餘額 ${res.data.addonAiRemainingBefore} → ${res.data.addonAiRemainingAfter} 點（稽核：${res.data.auditEventId}）`,
          });
        } else if (actionModal.type === 'unthrottle') {
          const tenantId = actionModal.member.tenantId;
          if (!tenantId) return;
          const res = await apiClient.adminMembers.unthrottle(tenantId, {
            confirmKeyword: payload.confirmKeyword,
            reason: payload.reason,
          });
          showToast({
            variant: 'success',
            title: '已解除租戶 AI 限流',
            description: `稽核編號：${res.data.auditEventId}`,
          });
        }

        setActionModal(null);
        await loadMembers();
      } catch (err) {
        showToast({
          variant: 'error',
          title: '管理操作執行失敗',
          description: isApiClientError(err) ? err.message : '請稍後再試。',
        });
      } finally {
        setIsSubmittingAction(false);
      }
    },
    [actionModal, loadMembers, parsedQuotaDelta, quotaDeltaError, showToast],
  );

  // 依目前操作產生 ConfirmModal 屬性
  const modalConfig = useMemo(() => {
    if (!actionModal) return null;
    const { member } = actionModal;

    if (actionModal.type === 'suspend') {
      const suspending = actionModal.nextSuspended;
      return {
        mode: suspending ? ('danger' as const) : ('standard' as const),
        title: suspending ? '確認停權此會員帳號' : '確認解除此會員帳號停權',
        description: suspending
          ? '停權後系統將立即撤銷該帳號所有有效登入工作階段，並禁止其重新登入；此變更將永久寫入系統審計日誌。'
          : '解除停權後該會員可恢復正常登入與操作；此變更將永久寫入系統審計日誌。',
        confirmLabel: suspending ? '確認停權並強制登出' : '確認解除停權',
        reasonPlaceholder: suspending
          ? '例如：接獲風險通報疑似異常濫用，先予停權並待客服確認。'
          : '例如：已完成商家身份核對與風險排除，恢復帳號存取權限。',
        details: (
          <dl className="space-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">目標帳號</dt>
              <dd className="font-semibold text-slate-900">{member.email}</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">角色 / 商家</dt>
              <dd className="font-semibold text-slate-900">
                {ROLE_LABELS[member.role]}
                {member.merchantName ? `（${member.merchantName}）` : ''}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">狀態變更</dt>
              <dd className="font-semibold text-slate-900">
                {member.isSuspended ? '停權中' : '正常啟用'} →{' '}
                <span className={suspending ? 'text-red-700' : 'text-emerald-700'}>
                  {suspending ? '停權中' : '正常啟用'}
                </span>
              </dd>
            </div>
          </dl>
        ),
      };
    }

    if (actionModal.type === 'verify-email') {
      return {
        mode: 'standard' as const,
        title: '確認手動完成 Email 驗證',
        description:
          '適用於會員因信箱擋信無法收到驗證信之客服情境。確認後將立即標記為已驗證並寫入審計日誌。',
        confirmLabel: '確認標記已驗證',
        reasonPlaceholder: '例如：已透過官方客服核對商家身分，因企業信箱擋信協助手動驗證。',
        details: (
          <dl className="space-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">目標帳號</dt>
              <dd className="font-semibold text-slate-900">{member.email}</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">商家名稱</dt>
              <dd className="font-semibold text-slate-900">{member.merchantName ?? '無綁定商家'}</dd>
            </div>
          </dl>
        ),
      };
    }

    if (actionModal.type === 'adjust-quota') {
      return {
        mode: 'danger' as const,
        title: '確認調整／補償租戶 AI 加值配額',
        description:
          '輸入正數為補償／加值 AI 點數，負數為扣回點數；異動將同步寫入不可竄改之配額帳本（Ledger）與系統審計日誌。',
        confirmLabel: '確認寫入配額異動',
        reasonPlaceholder: '例如：因系統維護中斷補償商家 50 點 AI 加值配額。',
        details: (
          <div className="space-y-3 text-xs">
            <dl className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500">目標商家 / 帳號</dt>
                <dd className="font-semibold text-slate-900">
                  {member.merchantName ?? '未命名商家'}（{member.email}）
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500">Tenant ID</dt>
                <dd className="font-mono text-slate-700">{member.tenantId ?? '—'}</dd>
              </div>
              <div className="flex items-center justify-between gap-2 tabular-nums">
                <dt className="text-slate-500">目前加值配額餘額</dt>
                <dd className="font-bold text-slate-900">
                  {(member.addonAiRemaining ?? 0).toLocaleString('zh-TW')} 點
                </dd>
              </div>
            </dl>

            <div className="space-y-2 border-t border-slate-200 pt-3">
              <label
                htmlFor="member-quota-delta"
                className="block text-sm font-semibold text-slate-800"
              >
                異動點數（delta，可輸入正負整數）
              </label>
              <div className="flex flex-wrap gap-1.5">
                {QUOTA_DELTA_PRESETS.map((preset) => (
                  <button
                    key={preset.delta}
                    type="button"
                    onClick={() => setQuotaDeltaInput(String(preset.delta))}
                    className={`min-h-[36px] rounded-lg border px-2.5 text-xs font-semibold tabular-nums transition ${
                      parsedQuotaDelta === preset.delta
                        ? 'border-[#E85D2A] bg-[#FFF3EE] text-[#8F2D0B]'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <input
                id="member-quota-delta"
                type="number"
                inputMode="numeric"
                step={1}
                min={MIN_QUOTA_DELTA}
                max={MAX_QUOTA_DELTA}
                value={quotaDeltaInput}
                onChange={(e) => setQuotaDeltaInput(e.target.value)}
                className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base tabular-nums text-slate-900 focus:border-[#E85D2A] focus:outline-none focus:ring-2 focus:ring-[#E85D2A]/20"
              />
              {quotaDeltaError ? (
                <p role="alert" className="font-semibold text-red-700">
                  {quotaDeltaError}
                </p>
              ) : (
                <p className="font-semibold text-emerald-700 tabular-nums">
                  預覽調整後加值餘額：{currentAddonQuota.toLocaleString('zh-TW')} →{' '}
                  {projectedAddonQuota.toLocaleString('zh-TW')} 點
                </p>
              )}
            </div>
          </div>
        ),
      };
    }

    return {
      mode: 'standard' as const,
      title: '確認解除租戶 AI 限流',
      description:
        '解除後該租戶可立即恢復 AI 文案、客服與喊單解析呼叫；此操作將永久寫入系統審計日誌。',
      confirmLabel: '確認解除限流',
      reasonPlaceholder: '例如：已確認為正常開團高峰流量，提前解除租戶 AI 限流。',
      details: (
        <dl className="space-y-1.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <dt className="text-slate-500">目標商家 / 帳號</dt>
            <dd className="font-semibold text-slate-900">
              {member.merchantName ?? '未命名商家'}（{member.email}）
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-slate-500">Tenant ID</dt>
            <dd className="font-mono text-slate-700">{member.tenantId ?? '—'}</dd>
          </div>
          <div className="flex items-center justify-between gap-2 tabular-nums">
            <dt className="text-slate-500">原定解除時間</dt>
            <dd className="font-semibold text-red-700">
              {formatDateTime(member.aiThrottledUntil)}
            </dd>
          </div>
        </dl>
      ),
    };
  }, [actionModal, currentAddonQuota, parsedQuotaDelta, projectedAddonQuota, quotaDeltaError, quotaDeltaInput]);

  const summary = data?.summary;
  const items = data?.items ?? [];

  const renderMemberActions = (member: AdminMemberItemDto, compact = false) => {
    const isSelf = user?.id === member.userId;
    const baseBtnClass = compact
      ? 'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition'
      : 'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold transition';

    return (
      <div className="flex flex-wrap items-center gap-2">
        {/* 停權 / 解除停權 */}
        {isSelf ? (
          <button
            type="button"
            disabled
            title="無法停權目前登入中的自己帳號"
            className={`${baseBtnClass} cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400`}
          >
            <Ban className="h-3.5 w-3.5" aria-hidden="true" />
            <span>不可停權自己</span>
          </button>
        ) : member.isSuspended ? (
          <button
            type="button"
            onClick={() =>
              setActionModal({ type: 'suspend', member, nextSuspended: false })
            }
            className={`${baseBtnClass} border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100`}
          >
            <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>解除停權</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() =>
              setActionModal({ type: 'suspend', member, nextSuspended: true })
            }
            className={`${baseBtnClass} border-red-300 bg-white text-red-700 hover:bg-red-50`}
          >
            <Ban className="h-3.5 w-3.5" aria-hidden="true" />
            <span>停權帳號</span>
          </button>
        )}

        {/* 手動完成 Email 驗證（僅未驗證帳號顯示） */}
        {!member.emailVerified ? (
          <button
            type="button"
            onClick={() => setActionModal({ type: 'verify-email', member })}
            className={`${baseBtnClass} border-indigo-300 bg-indigo-50 text-indigo-800 hover:bg-indigo-100`}
          >
            <MailCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>手動驗證</span>
          </button>
        ) : null}

        {/* 調整 AI 加值配額（僅有綁定租戶之帳號顯示） */}
        {member.tenantId ? (
          <button
            type="button"
            onClick={() => {
              setQuotaDeltaInput('50');
              setActionModal({ type: 'adjust-quota', member });
            }}
            className={`${baseBtnClass} border-slate-300 bg-white text-slate-700 hover:bg-slate-50`}
          >
            <Coins className="h-3.5 w-3.5 text-[#E85D2A]" aria-hidden="true" />
            <span>調整配額</span>
          </button>
        ) : null}

        {/* 解除 AI 限流（僅限流中租戶顯示） */}
        {member.isThrottled && member.tenantId ? (
          <button
            type="button"
            onClick={() => setActionModal({ type: 'unthrottle', member })}
            className={`${baseBtnClass} border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100`}
          >
            <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>解除限流</span>
          </button>
        ) : null}
      </div>
    );
  };

  return (
    <AdminShell
      title="Hibi 會員狀態與權限管理台"
      subtitle="檢視全站會員帳號、方案與 AI 配額狀態；嚴格零買家個資與零網銀資訊"
      headerActions={
        <button
          type="button"
          onClick={() => void loadMembers()}
          disabled={viewState === 'loading'}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-white/25 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-white/10 disabled:opacity-50"
        >
          <RefreshCw
            className={`h-4 w-4 ${viewState === 'loading' ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>重新整理</span>
        </button>
      }
    >
      <div className="space-y-6">
        {forbiddenMessage ? (
          <div
            role="alert"
            className="flex flex-col items-center justify-center rounded-2xl border border-red-200 bg-white px-6 py-14 text-center shadow-2xs"
          >
            <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-red-100 text-red-700">
              <ShieldAlert className="h-7 w-7" aria-hidden="true" />
            </div>
            <h2 className="text-lg font-bold text-slate-900">存取權限不足</h2>
            <p className="mt-1.5 max-w-md text-sm text-slate-600">{forbiddenMessage}</p>
            <Link
              href="/app/dashboard"
              className="mt-5 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#E85D2A] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#C94A1C]"
            >
              返回商家工作台
            </Link>
          </div>
        ) : (
          <StateContainer
            state={viewState}
            loadingSkeleton={<MembersSkeleton />}
            errorTitle="無法載入會員管理資料"
            errorMessage={errorMessage}
            onRetry={() => void loadMembers()}
          >
            {summary ? (
              <div className="space-y-6">
                {/* 1. 頂部 4 張全站彙總指標卡 */}
                <section
                  aria-label="全站會員彙總指標"
                  className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4"
                >
                  {/* 總會員數 */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-semibold text-slate-600">全站總會員數</p>
                      <Users className="h-5 w-5 text-[#1E1B4B]" aria-hidden="true" />
                    </div>
                    <p className="mt-2 text-3xl font-extrabold tabular-nums text-slate-900">
                      {summary.totalUsers.toLocaleString('zh-TW')}
                      <span className="ml-1 text-sm font-medium text-slate-500">位</span>
                    </p>
                    <p className="mt-1.5 text-xs text-slate-500">
                      包含商家負責人、成員與系統管理員
                    </p>
                  </div>

                  {/* Email 已驗證 / 未驗證 */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-semibold text-slate-600">Email 驗證狀態</p>
                      <ShieldCheck className="h-5 w-5 text-emerald-600" aria-hidden="true" />
                    </div>
                    <div className="mt-2 flex items-baseline gap-2 tabular-nums">
                      <p className="text-3xl font-extrabold text-emerald-700">
                        {summary.verifiedUsers.toLocaleString('zh-TW')}
                      </p>
                      <span className="text-xs font-semibold text-slate-500">已驗證</span>
                    </div>
                    <p className="mt-1.5 text-xs text-slate-600 tabular-nums">
                      尚未驗證：
                      <span
                        className={`font-bold ${
                          summary.unverifiedUsers > 0 ? 'text-amber-700' : 'text-slate-700'
                        }`}
                      >
                        {summary.unverifiedUsers.toLocaleString('zh-TW')} 位
                      </span>
                    </p>
                  </div>

                  {/* 停權中帳號數 */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-semibold text-slate-600">停權中帳號</p>
                      <Ban className="h-5 w-5 text-red-600" aria-hidden="true" />
                    </div>
                    <p
                      className={`mt-2 text-3xl font-extrabold tabular-nums ${
                        summary.suspendedUsers > 0 ? 'text-red-700' : 'text-slate-900'
                      }`}
                    >
                      {summary.suspendedUsers.toLocaleString('zh-TW')}
                      <span className="ml-1 text-sm font-medium text-slate-500">位</span>
                    </p>
                    <p className="mt-1.5 text-xs text-slate-500">
                      停權帳號已全面撤銷有效工作階段
                    </p>
                  </div>

                  {/* 付費方案分布與 AI 限流中租戶 */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-semibold text-slate-600">付費方案與 AI 限流</p>
                      <Sparkles className="h-5 w-5 text-[#E85D2A]" aria-hidden="true" />
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs tabular-nums">
                      <span className="rounded-lg bg-sky-50 px-2.5 py-1 font-bold text-sky-800">
                        Starter {summary.planDistribution.starter}
                      </span>
                      <span className="rounded-lg bg-amber-50 px-2.5 py-1 font-bold text-amber-900">
                        Pro {summary.planDistribution.pro}
                      </span>
                      <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-semibold text-slate-600">
                        Free {summary.planDistribution.free}
                      </span>
                    </div>
                    <p className="mt-2 text-xs text-slate-600 tabular-nums">
                      AI 限流中租戶：
                      <span
                        className={`font-bold ${
                          summary.throttledTenants > 0 ? 'text-red-700' : 'text-emerald-700'
                        }`}
                      >
                        {summary.throttledTenants.toLocaleString('zh-TW')} 家
                      </span>
                    </p>
                  </div>
                </section>

                {/* 2. 搜尋列與篩選條件 */}
                <section
                  aria-label="搜尋與篩選會員"
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs sm:p-5"
                >
                  <form onSubmit={handleSearchSubmit} className="space-y-3">
                    <div className="flex flex-col gap-2.5 sm:flex-row">
                      <div className="relative flex-1">
                        <Search
                          className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400"
                          aria-hidden="true"
                        />
                        <input
                          type="search"
                          value={searchInput}
                          onChange={(e) => setSearchInput(e.target.value)}
                          placeholder="搜尋帳號 Email、商家名稱或 Tenant ID..."
                          aria-label="搜尋帳號 Email、商家名稱或 Tenant ID"
                          className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white py-2 pr-3.5 pl-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E1B4B] focus:outline-none focus:ring-2 focus:ring-[#1E1B4B]/20"
                        />
                      </div>
                      <button
                        type="submit"
                        className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#1E1B4B] px-5 py-2 text-sm font-semibold text-white transition hover:bg-indigo-950"
                      >
                        <Search className="h-4 w-4" aria-hidden="true" />
                        <span>搜尋</span>
                      </button>
                      {hasActiveFilters ? (
                        <button
                          type="button"
                          onClick={handleResetFilters}
                          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
                        >
                          <RotateCcw className="h-4 w-4" aria-hidden="true" />
                          <span>重設篩選</span>
                        </button>
                      ) : null}
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <div>
                        <label
                          htmlFor="filter-role"
                          className="mb-1 block text-xs font-semibold text-slate-600"
                        >
                          帳號角色
                        </label>
                        <select
                          id="filter-role"
                          value={roleFilter}
                          onChange={(e) => {
                            setRoleFilter(e.target.value as UserRole | 'ALL');
                            setPage(1);
                          }}
                          className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E1B4B] focus:outline-none focus:ring-2 focus:ring-[#1E1B4B]/20"
                        >
                          <option value="ALL">全部角色</option>
                          <option value="MERCHANT_OWNER">商家負責人</option>
                          <option value="MERCHANT_STAFF">商家成員</option>
                          <option value="SYS_ADMIN">系統管理員</option>
                        </select>
                      </div>

                      <div>
                        <label
                          htmlFor="filter-plan"
                          className="mb-1 block text-xs font-semibold text-slate-600"
                        >
                          訂閱方案
                        </label>
                        <select
                          id="filter-plan"
                          value={planFilter}
                          onChange={(e) => {
                            setPlanFilter(e.target.value as PlanTier | 'ALL');
                            setPage(1);
                          }}
                          className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E1B4B] focus:outline-none focus:ring-2 focus:ring-[#1E1B4B]/20"
                        >
                          <option value="ALL">全部方案</option>
                          <option value="FREE">Free</option>
                          <option value="STARTER">Starter</option>
                          <option value="PRO">Pro</option>
                        </select>
                      </div>

                      <div>
                        <label
                          htmlFor="filter-status"
                          className="mb-1 block text-xs font-semibold text-slate-600"
                        >
                          帳號狀態
                        </label>
                        <select
                          id="filter-status"
                          value={statusFilter}
                          onChange={(e) => {
                            setStatusFilter(e.target.value as AdminMemberStatusFilter);
                            setPage(1);
                          }}
                          className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E1B4B] focus:outline-none focus:ring-2 focus:ring-[#1E1B4B]/20"
                        >
                          <option value="ALL">全部狀態</option>
                          <option value="ACTIVE">正常啟用</option>
                          <option value="SUSPENDED">停權中</option>
                        </select>
                      </div>

                      <div>
                        <label
                          htmlFor="filter-email-verified"
                          className="mb-1 block text-xs font-semibold text-slate-600"
                        >
                          Email 驗證狀態
                        </label>
                        <select
                          id="filter-email-verified"
                          value={emailVerifiedFilter}
                          onChange={(e) => {
                            setEmailVerifiedFilter(e.target.value as AdminEmailVerifiedFilter);
                            setPage(1);
                          }}
                          className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E1B4B] focus:outline-none focus:ring-2 focus:ring-[#1E1B4B]/20"
                        >
                          <option value="ALL">全部驗證狀態</option>
                          <option value="VERIFIED">已驗證</option>
                          <option value="UNVERIFIED">未驗證</option>
                        </select>
                      </div>
                    </div>
                  </form>
                </section>

                {/* 3. 會員狀態清單（桌機表格 + 行動裝置卡片） */}
                <section className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-lg font-bold text-slate-900">會員帳號狀態清單</h2>
                      <p className="text-xs text-slate-500">
                        所有寫入與權限異動皆須二次確認（輸入 CONFIRM 與稽核原因）並永久記錄於審計日誌。
                      </p>
                    </div>
                    <span className="text-xs font-semibold text-slate-600 tabular-nums">
                      符合條件共 {totalCount.toLocaleString('zh-TW')} 筆（第 {page} / {totalPages} 頁）
                    </span>
                  </div>

                  <StateContainer
                    state={items.length === 0 ? 'empty' : 'normal'}
                    emptyTitle="查無符合條件的會員帳號"
                    emptyDescription={
                      hasActiveFilters
                        ? '請調整搜尋關鍵字或篩選條件後再試一次。'
                        : '目前系統尚無任何會員紀錄。'
                    }
                    emptyAction={
                      hasActiveFilters ? (
                        <button
                          type="button"
                          onClick={handleResetFilters}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#1E1B4B] px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-950"
                        >
                          <RotateCcw className="h-4 w-4" aria-hidden="true" />
                          <span>清除全部篩選條件</span>
                        </button>
                      ) : undefined
                    }
                  >
                    {/* 桌機版表格（lg 以上） */}
                    <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs lg:block">
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[1040px] border-collapse text-left text-sm">
                          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                            <tr>
                              <th className="px-4 py-3">帳號與角色</th>
                              <th className="px-4 py-3">商家與方案</th>
                              <th className="px-4 py-3">帳號／驗證狀態</th>
                              <th className="px-4 py-3">AI 配額與限流</th>
                              <th className="px-4 py-3 text-right">開團／訂單</th>
                              <th className="px-4 py-3">註冊時間</th>
                              <th className="px-4 py-3">管理操作</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {items.map((member) => {
                              const isSelf = user?.id === member.userId;
                              return (
                                <tr
                                  key={member.userId}
                                  className={`align-top transition hover:bg-slate-50/70 ${
                                    member.isSuspended ? 'bg-red-50/30' : ''
                                  }`}
                                >
                                  {/* 帳號與角色 */}
                                  <td className="px-4 py-3.5">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="font-semibold text-slate-900 break-all">
                                        {member.email}
                                      </span>
                                      {isSelf ? (
                                        <span className="rounded-full bg-[#1E1B4B] px-2 py-0.5 text-[10px] font-bold text-white">
                                          目前登入
                                        </span>
                                      ) : null}
                                    </div>
                                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                      <span
                                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${ROLE_BADGE_CLASSES[member.role]}`}
                                      >
                                        {ROLE_LABELS[member.role]}
                                      </span>
                                      {member.tenantId && !member.onboardingCompleted ? (
                                        <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-500">
                                          未完成引導
                                        </span>
                                      ) : null}
                                    </div>
                                  </td>

                                  {/* 商家與方案 */}
                                  <td className="px-4 py-3.5">
                                    {member.tenantId ? (
                                      <div className="space-y-1">
                                        <p className="font-semibold text-slate-900">
                                          {member.merchantName ?? '未設定商家名稱'}
                                        </p>
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          {member.planTier ? (
                                            <span
                                              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${PLAN_BADGE_CLASSES[member.planTier]}`}
                                            >
                                              {PLAN_TIER_LABELS[member.planTier]}
                                            </span>
                                          ) : null}
                                          {member.billingCycle ? (
                                            <span className="text-[11px] text-slate-500">
                                              {BILLING_CYCLE_LABELS[member.billingCycle]}
                                            </span>
                                          ) : null}
                                          {member.subscriptionStatus ? (
                                            <span className="text-[11px] text-slate-500">
                                              · {SUBSCRIPTION_STATUS_LABELS[member.subscriptionStatus]}
                                            </span>
                                          ) : null}
                                        </div>
                                        <p className="font-mono text-[11px] text-slate-400">
                                          {member.tenantId}
                                        </p>
                                      </div>
                                    ) : (
                                      <span className="text-xs text-slate-400">無綁定商家租戶</span>
                                    )}
                                  </td>

                                  {/* 帳號／驗證狀態 */}
                                  <td className="px-4 py-3.5">
                                    <div className="flex flex-col items-start gap-1.5">
                                      {member.isSuspended ? (
                                        <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-800">
                                          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                                          <span>停權中</span>
                                        </span>
                                      ) : (
                                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                          <span>正常啟用</span>
                                        </span>
                                      )}

                                      {member.emailVerified ? (
                                        <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                                          <MailCheck className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                                          <span>Email 已驗證</span>
                                        </span>
                                      ) : (
                                        <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                                          <Clock className="h-3 w-3" aria-hidden="true" />
                                          <span>Email 未驗證</span>
                                        </span>
                                      )}
                                    </div>
                                  </td>

                                  {/* AI 配額與限流 */}
                                  <td className="px-4 py-3.5 tabular-nums">
                                    {member.tenantId ? (
                                      <div className="space-y-1">
                                        <p className="text-xs text-slate-700">
                                          方案：
                                          <span className="font-bold text-slate-900">
                                            {(member.planAiRemaining ?? 0).toLocaleString('zh-TW')}
                                          </span>{' '}
                                          點
                                        </p>
                                        <p className="text-xs text-slate-700">
                                          加值：
                                          <span className="font-bold text-[#E85D2A]">
                                            {(member.addonAiRemaining ?? 0).toLocaleString('zh-TW')}
                                          </span>{' '}
                                          點
                                        </p>
                                        {member.isThrottled ? (
                                          <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-800">
                                            <Clock className="h-3 w-3" aria-hidden="true" />
                                            <span>
                                              限流至 {formatDateTime(member.aiThrottledUntil)}
                                            </span>
                                          </span>
                                        ) : (
                                          <span className="inline-block text-[11px] font-medium text-emerald-700">
                                            AI 正常放行
                                          </span>
                                        )}
                                      </div>
                                    ) : (
                                      <span className="text-xs text-slate-400">—</span>
                                    )}
                                  </td>

                                  {/* 開團／訂單數 */}
                                  <td className="px-4 py-3.5 text-right tabular-nums">
                                    {member.tenantId ? (
                                      <div className="space-y-0.5 text-xs">
                                        <p className="font-semibold text-slate-900">
                                          {member.campaignCount.toLocaleString('zh-TW')} 團
                                        </p>
                                        <p className="text-slate-500">
                                          {member.orderCount.toLocaleString('zh-TW')} 筆訂單
                                        </p>
                                      </div>
                                    ) : (
                                      <span className="text-xs text-slate-400">—</span>
                                    )}
                                  </td>

                                  {/* 註冊時間 */}
                                  <td className="px-4 py-3.5 text-xs tabular-nums text-slate-600">
                                    {formatDateTime(member.createdAt)}
                                  </td>

                                  {/* 管理操作 */}
                                  <td className="px-4 py-3.5">{renderMemberActions(member, true)}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* 行動裝置卡片列表（lg 以下） */}
                    <div className="space-y-3 lg:hidden">
                      {items.map((member) => {
                        const isSelf = user?.id === member.userId;
                        return (
                          <article
                            key={member.userId}
                            className={`rounded-2xl border bg-white p-4 shadow-2xs ${
                              member.isSuspended ? 'border-red-200 bg-red-50/20' : 'border-slate-200'
                            }`}
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <p className="font-bold text-slate-900 break-all">
                                    {member.email}
                                  </p>
                                  {isSelf ? (
                                    <span className="rounded-full bg-[#1E1B4B] px-2 py-0.5 text-[10px] font-bold text-white">
                                      目前登入
                                    </span>
                                  ) : null}
                                </div>
                                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${ROLE_BADGE_CLASSES[member.role]}`}
                                  >
                                    {ROLE_LABELS[member.role]}
                                  </span>
                                  {member.planTier ? (
                                    <span
                                      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${PLAN_BADGE_CLASSES[member.planTier]}`}
                                    >
                                      {PLAN_TIER_LABELS[member.planTier]}
                                    </span>
                                  ) : null}
                                </div>
                              </div>

                              <div className="flex flex-col items-end gap-1">
                                {member.isSuspended ? (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-800">
                                    <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>停權中</span>
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>正常啟用</span>
                                  </span>
                                )}
                                {member.emailVerified ? (
                                  <span className="text-[11px] font-semibold text-emerald-700">
                                    Email 已驗證
                                  </span>
                                ) : (
                                  <span className="text-[11px] font-semibold text-amber-700">
                                    Email 未驗證
                                  </span>
                                )}
                              </div>
                            </div>

                            <dl className="mt-3 grid grid-cols-2 gap-2.5 rounded-xl bg-slate-50 p-3 text-xs tabular-nums">
                              <div>
                                <dt className="text-slate-500">商家名稱</dt>
                                <dd className="mt-0.5 font-semibold text-slate-900">
                                  {member.merchantName ?? '無綁定商家'}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-slate-500">註冊時間</dt>
                                <dd className="mt-0.5 font-medium text-slate-700">
                                  {formatDateTime(member.createdAt)}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-slate-500">AI 剩餘配額（方案／加值）</dt>
                                <dd className="mt-0.5 font-semibold text-slate-900">
                                  {member.tenantId
                                    ? `${(member.planAiRemaining ?? 0).toLocaleString('zh-TW')} / ${(member.addonAiRemaining ?? 0).toLocaleString('zh-TW')} 點`
                                    : '—'}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-slate-500">開團數／訂單數</dt>
                                <dd className="mt-0.5 font-semibold text-slate-900">
                                  {member.tenantId
                                    ? `${member.campaignCount.toLocaleString('zh-TW')} 團 ／ ${member.orderCount.toLocaleString('zh-TW')} 單`
                                    : '—'}
                                </dd>
                              </div>
                            </dl>

                            {member.isThrottled ? (
                              <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-800 tabular-nums">
                                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>AI 限流中，解除時間：{formatDateTime(member.aiThrottledUntil)}</span>
                              </div>
                            ) : null}

                            <div className="mt-3 border-t border-slate-100 pt-3">
                              {renderMemberActions(member)}
                            </div>
                          </article>
                        );
                      })}
                    </div>

                    {/* 分頁控制列 */}
                    {totalPages > 1 ? (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-2xs">
                        <p className="text-xs font-medium text-slate-600 tabular-nums">
                          目前顯示第 {page} 頁，共 {totalPages} 頁（總計{' '}
                          {totalCount.toLocaleString('zh-TW')} 筆）
                        </p>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={page <= 1}
                            onClick={() => setPage((p) => Math.max(1, p - 1))}
                            className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                            <span>上一頁</span>
                          </button>
                          <button
                            type="button"
                            disabled={page >= totalPages}
                            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                            className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <span>下一頁</span>
                            <ChevronRight className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </StateContainer>
                </section>
              </div>
            ) : null}
          </StateContainer>
        )}
      </div>

      {/* 高風險管理操作統一二次確認彈窗（強制輸入 CONFIRM 與 5–200 字稽核原因） */}
      {modalConfig ? (
        <ConfirmModal
          open={actionModal !== null}
          mode={modalConfig.mode}
          title={modalConfig.title}
          description={modalConfig.description}
          details={modalConfig.details}
          confirmLabel={modalConfig.confirmLabel}
          requireKeyword="CONFIRM"
          requireReason
          reasonPlaceholder={modalConfig.reasonPlaceholder}
          loading={isSubmittingAction}
          onCancel={() => {
            if (!isSubmittingAction) setActionModal(null);
          }}
          onConfirm={handleConfirmAction}
        />
      ) : null}
    </AdminShell>
  );
}
