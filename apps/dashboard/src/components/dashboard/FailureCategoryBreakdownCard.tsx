import type { DashboardStatsDto, FailureCategory } from "@ci-healer/shared";
import { BarChart3 } from "lucide-react";
import { formatCategoryLabel } from "../ui/Badge";

const CATEGORY_BAR_COLORS: Record<FailureCategory, string> = {
  type_error: "bg-[#9333ea]",
  test_assertion: "bg-[#d97706]",
  build_error: "bg-[#dc2626]",
  lint_error: "bg-[#0284c7]",
  dependency_or_env: "bg-[#ea580c]",
  flaky_or_infra: "bg-[#737373]",
};

export function FailureCategoryBreakdownCard({
  stats,
  isLoading = false,
}: {
  stats?: DashboardStatsDto;
  isLoading?: boolean;
}) {
  const breakdown = stats?.failureCategoryBreakdown ?? [];
  const totalCategorized = breakdown.reduce((sum, item) => sum + item.count, 0);

  return (
    <div className="rounded-[8px] border border-[#ebebeb] bg-[#ffffff] p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-[14px] font-semibold text-[#171717]">
          <BarChart3 className="h-4 w-4 text-[#0070f3]" />
          Failure Breakdown
        </span>
        {stats?.topFailureCategory ? (
          <span className="rounded-full border border-[#ebebeb] bg-[#fafafa] px-2 py-0.5 text-[11px] font-medium text-[#666666]">
            Top: {formatCategoryLabel(stats.topFailureCategory.category)}
          </span>
        ) : null}
      </div>

      {isLoading ? (
        <p className="mt-3 text-[12px] text-[#8f8f8f]">
          Loading failure metrics...
        </p>
      ) : breakdown.length === 0 ? (
        <p className="mt-3 text-[12px] text-[#8f8f8f]">
          No diagnosed failures recorded yet.
        </p>
      ) : (
        <div className="mt-3 space-y-2.5">
          {breakdown.map((entry) => {
            const pct =
              totalCategorized > 0
                ? Math.round((entry.count / totalCategorized) * 100)
                : 0;
            return (
              <div key={entry.category} className="space-y-1">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-medium text-[#171717]">
                    {formatCategoryLabel(entry.category)}
                  </span>
                  <span className="text-[#666666] tabular-nums">
                    {entry.count} ({pct}%)
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#f2f2f2]">
                  <div
                    className={`h-full rounded-full transition-all ${CATEGORY_BAR_COLORS[entry.category]}`}
                    style={{ width: `${Math.max(pct, 4)}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
