import type { EdgeComparison } from "../lib/detector";

interface AddressDiffProps {
  readonly candidateLabel: string;
  readonly targetLabel: string;
  readonly comparison: EdgeComparison;
  readonly compact?: boolean;
}

export function AddressDiff({
  candidateLabel,
  targetLabel,
  comparison,
  compact = false,
}: AddressDiffProps) {
  const { candidateSegments, targetSegments, prefixMatch, suffixMatch } = comparison;

  return (
    <div className="space-y-3">
      <div>
        <div className="flex items-baseline justify-between gap-2 text-xs text-[var(--text-muted)] mb-1">
          <span className="font-medium text-[var(--danger)]">{candidateLabel}</span>
          <span>
            Copies {prefixMatch} start + {suffixMatch} end chars
          </span>
        </div>
        <div
          className={`font-mono-addr rounded-lg border border-[var(--danger-line)] bg-[var(--danger-surface)] px-3 py-2.5 break-all leading-relaxed ${
            compact ? "text-xs" : "text-xs sm:text-sm"
          }`}
        >
          <span className="rounded bg-[var(--danger)] px-1 py-0.5 font-semibold text-white">
            {candidateSegments.prefix}
          </span>
          <span className="text-[var(--danger)] px-0.5">{candidateSegments.middle}</span>
          <span className="rounded bg-[var(--danger)] px-1 py-0.5 font-semibold text-white">
            {candidateSegments.suffix}
          </span>
        </div>
      </div>

      <div>
        <div className="flex items-baseline justify-between gap-2 text-xs text-[var(--text-muted)] mb-1">
          <span className="font-medium text-[var(--safe)]">{targetLabel}</span>
          <span>Verified on-chain</span>
        </div>
        <div
          className={`font-mono-addr rounded-lg border border-[var(--safe-line)] bg-[var(--safe-surface)] px-3 py-2.5 break-all leading-relaxed ${
            compact ? "text-xs" : "text-xs sm:text-sm"
          }`}
        >
          <span className="rounded bg-[var(--safe)] px-1 py-0.5 font-semibold text-white">
            {targetSegments.prefix}
          </span>
          <span className="text-[var(--text)] px-0.5">{targetSegments.middle}</span>
          <span className="rounded bg-[var(--safe)] px-1 py-0.5 font-semibold text-white">
            {targetSegments.suffix}
          </span>
        </div>
      </div>
    </div>
  );
}
