import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_GEMINI_MODEL,
  diagnoseFailure,
  type DiagnoseFailureInput,
  type GeminiClientLike,
} from "./diagnoseFailure.js";

function createSampleInput(
  logOverride?: string,
): DiagnoseFailureInput {
  return {
    repoFullName: "acme/ci-healer",
    workflowName: "CI",
    headBranch: "feat/phase-3",
    headSha: "abc1234def5678",
    sanitizedJobs: [
      {
        jobId: 1001,
        jobName: "typecheck",
        failedSteps: ["Run tsc"],
        sanitizedLog:
          logOverride ??
          "src/math.ts(10,3): error TS2322: Type 'string' is not assignable to type 'number'.",
        originalLineCount: 10,
        keptLineCount: 1,
        truncated: false,
      },
    ],
    referencedFiles: [
      {
        filePath: "src/math.ts",
        targetLine: 10,
        startLine: 1,
        endLine: 15,
        snippet: "9: export function add(a: number, b: number): number {\n10:   return 'bad';\n11: }",
      },
    ],
    commitAndPrContext: {
      commitSha: "abc1234def5678",
      commitMessage: "feat: update math helper",
      commitFiles: [
        {
          filename: "src/math.ts",
          status: "modified",
          additions: 1,
          deletions: 1,
          changes: 2,
          patch: "@@ -9,3 +9,3 @@\n-  return a + b;\n+  return 'bad';",
        },
      ],
      prNumber: 42,
      prFiles: [],
    },
  };
}

describe("diagnoseFailure", () => {
  it("calls Gemini 2.5 Flash with JSON schema and validates structured output", async () => {
    const mockGenerateContent = vi.fn().mockResolvedValue({
      text: JSON.stringify({
        failureCategory: "type_error",
        rootCauseTitle: "Return type mismatch in add() in src/math.ts",
        rootCauseExplanation:
          "Function `add` in `src/math.ts` declares a `number` return type but returns the string literal `'bad'` introduced in commit `abc1234`.",
        confidenceScore: 0.96,
        isAutoFixable: true,
        patches: [
          {
            filePath: "src/math.ts",
            originalSnippet: "  return 'bad';",
            replacementSnippet: "  return a + b;",
            rationale: "Restore numeric return value matching the function signature.",
          },
        ],
      }),
      usageMetadata: {
        promptTokenCount: 420,
        candidatesTokenCount: 135,
      },
    });

    const mockClient: GeminiClientLike = {
      models: { generateContent: mockGenerateContent },
    };

    const result = await diagnoseFailure(createSampleInput(), {
      client: mockClient,
    });

    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    const callArg = mockGenerateContent.mock.calls[0]?.[0];
    expect(callArg?.model).toBe(DEFAULT_GEMINI_MODEL);
    expect(callArg?.config?.responseMimeType).toBe("application/json");
    expect(callArg?.config?.responseSchema).toBeDefined();

    expect(result.diagnosis).toEqual({
      failureCategory: "type_error",
      rootCauseTitle: "Return type mismatch in add() in src/math.ts",
      rootCauseExplanation:
        "Function `add` in `src/math.ts` declares a `number` return type but returns the string literal `'bad'` introduced in commit `abc1234`.",
      confidenceScore: 0.96,
      isAutoFixable: true,
      patches: [
        {
          filePath: "src/math.ts",
          originalSnippet: "  return 'bad';",
          replacementSnippet: "  return a + b;",
          rationale: "Restore numeric return value matching the function signature.",
        },
      ],
    });
    expect(result.usage).toEqual({
      promptTokens: 420,
      candidatesTokens: 135,
    });
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("rejects Gemini output that violates DiagnosisResultSchema", async () => {
    const mockClient: GeminiClientLike = {
      models: {
        generateContent: vi.fn().mockResolvedValue({
          text: JSON.stringify({
            failureCategory: "type_error",
            rootCauseTitle: "Too many patches",
            rootCauseExplanation: "Exceeds max 3 patches.",
            confidenceScore: 0.9,
            isAutoFixable: true,
            patches: [
              { filePath: "a.ts", originalSnippet: "a", replacementSnippet: "b", rationale: "1" },
              { filePath: "b.ts", originalSnippet: "a", replacementSnippet: "b", rationale: "2" },
              { filePath: "c.ts", originalSnippet: "a", replacementSnippet: "b", rationale: "3" },
              { filePath: "d.ts", originalSnippet: "a", replacementSnippet: "b", rationale: "4" },
            ],
          }),
        }),
      },
    };

    await expect(
      diagnoseFailure(createSampleInput(), { client: mockClient }),
    ).rejects.toThrow();
  });

  it("handles low-confidence flaky_or_infra diagnoses without auto-fix patches", async () => {
    const mockClient: GeminiClientLike = {
      models: {
        generateContent: vi.fn().mockResolvedValue({
          text: JSON.stringify({
            failureCategory: "flaky_or_infra",
            rootCauseTitle: "Upstream registry timeout during dependency fetch",
            rootCauseExplanation:
              "Job failed with ETIMEDOUT reaching registry.npmjs.org; likely transient runner network flakiness.",
            confidenceScore: 0.45,
            isAutoFixable: false,
            patches: [],
          }),
          usageMetadata: {
            promptTokenCount: 250,
            candidatesTokenCount: 70,
          },
        }),
      },
    };

    const result = await diagnoseFailure(
      createSampleInput("npm error network request to https://registry.npmjs.org failed, reason: ETIMEDOUT"),
      { client: mockClient },
    );

    expect(result.diagnosis.failureCategory).toBe("flaky_or_infra");
    expect(result.diagnosis.confidenceScore).toBeLessThan(0.7);
    expect(result.diagnosis.isAutoFixable).toBe(false);
    expect(result.diagnosis.patches).toEqual([]);
  });
});
