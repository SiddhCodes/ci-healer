import { DiagnosisReport, WorkflowRunRecord } from "@ci-healer/db";
import type { CiDiagnosisJob, DiagnosisResult } from "@ci-healer/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TenantQuotaResolution } from "../services/quota.js";
import type { WorkerDependencies } from "../types.js";
import { processDiagnosisJob } from "./diagnosis.processor.js";

function createSampleJob(overrides: Partial<CiDiagnosisJob> = {}): {
  id: string;
  attemptsMade: number;
  data: CiDiagnosisJob;
} {
  return {
    id: "424242-500-1",
    attemptsMade: 0,
    data: {
      installationId: 100,
      repoOwner: "acme",
      repoName: "app",
      repoFullName: "acme/app",
      workflowRunId: 500,
      workflowName: "CI",
      runAttempt: 1,
      headSha: "abc123def456",
      headBranch: "feat/fix-build",
      prNumber: 12,
      htmlUrl: "https://github.com/acme/app/actions/runs/500",
      ...overrides,
    },
  };
}

function createAllowedPolicy(
  overrides: Partial<TenantQuotaResolution> = {},
): TenantQuotaResolution {
  return {
    allowed: true,
    ownerLogin: "acme",
    userGithubId: "gh-1",
    userPlan: "free",
    monthlyLimit: 20,
    installationSettings: {
      autoDraftPr: true,
      protectedPaths: [".env*", "pnpm-lock.yaml"],
      allowedCategories: [],
    },
    ...overrides,
  };
}

function createSampleDiagnosis(
  overrides: Partial<DiagnosisResult> = {},
): DiagnosisResult {
  return {
    failureCategory: "type_error",
    rootCauseTitle: "Return number instead of string in add()",
    rootCauseExplanation:
      "src/math.ts returns a string literal where a number is expected.",
    confidenceScore: 0.94,
    isAutoFixable: true,
    patches: [
      {
        filePath: "src/math.ts",
        originalSnippet: "  return 'bad';",
        replacementSnippet: "  return a + b;",
        rationale: "Return numeric sum matching the function signature.",
      },
    ],
    ...overrides,
  };
}

function createStubDependencies(
  overrides: Partial<WorkerDependencies> = {},
): WorkerDependencies {
  return {
    createCachedInstallationOctokit: vi.fn().mockResolvedValue({} as never),
    fetchFailedJobLogs: vi.fn().mockResolvedValue([
      {
        jobId: 11,
        jobName: "typecheck",
        failedSteps: ["Run tsc"],
        rawLog: "src/math.ts(2,3): error TS2322: Type 'string' is not assignable to type 'number'.",
      },
    ]),
    sanitizeLogs: vi.fn().mockReturnValue([
      {
        jobId: 11,
        jobName: "typecheck",
        failedSteps: ["Run tsc"],
        sanitizedLog: "src/math.ts(2,3): error TS2322",
        originalLineCount: 20,
        keptLineCount: 1,
        truncated: true,
      },
    ]),
    extractStackLocations: vi
      .fn()
      .mockReturnValue([{ filePath: "src/math.ts", line: 2, column: 3 }]),
    fetchReferencedFiles: vi.fn().mockResolvedValue([
      {
        filePath: "src/math.ts",
        targetLine: 2,
        startLine: 1,
        endLine: 3,
        snippet: "1: export function add(a: number, b: number): number {\n2:   return 'bad';\n3: }",
      },
    ]),
    fetchCommitAndPrContext: vi.fn().mockResolvedValue({
      commitSha: "abc123def456",
      commitMessage: "feat: add helper",
      commitFiles: [
        {
          filename: "src/math.ts",
          status: "modified",
          additions: 1,
          deletions: 1,
          changes: 2,
        },
      ],
      prNumber: 12,
      prFiles: [],
    }),
    diagnoseFailure: vi.fn().mockResolvedValue({
      diagnosis: createSampleDiagnosis(),
      usage: { promptTokens: 420, candidatesTokens: 95 },
      latencyMs: 850,
      model: "gemini-2.5-flash",
    }),
    postDiagnosisComment: vi.fn().mockResolvedValue({
      commentId: 7001,
      commentUrl: "https://github.com/acme/app/pull/12#issuecomment-7001",
      updated: false,
    }),
    createFixPr: vi.fn().mockResolvedValue({
      created: true,
      branchName: "ci-healer/fix-500-attempt-1",
      prNumber: 42,
      prUrl: "https://github.com/acme/app/pull/42",
    }),
    checkTenantPolicyAndQuota: vi
      .fn()
      .mockResolvedValue(createAllowedPolicy()),
    consumeTenantQuota: vi.fn().mockResolvedValue({ charged: true }),
    rollbackTenantQuota: vi.fn().mockResolvedValue(undefined),
    fetchRepoConfig: vi.fn().mockResolvedValue({
      enabled: true,
      branches: [],
      ignorePaths: [],
      draftPr: true,
      maxFilesPerPatch: 3,
    }),
    publishEvent: vi.fn().mockResolvedValue(1),
    ...overrides,
  };
}

describe("processDiagnosisJob orchestration", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("orchestrates happy path from quota check to Draft Fix PR and persists pr_opened without rollback", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const runRecordSpy = vi
      .spyOn(WorkflowRunRecord, "findOneAndUpdate")
      .mockResolvedValue({
        _id: { toString: () => "run-record-1" },
      } as never);
    const reportSpy = vi
      .spyOn(DiagnosisReport, "findOneAndUpdate")
      .mockResolvedValue({} as never);

    const deps = createStubDependencies();
    const result = await processDiagnosisJob(createSampleJob(), deps);

    expect(result.status).toBe("pr_opened");
    expect(result.draftPrUrl).toBe("https://github.com/acme/app/pull/42");
    expect(deps.checkTenantPolicyAndQuota).toHaveBeenCalledWith(100, {
      redisClient: undefined,
    });
    expect(deps.fetchFailedJobLogs).toHaveBeenCalledTimes(1);
    expect(deps.sanitizeLogs).toHaveBeenCalledTimes(1);
    expect(deps.diagnoseFailure).toHaveBeenCalledTimes(1);
    expect(deps.consumeTenantQuota).toHaveBeenCalledTimes(1);
    expect(deps.postDiagnosisComment).toHaveBeenCalledTimes(1);
    expect(deps.createFixPr).toHaveBeenCalledTimes(1);
    expect(deps.rollbackTenantQuota).not.toHaveBeenCalled();

    expect(reportSpy).toHaveBeenCalledWith(
      { repoFullName: "acme/app", workflowRunId: 500, runAttempt: 1 },
      expect.objectContaining({
        $set: expect.objectContaining({
          failureCategory: "type_error",
          draftPrNumber: 42,
          draftPrUrl: "https://github.com/acme/app/pull/42",
        }),
      }),
      { upsert: true, new: true },
    );
    expect(runRecordSpy).toHaveBeenLastCalledWith(
      { repoFullName: "acme/app", workflowRunId: 500, runAttempt: 1 },
      expect.objectContaining({
        $set: expect.objectContaining({
          status: "pr_opened",
        }),
      }),
      { new: true },
    );

    const emittedStages = (
      deps.publishEvent as ReturnType<typeof vi.fn>
    ).mock.calls.map(([, payload]) => JSON.parse(String(payload)).stage);
    expect(emittedStages).toEqual([
      "queued",
      "processing",
      "diagnosed",
      "pr_opened",
    ]);
  });

  it("rolls back charged quota and records failure when post-charge PR creation fails", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const runRecordSpy = vi
      .spyOn(WorkflowRunRecord, "findOneAndUpdate")
      .mockResolvedValue({
        _id: { toString: () => "run-record-2" },
      } as never);

    const policy = createAllowedPolicy();
    const deps = createStubDependencies({
      checkTenantPolicyAndQuota: vi.fn().mockResolvedValue(policy),
      consumeTenantQuota: vi.fn().mockResolvedValue({ charged: true }),
      createFixPr: vi
        .fn()
        .mockRejectedValue(new Error("GitHub Git Data API 500")),
    });

    await expect(processDiagnosisJob(createSampleJob(), deps)).rejects.toThrow(
      "GitHub Git Data API 500",
    );

    expect(deps.consumeTenantQuota).toHaveBeenCalledTimes(1);
    expect(deps.rollbackTenantQuota).toHaveBeenCalledWith(policy, {
      chargeKey: "424242-500-1",
      redisClient: undefined,
    });
    expect(runRecordSpy).toHaveBeenLastCalledWith(
      { repoFullName: "acme/app", workflowRunId: 500, runAttempt: 1 },
      expect.objectContaining({
        $set: expect.objectContaining({
          status: "failed",
          errorMessage: "GitHub Git Data API 500",
        }),
      }),
    );

    const emittedStages = (
      deps.publishEvent as ReturnType<typeof vi.fn>
    ).mock.calls.map(([, payload]) => JSON.parse(String(payload)).stage);
    expect(emittedStages).toEqual([
      "queued",
      "processing",
      "diagnosed",
      "failed",
    ]);
  });

  it("does not charge quota or create a PR and records failure when Gemini diagnosis throws", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const runRecordSpy = vi
      .spyOn(WorkflowRunRecord, "findOneAndUpdate")
      .mockResolvedValue({
        _id: { toString: () => "run-record-3" },
      } as never);

    const deps = createStubDependencies({
      diagnoseFailure: vi
        .fn()
        .mockRejectedValue(new Error("Gemini API timeout (504)")),
    });

    await expect(processDiagnosisJob(createSampleJob(), deps)).rejects.toThrow(
      "Gemini API timeout (504)",
    );

    expect(deps.consumeTenantQuota).not.toHaveBeenCalled();
    expect(deps.rollbackTenantQuota).not.toHaveBeenCalled();
    expect(deps.postDiagnosisComment).not.toHaveBeenCalled();
    expect(deps.createFixPr).not.toHaveBeenCalled();
    expect(runRecordSpy).toHaveBeenLastCalledWith(
      { repoFullName: "acme/app", workflowRunId: 500, runAttempt: 1 },
      expect.objectContaining({
        $set: expect.objectContaining({
          status: "failed",
          errorMessage: "Gemini API timeout (504)",
        }),
      }),
    );
  });

  it("short-circuits before log extraction, Gemini, or PR creation when quota check denies access", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const runRecordSpy = vi
      .spyOn(WorkflowRunRecord, "findOneAndUpdate")
      .mockResolvedValue({
        _id: { toString: () => "run-record-4" },
      } as never);

    const deps = createStubDependencies({
      checkTenantPolicyAndQuota: vi.fn().mockResolvedValue(
        createAllowedPolicy({
          allowed: false,
          reason: "Monthly diagnosis quota (20) exceeded for plan 'free'",
        }),
      ),
    });

    const result = await processDiagnosisJob(createSampleJob(), deps);

    expect(result).toEqual({ workflowRunId: 500, status: "failed" });
    expect(deps.createCachedInstallationOctokit).not.toHaveBeenCalled();
    expect(deps.fetchFailedJobLogs).not.toHaveBeenCalled();
    expect(deps.diagnoseFailure).not.toHaveBeenCalled();
    expect(deps.consumeTenantQuota).not.toHaveBeenCalled();
    expect(deps.createFixPr).not.toHaveBeenCalled();
    expect(deps.rollbackTenantQuota).not.toHaveBeenCalled();
    expect(runRecordSpy).toHaveBeenLastCalledWith(
      { repoFullName: "acme/app", workflowRunId: 500, runAttempt: 1 },
      expect.objectContaining({
        $set: expect.objectContaining({
          status: "failed",
          errorMessage:
            "Monthly diagnosis quota (20) exceeded for plan 'free'",
        }),
      }),
    );
  });

  it("blocks Draft PR creation via source-only guardrails while completing diagnosis", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const runRecordSpy = vi
      .spyOn(WorkflowRunRecord, "findOneAndUpdate")
      .mockResolvedValue({
        _id: { toString: () => "run-record-5" },
      } as never);
    vi.spyOn(DiagnosisReport, "findOneAndUpdate").mockResolvedValue(
      {} as never,
    );

    const deps = createStubDependencies({
      diagnoseFailure: vi.fn().mockResolvedValue({
        diagnosis: createSampleDiagnosis({
          patches: [
            {
              filePath: "src/math.test.ts",
              originalSnippet: "expect(add(1, 2)).toBe(3);",
              replacementSnippet: "expect(add(1, 2)).toBe('bad');",
              rationale: "Adjust test assertion.",
            },
          ],
        }),
        usage: { promptTokens: 300, candidatesTokens: 70 },
        latencyMs: 620,
        model: "gemini-2.5-flash",
      }),
    });

    const result = await processDiagnosisJob(createSampleJob(), deps);

    expect(result.status).toBe("completed");
    expect(result.draftPrUrl).toBeUndefined();
    expect(deps.postDiagnosisComment).toHaveBeenCalledTimes(1);
    expect(deps.createFixPr).not.toHaveBeenCalled();
    expect(deps.rollbackTenantQuota).not.toHaveBeenCalled();
    expect(runRecordSpy).toHaveBeenLastCalledWith(
      { repoFullName: "acme/app", workflowRunId: 500, runAttempt: 1 },
      expect.objectContaining({
        $set: expect.objectContaining({
          status: "completed",
        }),
      }),
      { new: true },
    );
  });
});
