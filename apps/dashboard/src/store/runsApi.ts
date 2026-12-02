import type {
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
  page?: number;
  limit?: number;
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
                      payload.failureCategory ??
                      previous?.failureCategory ??
                      null,
                    rootCauseTitle:
                      payload.rootCauseTitle ?? previous?.rootCauseTitle ?? null,
                    confidenceScore:
                      payload.confidenceScore ??
                      previous?.confidenceScore ??
                      null,
                    isAutoFixable:
                      payload.isAutoFixable ?? previous?.isAutoFixable ?? null,
                    latencyMs: payload.latencyMs ?? previous?.latencyMs ?? null,
                    draftPrNumber:
                      payload.draftPrNumber ?? previous?.draftPrNumber ?? null,
                    draftPrUrl:
                      payload.draftPrUrl ?? previous?.draftPrUrl ?? null,
                    createdAt: previous?.createdAt ?? payload.timestamp,
                    completedAt:
                      payload.status === "completed" ||
                      payload.status === "pr_opened" ||
                      payload.status === "failed"
                        ? payload.timestamp
                        : null,
                  };

                  if (existingIndex >= 0) {
                    draft.runs[existingIndex] = updatedItem;
                  } else if (!arg?.page || arg.page === 1) {
                    draft.runs.unshift(updatedItem);
                    draft.pagination.total += 1;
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
                });

                if (
                  payload.stage === "pr_opened" ||
                  payload.stage === "completed" ||
                  payload.stage === "failed"
                ) {
                  dispatch(
                    baseApi.util.invalidateTags([
                      { type: "Runs", id: payload.runRecordId },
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
  }),
});

export const { useGetRunsQuery, useGetRunDetailQuery } = runsApi;
