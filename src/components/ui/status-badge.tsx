import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileEdit,
  Lock,
  ShieldAlert,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type {
  AiConfidence,
  CampaignStatus,
  FinopsKillSwitchMode,
  OrderStatus,
  TransactionStatus,
} from '@contracts/types/api';

type BadgeVariant =
  | OrderStatus
  | CampaignStatus
  | AiConfidence
  | FinopsKillSwitchMode
  | TransactionStatus
  | 'MATCHED';

interface BadgeConfig {
  label: string;
  classes: string;
  icon: 'check' | 'warn' | 'clock' | 'danger' | 'lock' | 'edit' | 'spark';
}

const BADGE_MAP: Record<BadgeVariant, BadgeConfig> = {
  // 訂單與對帳狀態
  PENDING_PAYMENT: {
    label: '待付款',
    classes: 'bg-slate-100 text-slate-700 border-slate-200',
    icon: 'clock',
  },
  REPORTED: {
    label: '已回報待核銷',
    classes: 'bg-amber-50 text-amber-800 border-amber-200',
    icon: 'clock',
  },
  MATCHED: {
    label: '精準吻合',
    classes: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    icon: 'check',
  },
  DISCREPANCY: {
    label: '異常待查',
    classes: 'bg-amber-100 text-amber-900 border-amber-300',
    icon: 'warn',
  },
  PAID: {
    label: '已收款',
    classes: 'bg-emerald-100 text-emerald-800 border-emerald-300',
    icon: 'check',
  },
  CANCELLED: {
    label: '已取消',
    classes: 'bg-slate-100 text-slate-600 border-slate-200',
    icon: 'danger',
  },
  // 開團活動狀態
  DRAFT: {
    label: '草稿',
    classes: 'bg-slate-100 text-slate-700 border-slate-200',
    icon: 'edit',
  },
  OPEN: {
    label: '進行中',
    classes: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    icon: 'spark',
  },
  CLOSED: {
    label: '已結單',
    classes: 'bg-slate-200 text-slate-700 border-slate-300',
    icon: 'lock',
  },
  // AI 信心度
  HIGH: {
    label: '高信心度',
    classes: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    icon: 'check',
  },
  MEDIUM: {
    label: '中信心度',
    classes: 'bg-amber-50 text-amber-800 border-amber-200',
    icon: 'warn',
  },
  LOW: {
    label: '低信心度／待確認',
    classes: 'bg-red-50 text-red-800 border-red-200',
    icon: 'danger',
  },
  // FinOps 熔斷狀態
  NORMAL: {
    label: '正常運作',
    classes: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    icon: 'check',
  },
  PAUSE_FREE: {
    label: '免費版 AI 暫停',
    classes: 'bg-amber-50 text-amber-900 border-amber-300',
    icon: 'warn',
  },
  GLOBAL_PAUSE: {
    label: '全站 AI 熔斷',
    classes: 'bg-red-100 text-red-900 border-red-300',
    icon: 'danger',
  },
  // 金流交易狀態
  PENDING: {
    label: '處理中',
    classes: 'bg-amber-50 text-amber-800 border-amber-200',
    icon: 'clock',
  },
  FAILED: {
    label: '付款失敗',
    classes: 'bg-red-50 text-red-800 border-red-200',
    icon: 'danger',
  },
  REFUNDED: {
    label: '已退款',
    classes: 'bg-slate-100 text-slate-700 border-slate-200',
    icon: 'lock',
  },
};

function renderIcon(type: BadgeConfig['icon']) {
  const cls = 'h-3.5 w-3.5 shrink-0';
  switch (type) {
    case 'check':
      return <CheckCircle2 className={cls} aria-hidden="true" />;
    case 'warn':
      return <AlertTriangle className={cls} aria-hidden="true" />;
    case 'clock':
      return <Clock className={cls} aria-hidden="true" />;
    case 'danger':
      return <XCircle className={cls} aria-hidden="true" />;
    case 'lock':
      return <Lock className={cls} aria-hidden="true" />;
    case 'edit':
      return <FileEdit className={cls} aria-hidden="true" />;
    case 'spark':
      return <Sparkles className={cls} aria-hidden="true" />;
    default:
      return <ShieldAlert className={cls} aria-hidden="true" />;
  }
}

export function StatusBadge({
  status,
  customLabel,
}: {
  readonly status: BadgeVariant;
  readonly customLabel?: string;
}) {
  const cfg = BADGE_MAP[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold leading-none ${cfg.classes}`}
    >
      {renderIcon(cfg.icon)}
      <span>{customLabel ?? cfg.label}</span>
    </span>
  );
}
