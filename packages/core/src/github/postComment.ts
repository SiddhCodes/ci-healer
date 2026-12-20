import type { DiagnosisResult, FailureCategory } from "@ci-healer/shared";
import type { Octokit } from "@octokit/rest";
import type { SanitizedJobLog } from "../parser/logSanitizer.js";

const CATEGORY_LABELS: Record<FailureCategory, string> = {
  type_error: "Type Error",
  test_assertion: "Test Assertion",
  build_error: "Build Error",
  lint_error: "Lint Error",
  dependency_or_env: "Dependency / Env",
  flaky_or_infra: "Flaky / Infra",
};

export interface FormatDiagnosisCommentInput {
  workflowRunId: number;
  workflowName: string;
  htmlUrl: string;
  headSha: string;
  diagnosis: DiagnosisResult;
  sanitizedJobs: SanitizedJobLog[];
  draftFixPr?: {
    number: number;
    url: string;
    branch: string;
  };
}

export interface PostDiagnosisCommentParams extends FormatDiagnosisCommentInput {
  owner: string;
  repo: string;
  prNumber: number | null;
}

export interface PostDiagnosisCommentResult {
  commentId: number;
  commentUrl: string;
  updated: boolean;
}

/** Hidden HTML marker embedded in GitHub comments to make updates idempotent across retries. */
export function buildDiagnosisCommentMarker(workflowRunId: number): string {
  return `<!-- ci-healer-run:${workflowRunId} -->`;
}

function formatPatchDiff(
  originalSnippet: string,
  replacementSnippet: string,
): string {
  const removed = originalSnippet
    .split(/\r?\n/)
    .map((line) => `- ${line}`);
  const added = replacementSnippet
    .split(/\r?\n/)
    .map((line) => `+ ${line}`);
  return [...removed, ...added].join("\n");
}

function escapeCodeFence(content: string): string {
  return content.replace(/```/g, "``\\`");
}

/** Builds the Markdown diagnosis report posted to PRs or commit comments. */
export function formatDiagnosisComment(
  input: FormatDiagnosisCommentInput,
): string {
  const {
    diagnosis,
    workflowRunId,
    workflowName,
    htmlUrl,
    headSha,
    sanitizedJobs,
    draftFixPr,
  } = input;
  const categoryLabel = CATEGORY_LABELS[diagnosis.failureCategory];
  const confidencePct = Math.round(diagnosis.confidenceScore * 100);
  const marker = buildDiagnosisCommentMarker(workflowRunId);

  const lines: string[] = [
    marker,
    `### CI-Healer Diagnosis — \`${categoryLabel} • ${confidencePct}% Confidence\``,
    "",
    `**${diagnosis.rootCauseTitle}**`,
    "",
    `- **Workflow:** [${workflowName}](${htmlUrl}) (\`${headSha.slice(0, 7)}\`)`,
    `- **Category:** \`${diagnosis.failureCategory}\``,
    `- **Auto-Fixable:** ${diagnosis.isAutoFixable ? "Yes" : "No"}`,
  ];

  if (sanitizedJobs.length > 0) {
    const failedJobNames = sanitizedJobs
      .map((job) => {
        const steps = job.failedSteps.length > 0 ? ` (${job.failedSteps.join(", ")})` : "";
        return `\`${job.jobName}\`${steps}`;
      })
      .join(", ");
    lines.push(`- **Failed Jobs:** ${failedJobNames}`);
  }

  if (diagnosis.patches.length > 0) {
    const affectedFiles = diagnosis.patches.map((p) => `\`${p.filePath}\``).join(", ");
    lines.push(`- **Affected Files:** ${affectedFiles}`);
  }

  if (draftFixPr) {
    lines.push(
      `- **Draft Fix PR:** [#${draftFixPr.number}](${draftFixPr.url}) (\`${draftFixPr.branch}\`)`,
    );
  }

  lines.push("", "#### Root Cause Breakdown", "", diagnosis.rootCauseExplanation);

  if (diagnosis.patches.length > 0) {
    lines.push("", "#### Proposed Fixes");
    for (const patch of diagnosis.patches) {
      lines.push(
        "",
        `**\`${patch.filePath}\`** — ${patch.rationale}`,
        "",
        "```diff",
        escapeCodeFence(
          formatPatchDiff(patch.originalSnippet, patch.replacementSnippet),
        ),
        "```",
      );
    }
  }

  if (sanitizedJobs.length > 0) {
    const logSnippet = sanitizedJobs
      .map(
        (job) =>
          `=== ${job.jobName} ===\n${job.sanitizedLog}`,
      )
      .join("\n\n");

    lines.push(
      "",
      "<details>",
      "<summary>Sanitized Failure Snippet</summary>",
      "",
      "```text",
      escapeCodeFence(logSnippet),
      "```",
      "",
      "</details>",
    );
  }

  return lines.join("\n");
}

/** Finds an existing PR comment containing the run's HTML idempotency marker. */
export async function findDiagnosisCommentId(
  octokit: Octokit,
  owner: string,
  repo: string,
  issueNumber: number,
  marker: string,
): Promise<number | undefined> {
  if (typeof octokit.paginate?.iterator === "function") {
    const iterator = octokit.paginate.iterator(octokit.issues.listComments, {
      owner,
      repo,
      issue_number: issueNumber,
      per_page: 100,
    });
    for await (const page of iterator) {
      const match = page.data.find((comment) =>
        comment.body?.includes(marker),
      );
      if (match) {
        return match.id;
      }
    }
    return undefined;
  }

  const { data: existingComments } = await octokit.issues.listComments({
    owner,
    repo,
    issue_number: issueNumber,
    per_page: 100,
  });

  return existingComments.find((comment) => comment.body?.includes(marker))?.id;
}

/** Finds an existing commit comment containing the run's HTML idempotency marker. */
export async function findCommitDiagnosisCommentId(
  octokit: Octokit,
  owner: string,
  repo: string,
  commitSha: string,
  marker: string,
): Promise<number | undefined> {
  if (typeof octokit.repos?.listCommentsForCommit !== "function") {
    return undefined;
  }

  if (typeof octokit.paginate?.iterator === "function") {
    const iterator = octokit.paginate.iterator(
      octokit.repos.listCommentsForCommit,
      {
        owner,
        repo,
        commit_sha: commitSha,
        per_page: 100,
      },
    );
    for await (const page of iterator) {
      const match = page.data.find((comment) =>
        comment.body?.includes(marker),
      );
      if (match) {
        return match.id;
      }
    }
    return undefined;
  }

  const { data: existingComments } = await octokit.repos.listCommentsForCommit({
    owner,
    repo,
    commit_sha: commitSha,
    per_page: 100,
  });

  return existingComments.find((comment) => comment.body?.includes(marker))?.id;
}

/**
 * Posts or updates the CI-Healer diagnosis comment on the pull request (when `prNumber`
 * is known) or directly on the failing commit (`prNumber === null`), deduplicating
 * across BullMQ job retries via an embedded HTML comment marker.
 */
export async function postDiagnosisComment(
  octokit: Octokit,
  params: PostDiagnosisCommentParams,
): Promise<PostDiagnosisCommentResult> {
  const body = formatDiagnosisComment(params);
  const marker = buildDiagnosisCommentMarker(params.workflowRunId);

  if (params.prNumber !== null) {
    const existingId = await findDiagnosisCommentId(
      octokit,
      params.owner,
      params.repo,
      params.prNumber,
      marker,
    );

    if (existingId !== undefined) {
      const { data: updatedComment } = await octokit.issues.updateComment({
        owner: params.owner,
        repo: params.repo,
        comment_id: existingId,
        body,
      });

      return {
        commentId: updatedComment.id,
        commentUrl: updatedComment.html_url,
        updated: true,
      };
    }

    const { data: createdComment } = await octokit.issues.createComment({
      owner: params.owner,
      repo: params.repo,
      issue_number: params.prNumber,
      body,
    });

    return {
      commentId: createdComment.id,
      commentUrl: createdComment.html_url,
      updated: false,
    };
  }

  const existingCommitCommentId = await findCommitDiagnosisCommentId(
    octokit,
    params.owner,
    params.repo,
    params.headSha,
    marker,
  );

  if (
    existingCommitCommentId !== undefined &&
    typeof octokit.repos?.updateCommitComment === "function"
  ) {
    const { data: updatedCommitComment } =
      await octokit.repos.updateCommitComment({
        owner: params.owner,
        repo: params.repo,
        comment_id: existingCommitCommentId,
        body,
      });

    return {
      commentId: updatedCommitComment.id,
      commentUrl: updatedCommitComment.html_url,
      updated: true,
    };
  }

  const { data: commitComment } = await octokit.repos.createCommitComment({
    owner: params.owner,
    repo: params.repo,
    commit_sha: params.headSha,
    body,
  });

  return {
    commentId: commitComment.id,
    commentUrl: commitComment.html_url,
    updated: false,
  };
}
