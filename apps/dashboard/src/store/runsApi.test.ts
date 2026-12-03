import type {
  DiagnosisStreamEvent,
  PaginatedRunsResponseDto,
} from "@ci-healer/shared";
import { describe, expect, it } from "vitest";
import { applyDiagnosisStreamEventToRunsCache } from "./runsApi";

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
