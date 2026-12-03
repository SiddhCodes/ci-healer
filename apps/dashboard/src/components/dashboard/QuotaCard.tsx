import { Link } from "react-router";
import { ProgressRing } from "../ui/ProgressRing";

interface QuotaCardProps {
  plan?: "free" | "byok" | "pro";
  quotaUsed: number;
  quotaLimit: number;
  repoCount: number;
  totalAnalyzed: number;
  totalPrsOpened: number;
}

export function QuotaCard({
  plan,
  quotaUsed,
  quotaLimit,
  repoCount,
  totalAnalyzed,
  totalPrsOpened,
}: QuotaCardProps) {
  const quotaProgress =
    plan === "byok" ? 1 : quotaLimit > 0 ? quotaUsed / quotaLimit : 0;

  return (
    <div className="rounded-[8px] border border-[#ebebeb] bg-[#ffffff] p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-[14px] font-semibold text-[#171717]">
          Monthly Quota
        </h2>
        <Link
          to="/settings"
          className="inline-flex h-7 items-center rounded-[6px] bg-[#171717] px-2.5 text-[12px] font-medium text-white transition hover:bg-[#333333]"
        >
          {plan === "byok"
            ? "BYOK Active"
            : plan === "pro"
              ? "Pro Plan"
              : "BYOK Unlimited"}
        </Link>
      </div>

      <div className="mt-4 divide-y divide-[#ebebeb]">
        <div className="flex items-center justify-between py-2.5 text-[13px]">
          <span className="flex items-center gap-2.5 text-[#666666]">
            <ProgressRing progress={quotaProgress} />
            Monthly Heals Used
          </span>
          <span className="font-medium text-[#171717] tabular-nums">
            {plan === "byok" ? `${quotaUsed} / ∞` : `${quotaUsed} / ${quotaLimit}`}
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
    </div>
  );
}
