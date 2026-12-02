import type { RunListItemDto } from "@ci-healer/shared";
import { Check, Terminal } from "lucide-react";
import { formatRelativeTime } from "../../utils/time";

export interface ConnectedRepoItem {
  id: number;
  fullName: string;
  owner: string;
  name: string;
}

function RepoStatusRing({ latestRun }: { latestRun?: RunListItemDto }) {
  if (!latestRun) {
    return (
      <span
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#ebebeb] bg-[#fafafa]"
        title="Listening for workflow runs"
      >
        <span className="h-2 w-2 rounded-full bg-[#c9c9c9]" />
      </span>
    );
  }

  if (latestRun.status === "queued" || latestRun.status === "processing") {
    return (
      <span
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#bfdbfe] bg-[#eff6ff]"
        title="Diagnosis running"
      >
        <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[#0070f3]" />
      </span>
    );
  }

  if (latestRun.status === "failed") {
    return (
      <span
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#fecaca] bg-[#fef2f2] text-[12px] font-semibold text-[#b91c1c]"
        title="Latest run failed"
      >
        !
      </span>
    );
  }

  return (
    <span
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#bbf7d0] bg-[#f0fdf4] text-[#15803d]"
      title="Latest diagnosis succeeded"
    >
      <Check className="h-4 w-4" />
    </span>
  );
}

interface RepoCardProps {
  repo: ConnectedRepoItem;
  latestRun?: RunListItemDto;
  isSelected: boolean;
  onToggle: () => void;
}

export function RepoCard({
  repo,
  latestRun,
  isSelected,
  onToggle,
}: RepoCardProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={`flex h-[124px] flex-col justify-between rounded-[8px] border bg-[#ffffff] p-4 text-left transition ${
        isSelected
          ? "border-[#171717]"
          : "border-[#ebebeb] hover:border-[#c9c9c9]"
      }`}
    >
      <div className="flex w-full items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-[#ebebeb] bg-[#fafafa] text-[#171717]">
            <Terminal className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-[14px] font-semibold text-[#171717]">
              {repo.name}
            </p>
            <p className="truncate text-[12px] text-[#666666]">
              {repo.fullName}
            </p>
          </div>
        </div>

        <RepoStatusRing latestRun={latestRun} />
      </div>

      <div className="w-full min-w-0">
        <p className="truncate text-[12px] text-[#666666]">
          {latestRun?.rootCauseTitle ?? "Listening for workflow_run failures"}
        </p>
        <p className="mt-0.5 truncate font-mono text-[11px] text-[#8f8f8f] tabular-nums">
          {latestRun
            ? `${latestRun.draftPrNumber ? `PR #${latestRun.draftPrNumber} · ` : ""}${latestRun.headBranch || "branch"} · ${latestRun.headSha.slice(0, 7)} · ${formatRelativeTime(latestRun.createdAt)}`
            : "Ready"}
        </p>
      </div>
    </button>
  );
}
