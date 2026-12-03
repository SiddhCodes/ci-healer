import type { DiagnosisResult } from "@ci-healer/shared";
import type { Octokit } from "@octokit/rest";
import { describe, expect, it, vi } from "vitest";
import { applyUniquePatch, createFixPr } from "./createFixPr.js";

function buildDiagnosis(overrides: Partial<DiagnosisResult> = {}): DiagnosisResult {
  return {
    failureCategory: "type_error",
    rootCauseTitle: "Fix return type in add()",
    rootCauseExplanation: "Function add returned a string instead of a number.",
    confidenceScore: 0.92,
    isAutoFixable: true,
    patches: [
      {
        filePath: "src/math.ts",
        originalSnippet: "  return 'bad';",
        replacementSnippet: "  return a + b;",
        rationale: "Return numeric sum matching signature.",
      },
    ],
    ...overrides,
  };
}

const sampleSanitizedJobs = [
  {
    jobId: 11,
    jobName: "typecheck",
    failedSteps: ["Run tsc"],
    sanitizedLog: "src/math.ts(2,3): error TS2322",
    originalLineCount: 5,
    keptLineCount: 1,
    truncated: false,
  },
];

describe("applyUniquePatch", () => {
  it("replaces an exact unique snippet deterministically", () => {
    const content = [
      "export function add(a: number, b: number): number {",
      "  return 'bad';",
      "}",
    ].join("\n");

    const result = applyUniquePatch(content, "  return 'bad';", "  return a + b;");
    expect(result).toEqual({
      ok: true,
      updatedContent: [
        "export function add(a: number, b: number): number {",
        "  return a + b;",
        "}",
      ].join("\n"),
    });
  });

  it("rejects ambiguous snippets that appear more than once", () => {
    const content = [
      "function a() { return 'bad'; }",
      "function b() { return 'bad'; }",
    ].join("\n");

    const result = applyUniquePatch(content, "return 'bad';", "return 0;");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toContain("ambiguous");
    }
  });
});

describe("createFixPr", () => {
  it("creates branch, commits patched file, opens draft:true PR, and updates original PR comment", async () => {
    const fileContent = [
      "export function add(a: number, b: number): number {",
      "  return 'bad';",
      "}",
    ].join("\n");

    const getContent = vi.fn().mockResolvedValue({
      data: {
        type: "file",
        sha: "blob-sha-1",
        content: Buffer.from(fileContent, "utf8").toString("base64"),
      },
    });
    const createRef = vi.fn().mockResolvedValue({ data: {} });
    const createOrUpdateFileContents = vi.fn().mockResolvedValue({ data: {} });
    const createPull = vi.fn().mockResolvedValue({
      data: {
        number: 108,
        html_url: "https://github.com/acme/ci-healer/pull/108",
      },
    });
    const updateComment = vi.fn().mockResolvedValue({ data: {} });

    const mockOctokit = {
      repos: { getContent, createOrUpdateFileContents },
      git: { createRef },
      pulls: { create: createPull },
      issues: { updateComment, listComments: vi.fn() },
    } as unknown as Octokit;

    const result = await createFixPr(mockOctokit, {
      owner: "acme",
      repo: "ci-healer",
      workflowRunId: 555666,
      runAttempt: 2,
      workflowName: "CI",
      htmlUrl: "https://github.com/acme/ci-healer/actions/runs/555666",
      headSha: "deadbeef1234",
      headBranch: "feat/math",
      prNumber: 42,
      diagnosis: buildDiagnosis(),
      sanitizedJobs: sampleSanitizedJobs,
      existingCommentId: 77,
    });

    expect(result).toEqual({
      created: true,
      branchName: "ci-healer/fix-555666-attempt-2",
      prNumber: 108,
      prUrl: "https://github.com/acme/ci-healer/pull/108",
    });

    expect(getContent).toHaveBeenCalledWith({
      owner: "acme",
      repo: "ci-healer",
      path: "src/math.ts",
      ref: "feat/math",
    });

    expect(createRef).toHaveBeenCalledWith({
      owner: "acme",
      repo: "ci-healer",
      ref: "refs/heads/ci-healer/fix-555666-attempt-2",
      sha: "deadbeef1234",
    });

    expect(createOrUpdateFileContents).toHaveBeenCalledWith({
      owner: "acme",
      repo: "ci-healer",
      path: "src/math.ts",
      message: "fix(ci): Fix return type in add()",
      content: Buffer.from(
        "export function add(a: number, b: number): number {\n  return a + b;\n}",
        "utf8",
      ).toString("base64"),
      sha: "blob-sha-1",
      branch: "ci-healer/fix-555666-attempt-2",
    });

    expect(createPull).toHaveBeenCalledWith(
      expect.objectContaining({
        owner: "acme",
        repo: "ci-healer",
        title: "fix(ci): Fix return type in add()",
        head: "ci-healer/fix-555666-attempt-2",
        base: "feat/math",
        draft: true,
      }),
    );

    expect(updateComment).toHaveBeenCalledWith(
      expect.objectContaining({
        owner: "acme",
        repo: "ci-healer",
        comment_id: 77,
        body: expect.stringContaining("#108"),
      }),
    );
  });

  it("aborts safely without creating branch or PR when snippet match is ambiguous", async () => {
    const ambiguousContent = [
      "export const a = () => 'bad';",
      "export const b = () => 'bad';",
    ].join("\n");

    const getContent = vi.fn().mockResolvedValue({
      data: {
        type: "file",
        sha: "blob-sha-1",
        content: Buffer.from(ambiguousContent, "utf8").toString("base64"),
      },
    });
    const createRef = vi.fn();
    const createOrUpdateFileContents = vi.fn();
    const createPull = vi.fn();
    const warn = vi.fn();

    const mockOctokit = {
      repos: { getContent, createOrUpdateFileContents },
      git: { createRef },
      pulls: { create: createPull },
    } as unknown as Octokit;

    const result = await createFixPr(mockOctokit, {
      owner: "acme",
      repo: "ci-healer",
      workflowRunId: 555666,
      runAttempt: 1,
      workflowName: "CI",
      htmlUrl: "https://github.com/acme/ci-healer/actions/runs/555666",
      headSha: "deadbeef1234",
      headBranch: "feat/math",
      prNumber: 42,
      diagnosis: buildDiagnosis({
        patches: [
          {
            filePath: "src/math.ts",
            originalSnippet: "'bad'",
            replacementSnippet: "0",
            rationale: "Return 0",
          },
        ],
      }),
      sanitizedJobs: sampleSanitizedJobs,
      logger: { warn },
    });

    expect(result.created).toBe(false);
    if (!result.created) {
      expect(result.reason).toContain("ambiguous");
    }
    expect(warn).toHaveBeenCalledTimes(1);
    expect(createRef).not.toHaveBeenCalled();
    expect(createOrUpdateFileContents).not.toHaveBeenCalled();
    expect(createPull).not.toHaveBeenCalled();
  });

  it("does not trigger when confidenceScore < 0.85 or isAutoFixable is false", async () => {
    const getContent = vi.fn();
    const mockOctokit = {
      repos: { getContent },
    } as unknown as Octokit;

    const lowConfidence = await createFixPr(mockOctokit, {
      owner: "acme",
      repo: "ci-healer",
      workflowRunId: 1,
      runAttempt: 1,
      workflowName: "CI",
      htmlUrl: "https://github.com/acme/ci-healer/actions/runs/1",
      headSha: "abc",
      headBranch: "main",
      prNumber: null,
      diagnosis: buildDiagnosis({ confidenceScore: 0.84 }),
      sanitizedJobs: sampleSanitizedJobs,
    });

    const notAutoFixable = await createFixPr(mockOctokit, {
      owner: "acme",
      repo: "ci-healer",
      workflowRunId: 1,
      runAttempt: 1,
      workflowName: "CI",
      htmlUrl: "https://github.com/acme/ci-healer/actions/runs/1",
      headSha: "abc",
      headBranch: "main",
      prNumber: null,
      diagnosis: buildDiagnosis({ isAutoFixable: false }),
      sanitizedJobs: sampleSanitizedJobs,
    });

    expect(lowConfidence.created).toBe(false);
    expect(notAutoFixable.created).toBe(false);
    expect(getContent).not.toHaveBeenCalled();
  });

  it("reuses an existing open Draft PR across paginated open PRs instead of creating a duplicate", async () => {
    const iteratorFn = vi.fn().mockImplementation(async function* () {
      yield {
        data: [
          {
            number: 10,
            html_url: "https://github.com/acme/ci-healer/pull/10",
            head: { ref: "feat/other" },
          },
        ],
      };
      yield {
        data: [
          {
            number: 108,
            html_url: "https://github.com/acme/ci-healer/pull/108",
            head: { ref: "ci-healer/fix-555666-attempt-2" },
          },
        ],
      };
    });

    const createPull = vi.fn();
    const createRef = vi.fn();
    const updateComment = vi.fn().mockResolvedValue({ data: {} });

    const mockOctokit = {
      paginate: { iterator: iteratorFn },
      pulls: { list: vi.fn(), create: createPull },
      git: { createRef },
      issues: { updateComment, listComments: vi.fn() },
    } as unknown as Octokit;

    const result = await createFixPr(mockOctokit, {
      owner: "acme",
      repo: "ci-healer",
      workflowRunId: 555666,
      runAttempt: 2,
      workflowName: "CI",
      htmlUrl: "https://github.com/acme/ci-healer/actions/runs/555666",
      headSha: "deadbeef1234",
      headBranch: "feat/math",
      prNumber: 42,
      diagnosis: buildDiagnosis(),
      sanitizedJobs: sampleSanitizedJobs,
      existingCommentId: 77,
    });

    expect(result).toEqual({
      created: true,
      branchName: "ci-healer/fix-555666-attempt-2",
      prNumber: 108,
      prUrl: "https://github.com/acme/ci-healer/pull/108",
    });
    expect(createRef).not.toHaveBeenCalled();
    expect(createPull).not.toHaveBeenCalled();
    expect(updateComment).toHaveBeenCalledTimes(1);
  });
});
