import type { RunListItemDto } from "@ci-healer/shared";
import { ExternalLink, GitBranch, GitPullRequestDraft } from "lucide-react";
import { formatRelativeTime } from "../../utils/time";
import { CategoryBadge, StatusBadge } from "../ui/Badge";

export type RunsStatusFilter = "all" | "pr_opened" | "running" | "failed";

interface RunsListProps {
  runs: RunListItemDto[];
  totalCount?: number;
  meanLatencyMs: number;
  page: number;
  totalPages: number;
  onPageChange: (nextPage: number) => void;
  onInspectRun: (runId: string) => void;
  statusFilter?: RunsStatusFilter;
  onStatusFilterChange?: (nextFilter: RunsStatusFilter) => void;
  showStatusFilters?: boolean;
}

const STATUS_OPTIONS: { id: RunsStatusFilter; label: string }[] = [
  { id: "all", label: "All Runs" },
  { id: "pr_opened", label: "PR Opened" },
  { id: "running", label: "Running" },
  { id: "failed", label: "Failed" },
];

export function RunsList({
  runs,
  totalCount,
  meanLatencyMs,
  page,
  totalPages,
  onPageChange,
  onInspectRun,
  statusFilter = "all",
  onStatusFilterChange,
  showStatusFilters = false,
}: RunsListProps) {
  return (
    <section className="rounded-[8px] border border-[#ebebeb] bg-[#ffffff]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ebebeb] px-4 py-3">
        <h2 className="text-[14px] font-semibold text-[#171717]">
          {showStatusFilters ? "All Diagnosis Runs" : "Recent Diagnosis Runs"}
        </h2>

        <div className="flex flex-wrap items-center gap-3">
          {showStatusFilters && onStatusFilterChange ? (
            <div className="flex items-center gap-1">
              {STATUS_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => onStatusFilterChange(option.id)}
                  className={`h-7 rounded-[6px] border px-2.5 text-[12px] font-medium transition ${
                    statusFilter === option.id
                      ? "border-[#171717] bg-[#171717] text-white"
                      : "border-[#ebebeb] bg-[#ffffff] text-[#666666] hover:bg-[#f2f2f2] hover:text-[#171717]"
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          ) : null}

          <span className="text-[12px] text-[#666666] tabular-nums">
            {totalCount ?? runs.length} total runs · {meanLatencyMs} ms avg
          </span>
        </div>
      </div>

      {runs.length === 0 ? (
        <div className="px-4 py-10 text-center text-[13px] text-[#8f8f8f]">
          No diagnosis runs match the current filters.
        </div>
      ) : (
        <div className="divide-y divide-[#ebebeb]">
          {runs.map((run) => (
            <div
              key={run.id}
              onClick={() => onInspectRun(run.id)}
              className="flex cursor-pointer flex-col justify-between gap-3 px-4 py-3.5 transition hover:bg-[#fafafa] sm:flex-row sm:items-center"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[14px] font-medium text-[#171717]">
                    {run.repoFullName}
                  </span>
                  <span className="text-[13px] text-[#666666]">
                    {run.workflowName} #{run.workflowRunId}
                  </span>
                  <CategoryBadge category={run.failureCategory} />
                </div>

                <p className="truncate text-[13px] text-[#666666]">
                  {run.rootCauseTitle ?? "Analyzing CI logs..."}
                </p>

                <div className="flex flex-wrap items-center gap-3 text-[12px] text-[#8f8f8f] tabular-nums">
                  <span className="inline-flex items-center gap-1">
                    <GitBranch className="h-3 w-3" />
                    {run.headBranch || run.headSha.slice(0, 7)}
                  </span>
                  <span>
                    {run.latencyMs !== null ? `${run.latencyMs} ms` : "—"}
                  </span>
                  <span>{formatRelativeTime(run.createdAt)}</span>
                </div>
              </div>

              <div
                className="flex shrink-0 items-center gap-2"
                onClick={(e) => e.stopPropagation()}
              >
                {run.draftPrUrl ? (
                  <a
                    href={run.draftPrUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[#ebebeb] bg-[#ffffff] px-2.5 text-[12px] font-medium text-[#171717] transition hover:bg-[#f2f2f2]"
                  >
                    <GitPullRequestDraft className="h-3.5 w-3.5 text-[#15803d]" />
                    PR #{run.draftPrNumber}
                    <ExternalLink className="h-3 w-3 text-[#8f8f8f]" />
                  </a>
                ) : null}
                <StatusBadge status={run.status} />
                <button
                  type="button"
                  onClick={() => onInspectRun(run.id)}
                  className="inline-flex h-7 items-center rounded-[6px] border border-[#ebebeb] bg-[#ffffff] px-2.5 text-[12px] font-medium text-[#171717] transition hover:bg-[#f2f2f2]"
                >
                  Inspect Patch
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {totalPages > 1 ? (
        <div className="flex items-center justify-between border-t border-[#ebebeb] bg-[#fafafa] px-4 py-2.5 text-[12px] text-[#666666] tabular-nums">
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => onPageChange(Math.max(1, page - 1))}
              className="rounded-[6px] border border-[#ebebeb] bg-[#ffffff] px-2.5 py-1 text-[#171717] hover:bg-[#f2f2f2] disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => onPageChange(page + 1)}
              className="rounded-[6px] border border-[#ebebeb] bg-[#ffffff] px-2.5 py-1 text-[#171717] hover:bg-[#f2f2f2] disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
