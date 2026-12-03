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
  it("creates atomic tree + commit, creates branch ref, opens draft:true PR, and updates original PR comment", async () => {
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
    const getRef = vi.fn().mockResolvedValue({
      data: { object: { sha: "base-commit-sha" } },
    });
    const getCommit = vi.fn().mockResolvedValue({
      data: { tree: { sha: "base-tree-sha" } },
    });
    const createTree = vi.fn().mockResolvedValue({
      data: { sha: "new-tree-sha" },
    });
    const createCommit = vi.fn().mockResolvedValue({
      data: { sha: "new-commit-sha" },
    });
    const createRef = vi.fn().mockResolvedValue({ data: {} });
    const updateRef = vi.fn();
    const listPulls = vi.fn().mockResolvedValue({ data: [] });
    const createPull = vi.fn().mockResolvedValue({
      data: {
        number: 108,
        html_url: "https://github.com/acme/ci-healer/pull/108",
      },
    });
    const updateComment = vi.fn().mockResolvedValue({ data: {} });

    const mockOctokit = {
      repos: { getContent },
      git: { getRef, getCommit, createTree, createCommit, createRef, updateRef },
      pulls: { list: listPulls, create: createPull },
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

    expect(getRef).toHaveBeenCalledWith({
      owner: "acme",
      repo: "ci-healer",
      ref: "heads/feat/math",
    });

    expect(getCommit).toHaveBeenCalledWith({
      owner: "acme",
      repo: "ci-healer",
      commit_sha: "base-commit-sha",
    });

    expect(createTree).toHaveBeenCalledWith({
      owner: "acme",
      repo: "ci-healer",
      base_tree: "base-tree-sha",
      tree: [
        {
          path: "src/math.ts",
          mode: "100644",
          type: "blob",
          content: "export function add(a: number, b: number): number {\n  return a + b;\n}",
        },
      ],
    });

    expect(createCommit).toHaveBeenCalledWith({
      owner: "acme",
      repo: "ci-healer",
      message: "fix(ci): Fix return type in add()",
      tree: "new-tree-sha",
      parents: ["base-commit-sha"],
    });

    expect(createRef).toHaveBeenCalledWith({
      owner: "acme",
      repo: "ci-healer",
      ref: "refs/heads/ci-healer/fix-555666-attempt-2",
      sha: "new-commit-sha",
    });
    expect(updateRef).not.toHaveBeenCalled();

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

  it("commits multiple patched files in a single atomic tree and commit", async () => {
    const getContent = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          type: "file",
          content: Buffer.from("export const a: number = 'bad';", "utf8").toString("base64"),
        },
      })
      .mockResolvedValueOnce({
        data: {
          type: "file",
          content: Buffer.from("export const b: string = 123;", "utf8").toString("base64"),
        },
      });
    const getRef = vi.fn().mockResolvedValue({
      data: { object: { sha: "base-sha" } },
    });
    const getCommit = vi.fn().mockResolvedValue({
      data: { tree: { sha: "base-tree" } },
    });
    const createTree = vi.fn().mockResolvedValue({
      data: { sha: "atomic-tree-sha" },
    });
    const createCommit = vi.fn().mockResolvedValue({
      data: { sha: "atomic-commit-sha" },
    });
    const createRef = vi.fn().mockResolvedValue({ data: {} });
    const listPulls = vi.fn().mockResolvedValue({ data: [] });
    const createPull = vi.fn().mockResolvedValue({
      data: { number: 201, html_url: "https://github.com/acme/ci-healer/pull/201" },
    });

    const mockOctokit = {
      repos: { getContent },
      git: { getRef, getCommit, createTree, createCommit, createRef, updateRef: vi.fn() },
      pulls: { list: listPulls, create: createPull },
      issues: { updateComment: vi.fn(), listComments: vi.fn() },
    } as unknown as Octokit;

    const result = await createFixPr(mockOctokit, {
      owner: "acme",
      repo: "ci-healer",
      workflowRunId: 777,
      runAttempt: 1,
      workflowName: "CI",
      htmlUrl: "https://github.com/acme/ci-healer/actions/runs/777",
      headSha: "abc123",
      headBranch: "main",
      prNumber: null,
      diagnosis: buildDiagnosis({
        patches: [
          {
            filePath: "src/a.ts",
            originalSnippet: "'bad'",
            replacementSnippet: "42",
            rationale: "Fix number",
          },
          {
            filePath: "src/b.ts",
            originalSnippet: "123",
            replacementSnippet: "'ok'",
            rationale: "Fix string",
          },
        ],
      }),
      sanitizedJobs: sampleSanitizedJobs,
    });

    expect(result).toEqual({
      created: true,
      branchName: "ci-healer/fix-777-attempt-1",
      prNumber: 201,
      prUrl: "https://github.com/acme/ci-healer/pull/201",
    });
    expect(createTree).toHaveBeenCalledTimes(1);
    expect(createTree).toHaveBeenCalledWith({
      owner: "acme",
      repo: "ci-healer",
      base_tree: "base-tree",
      tree: [
        {
          path: "src/a.ts",
          mode: "100644",
          type: "blob",
          content: "export const a: number = 42;",
        },
        {
          path: "src/b.ts",
          mode: "100644",
          type: "blob",
          content: "export const b: string = 'ok';",
        },
      ],
    });
    expect(createCommit).toHaveBeenCalledTimes(1);
    expect(createRef).toHaveBeenCalledWith({
      owner: "acme",
      repo: "ci-healer",
      ref: "refs/heads/ci-healer/fix-777-attempt-1",
      sha: "atomic-commit-sha",
    });
  });

  it("resets orphaned branch via updateRef(force: true) when createRef returns 422 Reference already exists", async () => {
    const getContent = vi.fn().mockResolvedValue({
      data: {
        type: "file",
        content: Buffer.from("export function add(a: number, b: number): number {\n  return 'bad';\n}", "utf8").toString("base64"),
      },
    });
    const getRef = vi.fn().mockResolvedValue({
      data: { object: { sha: "base-sha" } },
    });
    const getCommit = vi.fn().mockResolvedValue({
      data: { tree: { sha: "base-tree" } },
    });
    const createTree = vi.fn().mockResolvedValue({
      data: { sha: "retry-tree-sha" },
    });
    const createCommit = vi.fn().mockResolvedValue({
      data: { sha: "retry-commit-sha" },
    });
    const refExistsError = Object.assign(new Error("Reference already exists"), {
      status: 422,
    });
    const createRef = vi.fn().mockRejectedValue(refExistsError);
    const updateRef = vi.fn().mockResolvedValue({ data: {} });
    const listPulls = vi.fn().mockResolvedValue({ data: [] });
    const createPull = vi.fn().mockResolvedValue({
      data: { number: 305, html_url: "https://github.com/acme/ci-healer/pull/305" },
    });

    const mockOctokit = {
      repos: { getContent },
      git: { getRef, getCommit, createTree, createCommit, createRef, updateRef },
      pulls: { list: listPulls, create: createPull },
      issues: { updateComment: vi.fn(), listComments: vi.fn() },
    } as unknown as Octokit;

    const result = await createFixPr(mockOctokit, {
      owner: "acme",
      repo: "ci-healer",
      workflowRunId: 888,
      runAttempt: 1,
      workflowName: "CI",
      htmlUrl: "https://github.com/acme/ci-healer/actions/runs/888",
      headSha: "deadbeef",
      headBranch: "feat/retry",
      prNumber: null,
      diagnosis: buildDiagnosis(),
      sanitizedJobs: sampleSanitizedJobs,
    });

    expect(result).toEqual({
      created: true,
      branchName: "ci-healer/fix-888-attempt-1",
      prNumber: 305,
      prUrl: "https://github.com/acme/ci-healer/pull/305",
    });
    expect(createRef).toHaveBeenCalledTimes(1);
    expect(updateRef).toHaveBeenCalledWith({
      owner: "acme",
      repo: "ci-healer",
      ref: "heads/ci-healer/fix-888-attempt-1",
      sha: "retry-commit-sha",
      force: true,
    });
    expect(listPulls).toHaveBeenCalledTimes(2);
    expect(createPull).toHaveBeenCalledTimes(1);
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
    const createCommit = vi.fn();
    const createPull = vi.fn();
    const warn = vi.fn();

    const mockOctokit = {
      repos: { getContent },
      git: { createRef, createCommit },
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
    expect(createCommit).not.toHaveBeenCalled();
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
