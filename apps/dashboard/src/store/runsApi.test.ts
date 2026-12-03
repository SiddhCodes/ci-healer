import type {
  DiagnosisStreamEvent,
  PaginatedRunsResponseDto,
} from "@ci-healer/shared";
import { configureStore } from "@reduxjs/toolkit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { baseApi } from "./baseApi";
import { applyDiagnosisStreamEventToRunsCache, runsApi } from "./runsApi";
import {
  resetSseConnectionForTest,
  subscribeToDiagnosisEvents,
} from "./sseConnection";
import { telemetrySlice } from "./telemetrySlice";

function createDraft(
  overrides: Partial<PaginatedRunsResponseDto> = {},
): PaginatedRunsResponseDto {
  return {
    runs: [],
    pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
    stats: {
      totalRunsAnalyzed: 0,
      meanLatencyMs: 0,
      autoFixPrsOpened: 0,
      topFailureCategory: null,
      failureCategoryBreakdown: [],
    },
    ...overrides,
  };
}

function createEvent(
  overrides: Partial<DiagnosisStreamEvent> = {},
): DiagnosisStreamEvent {
  return {
    type: "diagnosis.status",
    runRecordId: "run-new",
    installationId: 100,
    repoFullName: "acme/ci-healer",
    workflowRunId: 500,
    workflowName: "CI",
    runAttempt: 1,
    headSha: "deadbeef1234",
    headBranch: "feat/sse",
    prNumber: 12,
    htmlUrl: "https://github.com/acme/ci-healer/actions/runs/500",
    stage: "queued",
    status: "queued",
    timestamp: "2026-12-03T10:00:00.000Z",
    ...overrides,
  };
}

describe("applyDiagnosisStreamEventToRunsCache", () => {
  it("ignores new SSE runs that do not match active status filter without inflating total", () => {
    const draft = createDraft({
      pagination: { page: 1, limit: 50, total: 2, totalPages: 1 },
    });

    applyDiagnosisStreamEventToRunsCache(
      draft,
      createEvent({ status: "queued", stage: "queued" }),
      { status: "failed", page: 1, limit: 50 },
    );

    expect(draft.runs).toHaveLength(0);
    expect(draft.pagination.total).toBe(2);
  });

  it("removes an existing run when SSE updates its status out of the active status filter", () => {
    const draft = createDraft({
      runs: [
        {
          id: "run-1",
          repoFullName: "acme/ci-healer",
          workflowRunId: 500,
          workflowName: "CI",
          runAttempt: 1,
          headSha: "deadbeef1234",
          headBranch: "feat/sse",
          prNumber: 12,
          htmlUrl: "https://github.com/acme/ci-healer/actions/runs/500",
          status: "processing",
          failureCategory: null,
          rootCauseTitle: null,
          confidenceScore: null,
          isAutoFixable: null,
          latencyMs: null,
          draftPrNumber: null,
          draftPrUrl: null,
          createdAt: "2026-12-03T09:59:00.000Z",
          completedAt: null,
        },
      ],
      pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
    });

    applyDiagnosisStreamEventToRunsCache(
      draft,
      createEvent({
        runRecordId: "run-1",
        status: "completed",
        stage: "completed",
        rootCauseTitle: "Fixed lint issue",
      }),
      { status: "running", page: 1, limit: 50 },
    );

    expect(draft.runs).toHaveLength(0);
    expect(draft.pagination.total).toBe(0);
    expect(draft.pagination.totalPages).toBe(0);
    expect(draft.stats.totalRunsAnalyzed).toBe(1);
  });

  it("respects active search filter for new SSE runs", () => {
    const draft = createDraft({
      pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
    });

    applyDiagnosisStreamEventToRunsCache(
      draft,
      createEvent({ headBranch: "docs/readme", rootCauseTitle: "Missing semicolon" }),
      { search: "auth", page: 1, limit: 20 },
    );
    expect(draft.runs).toHaveLength(0);
    expect(draft.pagination.total).toBe(0);

    applyDiagnosisStreamEventToRunsCache(
      draft,
      createEvent({
        runRecordId: "run-auth",
        headBranch: "fix/auth-middleware",
      }),
      { search: "auth", page: 1, limit: 20 },
    );
    expect(draft.runs).toHaveLength(1);
    expect(draft.pagination.total).toBe(1);
  });
});

interface MockEventSourceInstance {
  url: string;
  options: EventSourceInit | undefined;
  close: ReturnType<typeof vi.fn>;
  emit: (type: string, data?: string) => void;
}

function installMockEventSource() {
  const instances: MockEventSourceInstance[] = [];

  const EventSourceMock = vi.fn(function (
    this: MockEventSourceInstance,
    url: string,
    options?: EventSourceInit,
  ) {
    const listeners = new Map<string, Set<(event: Event) => void>>();
    const close = vi.fn();

    const instance: MockEventSourceInstance = {
      url,
      options,
      close,
      emit(type: string, data?: string) {
        const event =
          data !== undefined
            ? new MessageEvent(type, { data })
            : new Event(type);
        for (const handler of listeners.get(type) ?? []) {
          handler(event);
        }
      },
    };

    Object.assign(instance, {
      addEventListener(type: string, handler: EventListener) {
        let set = listeners.get(type);
        if (!set) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(handler);
      },
      removeEventListener(type: string, handler: EventListener) {
        listeners.get(type)?.delete(handler);
      },
    });

    instances.push(instance);
    return instance;
  });

  vi.stubGlobal("EventSource", EventSourceMock);
  return { EventSourceMock, instances };
}

describe("reference-counted SSE EventSource manager", () => {
  afterEach(() => {
    resetSseConnectionForTest();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("shares a single EventSource across multiple subscribers and closes only on 1 -> 0", () => {
    const { EventSourceMock, instances } = installMockEventSource();
    const dispatch = vi.fn();
    const listenerA = vi.fn();
    const listenerB = vi.fn();

    const unsubA = subscribeToDiagnosisEvents(listenerA, dispatch);
    expect(EventSourceMock).toHaveBeenCalledTimes(1);
    expect(instances).toHaveLength(1);

    instances[0]!.emit("open");
    expect(dispatch).toHaveBeenCalledWith({
      type: "telemetry/sseConnected",
      payload: undefined,
    });

    const unsubB = subscribeToDiagnosisEvents(listenerB, dispatch);
    expect(EventSourceMock).toHaveBeenCalledTimes(1);

    const streamEvent = createEvent({
      runRecordId: "run-shared",
      stage: "processing",
      status: "processing",
    });
    instances[0]!.emit("diagnosis.status", JSON.stringify(streamEvent));

    expect(listenerA).toHaveBeenCalledTimes(1);
    expect(listenerA).toHaveBeenCalledWith(streamEvent);
    expect(listenerB).toHaveBeenCalledTimes(1);
    expect(listenerB).toHaveBeenCalledWith(streamEvent);

    unsubA();
    expect(instances[0]!.close).not.toHaveBeenCalled();

    unsubB();
    expect(instances[0]!.close).toHaveBeenCalledTimes(1);
  });

  it("shares one EventSource across distinct getRuns cache entries in RTK Query", async () => {
    vi.useFakeTimers();
    const { EventSourceMock, instances } = installMockEventSource();

    vi.stubGlobal(
      "Request",
      class MockRequest {
        url: string;
        init?: RequestInit;
        constructor(url: string, init?: RequestInit) {
          this.url = url;
          this.init = init;
        }
        clone() {
          return this;
        }
      },
    );

    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify(createDraft()), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const store = configureStore({
      reducer: {
        [baseApi.reducerPath]: baseApi.reducer,
        telemetry: telemetrySlice.reducer,
      },
      middleware: (getDefaultMiddleware) =>
        getDefaultMiddleware().concat(baseApi.middleware),
    });

    const subOverview = store.dispatch(
      runsApi.endpoints.getRuns.initiate({ page: 1, limit: 20 }),
    );
    const subRunsTab = store.dispatch(
      runsApi.endpoints.getRuns.initiate({
        page: 1,
        limit: 50,
        status: "running",
      }),
    );

    await Promise.all([subOverview, subRunsTab]);
    await vi.advanceTimersByTimeAsync(0);
    expect(EventSourceMock).toHaveBeenCalledTimes(1);

    const streamEvent = createEvent({
      runRecordId: "run-rtk-1",
      stage: "processing",
      status: "processing",
      rootCauseTitle: "Missing await on async call",
    });
    instances[0]!.emit("diagnosis.status", JSON.stringify(streamEvent));

    const overviewState = runsApi.endpoints.getRuns.select({
      page: 1,
      limit: 20,
    })(store.getState());
    const runsTabState = runsApi.endpoints.getRuns.select({
      page: 1,
      limit: 50,
      status: "running",
    })(store.getState());

    expect(overviewState.data?.runs).toHaveLength(1);
    expect(runsTabState.data?.runs).toHaveLength(1);
    expect(store.getState().telemetry.sseStatus).toBe("connected");

    subOverview.unsubscribe();
    await vi.advanceTimersByTimeAsync(65_000);
    expect(instances[0]!.close).not.toHaveBeenCalled();

    subRunsTab.unsubscribe();
    await vi.advanceTimersByTimeAsync(65_000);
    expect(instances[0]!.close).toHaveBeenCalledTimes(1);
  });
});
