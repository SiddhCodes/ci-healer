import type { DiagnosisPatch, DiagnosisResult } from "@ci-healer/shared";
import type { Octokit } from "@octokit/rest";
import type { SanitizedJobLog } from "../parser/logSanitizer.js";
import {
  buildDiagnosisCommentMarker,
  findDiagnosisCommentId,
  formatDiagnosisComment,
} from "./postComment.js";

export const AUTO_FIX_CONFIDENCE_THRESHOLD = 0.85;

export interface CreateFixPrParams {
  owner: string;
  repo: string;
  workflowRunId: number;
  runAttempt: number;
  workflowName: string;
  htmlUrl: string;
  headSha: string;
  headBranch: string;
  prNumber: number | null;
  diagnosis: DiagnosisResult;
  sanitizedJobs: SanitizedJobLog[];
  existingCommentId?: number;
  logger?: {
    warn: (message: string, meta?: Record<string, unknown>) => void;
  };
}

export type CreateFixPrResult =
  | {
      created: true;
      branchName: string;
      prNumber: number;
      prUrl: string;
    }
  | {
      created: false;
      reason: string;
    };

interface PreparedFilePatch {
  filePath: string;
  sha: string;
  updatedContent: string;
  rationales: string[];
}

export function applyUniquePatch(
  content: string,
  originalSnippet: string,
  replacementSnippet: string,
): { ok: true; updatedContent: string } | { ok: false; reason: string } {
  if (!originalSnippet) {
    return { ok: false, reason: "originalSnippet is empty" };
  }

  const firstIndex = content.indexOf(originalSnippet);
  if (firstIndex === -1) {
    return { ok: false, reason: "originalSnippet not found in target file" };
  }

  const secondIndex = content.indexOf(
    originalSnippet,
    firstIndex + originalSnippet.length,
  );
  if (secondIndex !== -1) {
    return {
      ok: false,
      reason: "ambiguous originalSnippet: multiple occurrences found in target file",
    };
  }

  const updatedContent =
    content.slice(0, firstIndex) +
    replacementSnippet +
    content.slice(firstIndex + originalSnippet.length);

  return { ok: true, updatedContent };
}

function buildFixPrBody(params: {
  workflowRunId: number;
  workflowName: string;
  htmlUrl: string;
  prNumber: number | null;
  diagnosis: DiagnosisResult;
}): string {
  const { workflowRunId, workflowName, htmlUrl, prNumber, diagnosis } = params;
  const confidencePct = Math.round(diagnosis.confidenceScore * 100);

  const lines: string[] = [
    `## Autonomous Draft Fix PR (CI-Healer)`,
    "",
    `> Automated draft fix generated for failing workflow run [${workflowName} (#${workflowRunId})](${htmlUrl}) with **${confidencePct}% confidence**.`,
    "",
    prNumber !== null ? `- **Related PR:** #${prNumber}` : "- **Trigger:** Commit workflow failure",
    `- **Failure Category:** \`${diagnosis.failureCategory}\``,
    `- **Root Cause:** ${diagnosis.rootCauseTitle}`,
    "",
    "### Explanation",
    diagnosis.rootCauseExplanation,
    "",
    "### File Changes & Rationales",
    ...diagnosis.patches.map(
      (patch) => `- \`${patch.filePath}\`: ${patch.rationale}`,
    ),
    "",
    "---",
    "_Please review the proposed diff and re-run CI checks before marking this PR ready for review._",
  ];

  return lines.join("\n");
}

async function findOpenPullByBranch(
  octokit: Octokit,
  owner: string,
  repo: string,
  branchName: string,
): Promise<{ number: number; html_url: string } | undefined> {
  if (typeof octokit.pulls?.list !== "function") {
    return undefined;
  }

  if (typeof octokit.paginate?.iterator === "function") {
    const iterator = octokit.paginate.iterator(octokit.pulls.list, {
      owner,
      repo,
      state: "open",
      per_page: 100,
    });
    for await (const page of iterator) {
      const match = page.data.find((pr) => pr.head?.ref === branchName);
      if (match) {
        return match;
      }
    }
    return undefined;
  }

  const { data: openPulls } = await octokit.pulls.list({
    owner,
    repo,
    state: "open",
    per_page: 100,
  });
  return openPulls.find((pr) => pr.head?.ref === branchName);
}

async function linkDraftPrToComment(params: {
  octokit: Octokit;
  owner: string;
  repo: string;
  prNumber: number | null;
  existingCommentId?: number;
  workflowRunId: number;
  workflowName: string;
  htmlUrl: string;
  headSha: string;
  diagnosis: DiagnosisResult;
  sanitizedJobs: SanitizedJobLog[];
  draftPrNumber: number;
  draftPrUrl: string;
  branchName: string;
}): Promise<void> {
  if (params.prNumber === null) {
    return;
  }

  const targetCommentId =
    params.existingCommentId ??
    (await findDiagnosisCommentId(
      params.octokit,
      params.owner,
      params.repo,
      params.prNumber,
      buildDiagnosisCommentMarker(params.workflowRunId),
    ));

  if (targetCommentId === undefined) {
    return;
  }

  const updatedBody = formatDiagnosisComment({
    workflowRunId: params.workflowRunId,
    workflowName: params.workflowName,
    htmlUrl: params.htmlUrl,
    headSha: params.headSha,
    diagnosis: params.diagnosis,
    sanitizedJobs: params.sanitizedJobs,
    draftFixPr: {
      number: params.draftPrNumber,
      url: params.draftPrUrl,
      branch: params.branchName,
    },
  });

  await params.octokit.issues.updateComment({
    owner: params.owner,
    repo: params.repo,
    comment_id: targetCommentId,
    body: updatedBody,
  });
}

async function preparePatchedFiles(params: {
  octokit: Octokit;
  owner: string;
  repo: string;
  headBranch: string;
  patches: DiagnosisPatch[];
  warn: (message: string, meta?: Record<string, unknown>) => void;
}): Promise<
  { ok: true; files: PreparedFilePatch[] } | { ok: false; reason: string }
> {
  const patchesByFile = new Map<string, DiagnosisPatch[]>();
  for (const patch of params.patches) {
    const existing = patchesByFile.get(patch.filePath) ?? [];
    existing.push(patch);
    patchesByFile.set(patch.filePath, existing);
  }

  const preparedFiles: PreparedFilePatch[] = [];

  for (const [filePath, filePatches] of patchesByFile.entries()) {
    let data: unknown;
    try {
      const response = await params.octokit.repos.getContent({
        owner: params.owner,
        repo: params.repo,
        path: filePath,
        ref: params.headBranch,
      });
      data = response.data;
    } catch (error) {
      const reason = `Failed to fetch ${filePath} on ${params.headBranch}: ${error instanceof Error ? error.message : String(error)}`;
      params.warn("createFixPr.abort_fetch_failed", {
        filePath,
        headBranch: params.headBranch,
        reason,
      });
      return { ok: false, reason };
    }

    if (
      !data ||
      Array.isArray(data) ||
      typeof data !== "object" ||
      !("type" in data) ||
      data.type !== "file" ||
      !("content" in data) ||
      typeof data.content !== "string" ||
      !("sha" in data) ||
      typeof data.sha !== "string"
    ) {
      const reason = `Target path ${filePath} is not a readable file`;
      params.warn("createFixPr.abort_invalid_file", { filePath, reason });
      return { ok: false, reason };
    }

    let currentContent = Buffer.from(data.content, "base64").toString("utf8");
    const rationales: string[] = [];

    for (const patch of filePatches) {
      const applied = applyUniquePatch(
        currentContent,
        patch.originalSnippet,
        patch.replacementSnippet,
      );
      if (!applied.ok) {
        const reason = `Patch verification failed for ${filePath}: ${applied.reason}`;
        params.warn("createFixPr.abort_patch_mismatch", { filePath, reason });
        return { ok: false, reason };
      }
      currentContent = applied.updatedContent;
      rationales.push(patch.rationale);
    }

    preparedFiles.push({
      filePath,
      sha: data.sha,
      updatedContent: currentContent,
      rationales,
    });
  }

  return { ok: true, files: preparedFiles };
}

export async function createFixPr(
  octokit: Octokit,
  params: CreateFixPrParams,
): Promise<CreateFixPrResult> {
  const { diagnosis, headBranch, headSha, workflowRunId, runAttempt, owner, repo } =
    params;

  if (!diagnosis.isAutoFixable) {
    return { created: false, reason: "Diagnosis is not auto-fixable" };
  }
  if (diagnosis.confidenceScore < AUTO_FIX_CONFIDENCE_THRESHOLD) {
    return {
      created: false,
      reason: `Confidence score ${diagnosis.confidenceScore} is below threshold ${AUTO_FIX_CONFIDENCE_THRESHOLD}`,
    };
  }
  if (diagnosis.patches.length === 0) {
    return { created: false, reason: "No patches provided in diagnosis" };
  }
  if (!headBranch) {
    return { created: false, reason: "Missing headBranch for PR target" };
  }

  const branchName = `ci-healer/fix-${workflowRunId}-attempt-${runAttempt}`;
  const existingPr = await findOpenPullByBranch(octokit, owner, repo, branchName);
  if (existingPr) {
    await linkDraftPrToComment({
      octokit,
      owner,
      repo,
      prNumber: params.prNumber,
      existingCommentId: params.existingCommentId,
      workflowRunId,
      workflowName: params.workflowName,
      htmlUrl: params.htmlUrl,
      headSha,
      diagnosis,
      sanitizedJobs: params.sanitizedJobs,
      draftPrNumber: existingPr.number,
      draftPrUrl: existingPr.html_url,
      branchName,
    });

    return {
      created: true,
      branchName,
      prNumber: existingPr.number,
      prUrl: existingPr.html_url,
    };
  }

  const warn = (message: string, meta?: Record<string, unknown>) => {
    params.logger?.warn(message, meta);
  };

  const prepared = await preparePatchedFiles({
    octokit,
    owner,
    repo,
    headBranch,
    patches: diagnosis.patches,
    warn,
  });
  if (!prepared.ok) {
    return { created: false, reason: prepared.reason };
  }

  const commitMessage = `fix(ci): ${diagnosis.rootCauseTitle}`;

  await octokit.git.createRef({
    owner,
    repo,
    ref: `refs/heads/${branchName}`,
    sha: headSha,
  });

  for (const file of prepared.files) {
    await octokit.repos.createOrUpdateFileContents({
      owner,
      repo,
      path: file.filePath,
      message: commitMessage,
      content: Buffer.from(file.updatedContent, "utf8").toString("base64"),
      sha: file.sha,
      branch: branchName,
    });
  }

  const { data: createdPr } = await octokit.pulls.create({
    owner,
    repo,
    title: commitMessage,
    head: branchName,
    base: headBranch,
    body: buildFixPrBody({
      workflowRunId,
      workflowName: params.workflowName,
      htmlUrl: params.htmlUrl,
      prNumber: params.prNumber,
      diagnosis,
    }),
    draft: true,
  });

  await linkDraftPrToComment({
    octokit,
    owner,
    repo,
    prNumber: params.prNumber,
    existingCommentId: params.existingCommentId,
    workflowRunId,
    workflowName: params.workflowName,
    htmlUrl: params.htmlUrl,
    headSha,
    diagnosis,
    sanitizedJobs: params.sanitizedJobs,
    draftPrNumber: createdPr.number,
    draftPrUrl: createdPr.html_url,
    branchName,
  });

  return {
    created: true,
    branchName,
    prNumber: createdPr.number,
    prUrl: createdPr.html_url,
  };
}
