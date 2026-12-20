import type { InstallationDto, RunListItemDto } from "@ci-healer/shared";
import { Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useOutletContext, useSearchParams } from "react-router";
import { FailureCategoryBreakdownCard } from "../components/dashboard/FailureCategoryBreakdownCard";
import { PatchDiffDrawer } from "../components/dashboard/PatchDiffDrawer";
import { QuotaCard } from "../components/dashboard/QuotaCard";
import {
  RepoCard,
  type ConnectedRepoItem,
} from "../components/dashboard/RepoCard";
import {
  RunsList,
  type RunsStatusFilter,
} from "../components/dashboard/RunsList";
import { TelemetryCard } from "../components/dashboard/TelemetryCard";
import type { AppOutletContext } from "../components/layout/AppLayout";
import { useKeyboardShortcut } from "../hooks/useKeyboardShortcut";
import { useGetQuotaQuery } from "../store/authApi";
import { GITHUB_APP_SLUG } from "../store/baseApi";
import { useGetInstallationsQuery } from "../store/installationsApi";
import { useGetRunsQuery, useGetStatsQuery } from "../store/runsApi";

const SEARCH_DEBOUNCE_MS = 300;
const ACTIVE_RUN_POLL_INTERVAL_MS = 15_000;
const OVERVIEW_PAGE_LIMIT = 20;
const RUNS_TAB_PAGE_LIMIT = 50;

/** Deduplicates connected repositories across all GitHub App installations. */
function collectUniqueRepos(
  installations: InstallationDto[] = [],
): ConnectedRepoItem[] {
  const list: ConnectedRepoItem[] = [];
  const seen = new Set<string>();
  for (const inst of installations) {
    for (const repo of inst.repositories) {
      if (seen.has(repo.fullName)) continue;
      seen.add(repo.fullName);
      const [owner = "", name = repo.fullName] = repo.fullName.split("/");
      list.push({ id: repo.id, fullName: repo.fullName, owner, name });
    }
  }
  return list;
}

/** Picks the most representative recent run per repository (preferring `pr_opened` over bot branches). */
function selectLatestRunByRepo(
  runs: RunListItemDto[],
): Map<string, RunListItemDto> {
  const grouped = new Map<string, RunListItemDto[]>();
  for (const run of runs) {
    const bucket = grouped.get(run.repoFullName) ?? [];
    bucket.push(run);
    grouped.set(run.repoFullName, bucket);
  }

  const map = new Map<string, RunListItemDto>();
  for (const [repoFullName, repoRuns] of grouped) {
    const nonBotRuns = repoRuns.filter(
      (run) => !run.headBranch.startsWith("ci-healer/fix-"),
    );
    const candidates = nonBotRuns.length > 0 ? nonBotRuns : repoRuns;
    const prOpenedRun = candidates.find((run) => run.status === "pr_opened");
    if (prOpenedRun) {
      map.set(repoFullName, prOpenedRun);
    } else if (candidates[0]) {
      map.set(repoFullName, candidates[0]);
    }
  }
  return map;
}

export function DashboardPage() {
  const { selectedRepo, setSelectedRepo, hasActiveRuns } =
    useOutletContext<AppOutletContext>();
  const [searchParams] = useSearchParams();
  const isRunsTab = searchParams.get("tab") === "runs";

  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<RunsStatusFilter>("all");
  const [page, setPage] = useState(1);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const installUrl = `https://github.com/apps/${GITHUB_APP_SLUG}/installations/new`;

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const { data: quota } = useGetQuotaQuery();
  const { data: installationsData } = useGetInstallationsQuery();
  const { data: statsData, isLoading: isStatsLoading } = useGetStatsQuery();
  const { data: runsData } = useGetRunsQuery(
    {
      repoFullName: selectedRepo,
      status: isRunsTab && statusFilter !== "all" ? statusFilter : undefined,
      search: debouncedSearch || undefined,
      page,
      limit: isRunsTab ? RUNS_TAB_PAGE_LIMIT : OVERVIEW_PAGE_LIMIT,
    },
    { pollingInterval: hasActiveRuns ? ACTIVE_RUN_POLL_INTERVAL_MS : 0 },
  );

  useEffect(() => {
    setPage(1);
  }, [selectedRepo, isRunsTab, debouncedSearch, statusFilter]);

  const focusToolbarSearch = useCallback(() => {
    searchInputRef.current?.focus();
  }, []);
  useKeyboardShortcut("/", focusToolbarSearch);

  const allRepos = useMemo(
    () => collectUniqueRepos(installationsData?.installations),
    [installationsData],
  );

  const runs = runsData?.runs ?? [];

  const latestRunByRepo = useMemo(() => selectLatestRunByRepo(runs), [runs]);

  const filteredRepos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allRepos.filter((repo) => {
      if (selectedRepo !== "all" && repo.fullName !== selectedRepo) {
        return false;
      }
      if (!q) return true;
      return repo.fullName.toLowerCase().includes(q);
    });
  }, [allRepos, selectedRepo, searchQuery]);

  return (
    <div className="pb-12">
      {/* Toolbar Row */}
      <div className="mt-6 flex flex-wrap items-center gap-[10px] px-6">
        <div className="flex h-[38px] min-w-[220px] flex-1 items-center gap-2 rounded-[6px] border border-[#ebebeb] bg-[#ffffff] px-3 focus-within:border-[#c9c9c9]">
          <Search className="h-4 w-4 shrink-0 text-[#8f8f8f]" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search repositories or diagnosis runs..."
            className="w-full bg-transparent text-[14px] text-[#171717] placeholder:text-[#8f8f8f] focus:outline-none"
          />
          <kbd className="inline-flex h-5 items-center rounded border border-[#ebebeb] bg-[#fafafa] px-1.5 font-mono text-[11px] text-[#8f8f8f]">
            /
          </kbd>
        </div>

        <a
          href={installUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-[38px] items-center rounded-full border border-[#ebebeb] bg-[#ffffff] px-4 text-[14px] font-medium text-[#171717] transition hover:bg-[#f2f2f2]"
        >
          Install GitHub App
        </a>
      </div>

      {isRunsTab ? (
        <div className="mt-6 px-6">
          <RunsList
            runs={runs}
            totalCount={runsData?.pagination.total ?? runs.length}
            meanLatencyMs={
              statsData?.meanLatencyMs ?? runsData?.stats.meanLatencyMs ?? 0
            }
            page={runsData?.pagination.page ?? 1}
            totalPages={runsData?.pagination.totalPages ?? 1}
            onPageChange={setPage}
            onInspectRun={setActiveRunId}
            statusFilter={statusFilter}
            onStatusFilterChange={setStatusFilter}
            showStatusFilters
          />
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-[22px] px-6 xl:grid-cols-[406px_1fr]">
          {/* Left Column (406px) */}
          <div className="space-y-4">
            <QuotaCard
              plan={quota?.plan}
              hasCustomKey={quota?.hasCustomKey}
              quotaUsed={quota?.used ?? 0}
              quotaLimit={quota ? quota.limit : 20}
              quotaResetAt={quota?.quotaResetAt}
              repoCount={allRepos.length}
              totalAnalyzed={
                statsData?.totalRunsAnalyzed ??
                runsData?.stats.totalRunsAnalyzed ??
                0
              }
              totalPrsOpened={
                statsData?.autoFixPrsOpened ??
                runsData?.stats.autoFixPrsOpened ??
                0
              }
            />
            <TelemetryCard latestRun={runs[0]} />
            <FailureCategoryBreakdownCard
              stats={statsData ?? runsData?.stats}
              isLoading={isStatsLoading && !runsData?.stats}
            />
          </div>

          {/* Right Column */}
          <div className="min-w-0 space-y-6">
            <section className="rounded-[8px] border border-[#ebebeb] bg-[#ffffff] p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-[14px] font-semibold text-[#171717]">
                  Connected Repositories
                </h2>
                {selectedRepo !== "all" ? (
                  <button
                    type="button"
                    onClick={() => setSelectedRepo("all")}
                    className="text-[12px] font-medium text-[#0070f3] hover:underline"
                  >
                    Clear repo filter
                  </button>
                ) : null}
              </div>

              {filteredRepos.length === 0 ? (
                <div className="rounded-[6px] border border-[#ebebeb] bg-[#fafafa] p-6 text-center text-[13px] text-[#666666]">
                  No connected repositories matched.{" "}
                  <a
                    href={installUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="font-medium text-[#0070f3] hover:underline"
                  >
                    Install GitHub App
                  </a>{" "}
                  to link repositories.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredRepos.map((repo) => (
                    <RepoCard
                      key={repo.fullName}
                      repo={repo}
                      latestRun={latestRunByRepo.get(repo.fullName)}
                      isSelected={selectedRepo === repo.fullName}
                      onToggle={() =>
                        setSelectedRepo(
                          selectedRepo === repo.fullName ? "all" : repo.fullName,
                        )
                      }
                    />
                  ))}
                </div>
              )}
            </section>

            <RunsList
              runs={runs}
              totalCount={runsData?.pagination.total ?? runs.length}
              meanLatencyMs={
                statsData?.meanLatencyMs ?? runsData?.stats.meanLatencyMs ?? 0
              }
              page={runsData?.pagination.page ?? 1}
              totalPages={runsData?.pagination.totalPages ?? 1}
              onPageChange={setPage}
              onInspectRun={setActiveRunId}
            />
          </div>
        </div>
      )}

      <PatchDiffDrawer
        runId={activeRunId}
        onClose={() => setActiveRunId(null)}
      />
    </div>
  );
}
