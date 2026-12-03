import type {
  DashboardStatsDto,
  DiagnosisStreamEvent,
  FailureCategory,
  PaginatedRunsResponseDto,
  RunDetailDto,
  RunListItemDto,
} from "@ci-healer/shared";
import { API_BASE_URL, baseApi } from "./baseApi";
import {
  sseConnected,
  sseEventReceived,
  sseReconnecting,
} from "./telemetrySlice";

export interface GetRunsQueryParams {
  repoFullName?: string;
  failureCategory?: FailureCategory | "all";
  status?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export function doesRunMatchQueryFilters(
  run: RunListItemDto,
  params?: GetRunsQueryParams | void,
): boolean {
  if (
    params?.repoFullName &&
    params.repoFullName !== "all" &&
    run.repoFullName !== params.repoFullName
  ) {
    return false;
  }

  if (
    params?.failureCategory &&
    params.failureCategory !== "all" &&
    run.failureCategory !== params.failureCategory
  ) {
    return false;
  }

  if (params?.status && params.status !== "all") {
    if (params.status === "running") {
      if (run.status !== "queued" && run.status !== "processing") {
        return false;
      }
    } else if (run.status !== params.status) {
      return false;
    }
  }

  const q = params?.search?.trim().toLowerCase();
  if (q) {
    const matchesSearch =
      run.repoFullName.toLowerCase().includes(q) ||
      run.workflowName.toLowerCase().includes(q) ||
      run.headBranch.toLowerCase().includes(q) ||
      run.headSha.toLowerCase().includes(q) ||
      (run.rootCauseTitle?.toLowerCase().includes(q) ?? false);
    if (!matchesSearch) {
      return false;
    }
  }

  return true;
}

export function applyDiagnosisStreamEventToRunsCache(
  draft: PaginatedRunsResponseDto,
  payload: DiagnosisStreamEvent,
  arg?: GetRunsQueryParams | void,
): void {
  if (
    arg?.repoFullName &&
    arg.repoFullName !== "all" &&
    payload.repoFullName !== arg.repoFullName
  ) {
    return;
  }

  const existingIndex = draft.runs.findIndex(
    (run) =>
      run.id === payload.runRecordId ||
      (run.workflowRunId === payload.workflowRunId &&
        run.runAttempt === payload.runAttempt),
  );

  const previous =
    existingIndex >= 0 ? draft.runs[existingIndex] : undefined;

  const updatedItem: RunListItemDto = {
    id: payload.runRecordId,
    repoFullName: payload.repoFullName,
    workflowRunId: payload.workflowRunId,
    workflowName: payload.workflowName,
    runAttempt: payload.runAttempt,
    headSha: payload.headSha,
    headBranch: payload.headBranch,
    prNumber: payload.prNumber,
    htmlUrl: payload.htmlUrl,
    status: payload.status,
    failureCategory:
      payload.failureCategory ?? previous?.failureCategory ?? null,
    rootCauseTitle:
      payload.rootCauseTitle ?? previous?.rootCauseTitle ?? null,
    confidenceScore:
      payload.confidenceScore ?? previous?.confidenceScore ?? null,
    isAutoFixable:
      payload.isAutoFixable ?? previous?.isAutoFixable ?? null,
    latencyMs: payload.latencyMs ?? previous?.latencyMs ?? null,
    draftPrNumber:
      payload.draftPrNumber ?? previous?.draftPrNumber ?? null,
    draftPrUrl: payload.draftPrUrl ?? previous?.draftPrUrl ?? null,
    createdAt: previous?.createdAt ?? payload.timestamp,
    completedAt:
      payload.status === "completed" ||
      payload.status === "pr_opened" ||
      payload.status === "failed"
        ? payload.timestamp
        : null,
  };

  const matchesFilters = doesRunMatchQueryFilters(updatedItem, arg);

  if (existingIndex >= 0) {
    if (matchesFilters) {
      draft.runs[existingIndex] = updatedItem;
    } else {
      draft.runs.splice(existingIndex, 1);
      draft.pagination.total = Math.max(0, draft.pagination.total - 1);
      draft.pagination.totalPages =
        draft.pagination.total === 0
          ? 0
          : Math.ceil(draft.pagination.total / draft.pagination.limit);
    }
  } else if (matchesFilters && (!arg?.page || arg.page === 1)) {
    draft.runs.unshift(updatedItem);
    draft.pagination.total += 1;
    draft.pagination.totalPages = Math.ceil(
      draft.pagination.total / draft.pagination.limit,
    );
  }

  const wasTerminal =
    previous?.status === "completed" ||
    previous?.status === "pr_opened" ||
    previous?.status === "failed";
  const isTerminal =
    payload.status === "completed" ||
    payload.status === "pr_opened" ||
    payload.status === "failed";

  if (!wasTerminal && isTerminal) {
    draft.stats.totalRunsAnalyzed += 1;
    if (payload.status === "pr_opened") {
      draft.stats.autoFixPrsOpened += 1;
    }
  }
}

export const runsApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getRuns: builder.query<PaginatedRunsResponseDto, GetRunsQueryParams | void>(
      {
        query: (params) => {
          const search = new URLSearchParams();
          if (params?.repoFullName && params.repoFullName !== "all") {
            search.set("repoFullName", params.repoFullName);
          }
          if (params?.failureCategory && params.failureCategory !== "all") {
            search.set("failureCategory", params.failureCategory);
          }
          if (params?.status && params.status !== "all") {
            search.set("status", params.status);
          }
          if (params?.search && params.search.trim().length > 0) {
            search.set("search", params.search.trim());
          }
          if (params?.page) {
            search.set("page", String(params.page));
          }
          if (params?.limit) {
            search.set("limit", String(params.limit));
          }
          const qs = search.toString();
          return `/api/runs${qs ? `?${qs}` : ""}`;
        },
        providesTags: ["Runs"],
        async onCacheEntryAdded(
          arg,
          { updateCachedData, cacheDataLoaded, cacheEntryRemoved, dispatch },
        ) {
          if (
            typeof window === "undefined" ||
            typeof EventSource === "undefined"
          ) {
            return;
          }

          let eventSource: EventSource | undefined;
          try {
            await cacheDataLoaded;

            eventSource = new EventSource(
              `${API_BASE_URL}/api/events/stream`,
              { withCredentials: true },
            );

            const handleConnected = () => {
              dispatch(sseConnected());
            };

            const handleError = () => {
              dispatch(sseReconnecting());
            };

            const handleDiagnosisStatus = (event: MessageEvent<string>) => {
              try {
                const payload = JSON.parse(event.data) as DiagnosisStreamEvent;
                if (payload.type !== "diagnosis.status") return;

                dispatch(sseEventReceived(payload));

                if (
                  arg?.repoFullName &&
                  arg.repoFullName !== "all" &&
                  payload.repoFullName !== arg.repoFullName
                ) {
                  return;
                }

                updateCachedData((draft) => {
                  applyDiagnosisStreamEventToRunsCache(draft, payload, arg);
                });

                if (
                  payload.stage === "pr_opened" ||
                  payload.stage === "completed" ||
                  payload.stage === "failed"
                ) {
                  dispatch(
                    baseApi.util.invalidateTags([
                      { type: "Runs", id: payload.runRecordId },
                      { type: "Runs", id: "STATS" },
                      "User",
                    ]),
                  );
                }
              } catch {
                // Ignore malformed SSE event payloads.
              }
            };

            eventSource.addEventListener("open", handleConnected);
            eventSource.addEventListener("connected", handleConnected);
            eventSource.addEventListener("error", handleError);
            eventSource.addEventListener(
              "diagnosis.status",
              handleDiagnosisStatus as EventListener,
            );
          } catch {
            // Query cache removed before initial load completed.
          }

          await cacheEntryRemoved;
          eventSource?.close();
        },
      },
    ),

    getRunDetail: builder.query<RunDetailDto, string>({
      query: (id) => `/api/runs/${id}`,
      providesTags: (_result, _error, id) => [{ type: "Runs", id }],
    }),

    getStats: builder.query<DashboardStatsDto, void>({
      query: () => "/api/stats",
      providesTags: [{ type: "Runs", id: "STATS" }],
    }),
  }),
});

export const { useGetRunsQuery, useGetRunDetailQuery, useGetStatsQuery } = runsApi;
