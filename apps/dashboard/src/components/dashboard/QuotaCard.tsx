import { Link } from "react-router";
import { ProgressRing } from "../ui/ProgressRing";

interface QuotaCardProps {
  plan?: "free" | "byok";
  hasCustomKey?: boolean;
  quotaUsed: number;
  quotaLimit: number | null;
  quotaResetAt?: string;
  repoCount: number;
  totalAnalyzed: number;
  totalPrsOpened: number;
}

function formatResetDate(isoDate?: string): string | null {
  if (!isoDate) return null;
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

export function QuotaCard({
  plan,
  hasCustomKey,
  quotaUsed,
  quotaLimit,
  quotaResetAt,
  repoCount,
  totalAnalyzed,
  totalPrsOpened,
}: QuotaCardProps) {
  const isByok = plan === "byok" || Boolean(hasCustomKey);
  const resolvedLimit = isByok ? null : (quotaLimit ?? 20);
  const isQuotaExhausted =
    resolvedLimit !== null && resolvedLimit > 0 && quotaUsed >= resolvedLimit;
  const quotaProgress = isByok
    ? 1
    : resolvedLimit && resolvedLimit > 0
      ? Math.min(1, quotaUsed / resolvedLimit)
      : 0;
  const resetLabel = !isByok ? formatResetDate(quotaResetAt) : null;

  return (
    <div className="rounded-[8px] border border-[#ebebeb] bg-[#ffffff] p-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-[14px] font-semibold text-[#171717]">
            Monthly Quota
          </h2>
          {isByok ? (
            <p className="text-[11px] text-[#666666]">
              Unlimited runs via your Gemini API key
            </p>
          ) : resetLabel ? (
            <p className="text-[11px] text-[#666666]">
              Resets {resetLabel} (UTC)
            </p>
          ) : null}
        </div>
        <Link
          to="/settings"
          className="inline-flex h-7 shrink-0 items-center rounded-[6px] bg-[#171717] px-2.5 text-[12px] font-medium text-white transition hover:bg-[#333333]"
        >
          {isByok ? "BYOK Active" : "Free · Add API Key"}
        </Link>
      </div>

      <div className="mt-4 divide-y divide-[#ebebeb]">
        <div className="flex items-center justify-between py-2.5 text-[13px]">
          <span className="flex items-center gap-2.5 text-[#666666]">
            <ProgressRing progress={quotaProgress} />
            Monthly Heals Used
          </span>
          <span
            className={`font-medium tabular-nums ${
              isQuotaExhausted ? "text-[#b91c1c]" : "text-[#171717]"
            }`}
          >
            {isByok || resolvedLimit === null
              ? `${quotaUsed} / ∞`
              : `${quotaUsed} / ${resolvedLimit}`}
          </span>
        </div>

        <div className="flex items-center justify-between py-2.5 text-[13px]">
          <span className="flex items-center gap-2.5 text-[#666666]">
            <ProgressRing progress={repoCount > 0 ? 1 : 0} />
            Connected Repositories
          </span>
          <span className="font-medium text-[#171717] tabular-nums">
            {repoCount}
          </span>
        </div>

        <div className="flex items-center justify-between py-2.5 text-[13px]">
          <span className="flex items-center gap-2.5 text-[#666666]">
            <ProgressRing
              progress={totalAnalyzed > 0 ? totalPrsOpened / totalAnalyzed : 0}
            />
            Draft PRs Opened
          </span>
          <span className="font-medium text-[#171717] tabular-nums">
            {totalPrsOpened}
          </span>
        </div>
      </div>

      {isQuotaExhausted ? (
        <p className="mt-3 rounded-[6px] border border-[#fecaca] bg-[#fef2f2] px-2.5 py-1.5 text-[12px] text-[#b91c1c]">
          Free monthly quota reached.{" "}
          <Link to="/settings" className="font-medium underline">
            Add your own Gemini API key
          </Link>{" "}
          for unlimited diagnoses.
        </p>
      ) : null}
    </div>
  );
}
