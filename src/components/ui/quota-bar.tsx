import Link from 'next/link';

interface QuotaBarProps {
  readonly label: string;
  readonly used: number;
  readonly limit: number;
  readonly unit?: string;
  readonly extraLabel?: string;
  readonly showUpgradeLink?: boolean;
}

export function QuotaBar({
  label,
  used,
  limit,
  unit = '次',
  extraLabel,
  showUpgradeLink = true,
}: QuotaBarProps) {
  const safeLimit = Math.max(1, limit);
  const percent = Math.min(100, Math.round((used / safeLimit) * 100));
  const isDanger = used >= safeLimit;
  const isWarn = !isDanger && percent >= 80;

  const barColor = isDanger
    ? 'bg-red-600'
    : isWarn
      ? 'bg-amber-500'
      : 'bg-[#E85D2A]';

  const textColor = isDanger
    ? 'text-red-700'
    : isWarn
      ? 'text-amber-700'
      : 'text-slate-700';

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="font-medium text-slate-700">{label}</span>
        <div className="flex items-center gap-2">
          <span className={`font-semibold tabular-nums ${textColor}`}>
            {used.toLocaleString('zh-TW')} / {limit.toLocaleString('zh-TW')} {unit}
          </span>
          {extraLabel ? (
            <span className="rounded-full bg-[#FFF3EE] px-2 py-0.5 text-xs font-semibold text-[#8F2D0B] tabular-nums">
              {extraLabel}
            </span>
          ) : null}
        </div>
      </div>

      <div
        role="progressbar"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${label} 使用率 ${percent}%`}
        className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200"
      >
        <div
          className={`h-full rounded-full transition-all duration-300 ${barColor}`}
          style={{ width: `${percent}%` }}
        />
      </div>

      {isDanger && showUpgradeLink ? (
        <div className="flex items-center justify-between pt-0.5 text-xs text-red-700">
          <span>已達方案上限</span>
          <Link
            href="/app/billing"
            className="font-semibold text-[#E85D2A] underline-offset-2 hover:underline"
          >
            立即升級／加值 →
          </Link>
        </div>
      ) : null}
    </div>
  );
}
