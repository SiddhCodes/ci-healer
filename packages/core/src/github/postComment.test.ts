import type { DiagnosisResult } from "@ci-healer/shared";
import type { Octokit } from "@octokit/rest";
import { describe, expect, it, vi } from "vitest";
import {
  buildDiagnosisCommentMarker,
  formatDiagnosisComment,
  postDiagnosisComment,
} from "./postComment.js";

const sampleDiagnosis: DiagnosisResult = {
  failureCategory: "type_error",
  rootCauseTitle: "Return type mismatch in add() in src/math.ts",
  rootCauseExplanation:
    "Function `add` returns a string literal `'bad'` instead of a number.",
  confidenceScore: 0.94,
  isAutoFixable: true,
  patches: [
    {
      filePath: "src/math.ts",
      originalSnippet: "  return 'bad';",
      replacementSnippet: "  return a + b;",
      rationale: "Return numeric sum matching signature.",
    },
  ],
};

const sampleJobs = [
  {
    jobId: 101,
    jobName: "typecheck",
    failedSteps: ["Run tsc"],
    sanitizedLog: "src/math.ts(10,3): error TS2322",
    originalLineCount: 20,
    keptLineCount: 1,
    truncated: false,
  },
];

describe("postComment", () => {
  it("formats markdown badge, collapsible snippet, diff block, and idempotency marker", () => {
    const markdown = formatDiagnosisComment({
      workflowRunId: 555666,
      workflowName: "CI",
      htmlUrl: "https://github.com/acme/ci-healer/actions/runs/555666",
      headSha: "abc1234def5678",
      diagnosis: sampleDiagnosis,
      sanitizedJobs: sampleJobs,
    });

    expect(markdown).toContain("Type Error • 94% Confidence");
    expect(markdown).toContain("<details>");
    expect(markdown).toContain("<summary>Sanitized Failure Snippet</summary>");
    expect(markdown).toContain("```diff");
    expect(markdown).toContain("-   return 'bad';");
    expect(markdown).toContain("+   return a + b;");
    expect(markdown).toContain("<!-- ci-healer-run:555666 -->");
  });

  it("updates an existing PR comment when the workflowRunId HTML marker is present", async () => {
    const marker = buildDiagnosisCommentMarker(555666);
    const listComments = vi.fn().mockResolvedValue({
      data: [
        { id: 10, body: "LGTM!" },
        { id: 77, body: `Old diagnosis\n${marker}` },
      ],
    });
    const updateComment = vi.fn().mockResolvedValue({
      data: {
        id: 77,
        html_url: "https://github.com/acme/ci-healer/pull/42#issuecomment-77",
      },
    });
    const createComment = vi.fn();

    const mockOctokit = {
      issues: { listComments, updateComment, createComment },
    } as unknown as Octokit;

    const result = await postDiagnosisComment(mockOctokit, {
      owner: "acme",
      repo: "ci-healer",
      prNumber: 42,
      headSha: "abc1234def5678",
      workflowRunId: 555666,
      workflowName: "CI",
      htmlUrl: "https://github.com/acme/ci-healer/actions/runs/555666",
      diagnosis: sampleDiagnosis,
      sanitizedJobs: sampleJobs,
    });

    expect(updateComment).toHaveBeenCalledTimes(1);
    expect(updateComment).toHaveBeenCalledWith(
      expect.objectContaining({
        owner: "acme",
        repo: "ci-healer",
        comment_id: 77,
      }),
    );
    expect(createComment).not.toHaveBeenCalled();
    expect(result).toEqual({
      commentId: 77,
      commentUrl: "https://github.com/acme/ci-healer/pull/42#issuecomment-77",
      updated: true,
    });
  });

  it("creates a new PR comment when no matching marker exists", async () => {
    const listComments = vi.fn().mockResolvedValue({
      data: [{ id: 10, body: "Unrelated comment" }],
    });
    const updateComment = vi.fn();
    const createComment = vi.fn().mockResolvedValue({
      data: {
        id: 88,
        html_url: "https://github.com/acme/ci-healer/pull/42#issuecomment-88",
      },
    });

    const mockOctokit = {
      issues: { listComments, updateComment, createComment },
    } as unknown as Octokit;

    const result = await postDiagnosisComment(mockOctokit, {
      owner: "acme",
      repo: "ci-healer",
      prNumber: 42,
      headSha: "abc1234def5678",
      workflowRunId: 555666,
      workflowName: "CI",
      htmlUrl: "https://github.com/acme/ci-healer/actions/runs/555666",
      diagnosis: sampleDiagnosis,
      sanitizedJobs: sampleJobs,
    });

    expect(createComment).toHaveBeenCalledTimes(1);
    expect(updateComment).not.toHaveBeenCalled();
    expect(result).toEqual({
      commentId: 88,
      commentUrl: "https://github.com/acme/ci-healer/pull/42#issuecomment-88",
      updated: false,
    });
  });

  it("posts a commit comment when prNumber is null", async () => {
    const createCommitComment = vi.fn().mockResolvedValue({
      data: {
        id: 99,
        html_url: "https://github.com/acme/ci-healer/commit/abc1234#commitcomment-99",
      },
    });

    const mockOctokit = {
      repos: { createCommitComment },
    } as unknown as Octokit;

    const result = await postDiagnosisComment(mockOctokit, {
      owner: "acme",
      repo: "ci-healer",
      prNumber: null,
      headSha: "abc1234def5678",
      workflowRunId: 555666,
      workflowName: "CI",
      htmlUrl: "https://github.com/acme/ci-healer/actions/runs/555666",
      diagnosis: sampleDiagnosis,
      sanitizedJobs: sampleJobs,
    });

    expect(createCommitComment).toHaveBeenCalledTimes(1);
    expect(createCommitComment).toHaveBeenCalledWith(
      expect.objectContaining({
        owner: "acme",
        repo: "ci-healer",
        commit_sha: "abc1234def5678",
      }),
    );
    expect(result).toEqual({
      commentId: 99,
      commentUrl:
        "https://github.com/acme/ci-healer/commit/abc1234#commitcomment-99",
      updated: false,
    });
  });

  it("updates an existing commit comment when prNumber is null and marker already exists", async () => {
    const marker = buildDiagnosisCommentMarker(555666);
    const listCommentsForCommit = vi.fn().mockResolvedValue({
      data: [{ id: 101, body: `Previous commit diagnosis\n${marker}` }],
    });
    const updateCommitComment = vi.fn().mockResolvedValue({
      data: {
        id: 101,
        html_url: "https://github.com/acme/ci-healer/commit/abc1234#commitcomment-101",
      },
    });
    const createCommitComment = vi.fn();

    const mockOctokit = {
      repos: {
        listCommentsForCommit,
        updateCommitComment,
        createCommitComment,
      },
    } as unknown as Octokit;

    const result = await postDiagnosisComment(mockOctokit, {
      owner: "acme",
      repo: "ci-healer",
      prNumber: null,
      headSha: "abc1234def5678",
      workflowRunId: 555666,
      workflowName: "CI",
      htmlUrl: "https://github.com/acme/ci-healer/actions/runs/555666",
      diagnosis: sampleDiagnosis,
      sanitizedJobs: sampleJobs,
    });

    expect(updateCommitComment).toHaveBeenCalledWith(
      expect.objectContaining({
        owner: "acme",
        repo: "ci-healer",
        comment_id: 101,
      }),
    );
    expect(createCommitComment).not.toHaveBeenCalled();
    expect(result).toEqual({
      commentId: 101,
      commentUrl:
        "https://github.com/acme/ci-healer/commit/abc1234#commitcomment-101",
      updated: true,
    });
  });

  it("paginates PR comments via octokit.paginate.iterator and stops early once marker is found", async () => {
    const marker = buildDiagnosisCommentMarker(555666);
    let pagesRead = 0;

    const iteratorFn = vi.fn().mockImplementation(async function* () {
      pagesRead += 1;
      yield {
        data: Array.from({ length: 100 }, (_, i) => ({
          id: i + 1,
          body: `Comment ${i + 1}`,
        })),
      };
      pagesRead += 1;
      yield {
        data: [{ id: 205, body: `Previous bot comment\n${marker}` }],
      };
      pagesRead += 1;
      yield {
        data: [{ id: 301, body: "Should never be read" }],
      };
    });

    const updateComment = vi.fn().mockResolvedValue({
      data: {
        id: 205,
        html_url: "https://github.com/acme/ci-healer/pull/42#issuecomment-205",
      },
    });
    const createComment = vi.fn();

    const mockOctokit = {
      paginate: { iterator: iteratorFn },
      issues: {
        listComments: vi.fn(),
        updateComment,
        createComment,
      },
    } as unknown as Octokit;

    const result = await postDiagnosisComment(mockOctokit, {
      owner: "acme",
      repo: "ci-healer",
      prNumber: 42,
      headSha: "abc1234def5678",
      workflowRunId: 555666,
      workflowName: "CI",
      htmlUrl: "https://github.com/acme/ci-healer/actions/runs/555666",
      diagnosis: sampleDiagnosis,
      sanitizedJobs: sampleJobs,
    });

    expect(pagesRead).toBe(2);
    expect(updateComment).toHaveBeenCalledWith(
      expect.objectContaining({ comment_id: 205 }),
    );
    expect(createComment).not.toHaveBeenCalled();
    expect(result).toEqual({
      commentId: 205,
      commentUrl: "https://github.com/acme/ci-healer/pull/42#issuecomment-205",
      updated: true,
    });
  });
});
