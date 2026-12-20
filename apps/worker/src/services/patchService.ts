import {
  AUTO_FIX_CONFIDENCE_THRESHOLD,
  type DiagnoseFailureOutput,
  type SanitizedJobLog,
} from "@ci-healer/core";
import {
  DiagnosisReport,
  WorkflowRunRecord,
  type IWorkflowRunContextSummary,
  type WorkflowRunStatus,
} from "@ci-healer/db";
import type { CiDiagnosisJob, RepoCiHealerConfig } from "@ci-healer/shared";
import type { Types } from "mongoose";
import type { InstallationOctokit, WorkerDependencies } from "../types.js";
import { validatePatchesAgainstGuardrails } from "./guardrails.js";
import { logEvent } from "./logger.js";
import type { TenantQuotaResolution } from "./quota.js";

export interface PublishFixResult {
  finalStatus: Extract<WorkflowRunStatus, "completed" | "pr_opened">;
  draftPrNumber?: number;
  draftPrUrl?: string;
}

/**
 * Publishes the diagnosis result back to GitHub and MongoDB:
 * 1. Always posts (or updates) an idempotent Markdown diagnosis comment.
 * 2. Opens a Draft Fix PR only if confidence >= 0.85 and all source-only guardrails pass.
 * 3. Persists the `DiagnosisReport` and transitions `WorkflowRunRecord` to its terminal status.
 */
export async function publishDiagnosisAndFix(params: {
  octokit: InstallationOctokit;
  runRecordId: Types.ObjectId;
  filter: { repoFullName: string; workflowRunId: number; runAttempt: number };
  jobData: CiDiagnosisJob;
  jobId: string | undefined;
  aiResult: DiagnoseFailureOutput;
  sanitizedJobs: SanitizedJobLog[];
  contextSummary: IWorkflowRunContextSummary;
  tenantPolicy: TenantQuotaResolution;
  repoConfig: RepoCiHealerConfig;
  deps: Pick<WorkerDependencies, "postDiagnosisComment" | "createFixPr">;
}): Promise<PublishFixResult> {
  const {
    octokit,
    runRecordId,
    filter,
    jobData,
    jobId,
    aiResult,
    sanitizedJobs,
    contextSummary,
    tenantPolicy,
    repoConfig,
    deps,
  } = params;

  const commentResult = await deps.postDiagnosisComment(octokit, {
    owner: jobData.repoOwner,
    repo: jobData.repoName,
    prNumber: jobData.prNumber,
    headSha: jobData.headSha,
    workflowRunId: jobData.workflowRunId,
    workflowName: jobData.workflowName,
    htmlUrl: jobData.htmlUrl,
    diagnosis: aiResult.diagnosis,
    sanitizedJobs,
  });

  logEvent("info", "ci_diagnosis.github.comment_posted", {
    jobId,
    repoFullName: jobData.repoFullName,
    workflowRunId: jobData.workflowRunId,
    commentId: commentResult.commentId,
    updated: commentResult.updated,
  });

  let draftPrNumber: number | undefined;
  let draftPrUrl: string | undefined;
  let draftPrBranch: string | undefined;

  if (
    aiResult.diagnosis.isAutoFixable &&
    aiResult.diagnosis.confidenceScore >= AUTO_FIX_CONFIDENCE_THRESHOLD &&
    aiResult.diagnosis.patches.length > 0
  ) {
    const guardrail = validatePatchesAgainstGuardrails(
      aiResult.diagnosis.patches,
      {
        protectedPaths: tenantPolicy.installationSettings.protectedPaths,
        ignorePaths: repoConfig.ignorePaths,
        autoDraftPr:
          tenantPolicy.installationSettings.autoDraftPr && repoConfig.draftPr,
        maxFilesPerPatch: repoConfig.maxFilesPerPatch,
        allowedCategories: tenantPolicy.installationSettings.allowedCategories,
        failureCategory: aiResult.diagnosis.failureCategory,
      },
    );

    if (!guardrail.allowed) {
      logEvent("warn", "fix_pr.rejected_guardrail", {
        jobId,
        installationId: jobData.installationId,
        repoFullName: jobData.repoFullName,
        workflowRunId: jobData.workflowRunId,
        violatingFile: guardrail.violatingFile,
        reason: guardrail.reason,
      });
    } else {
      const fixPrResult = await deps.createFixPr(octokit, {
        owner: jobData.repoOwner,
        repo: jobData.repoName,
        workflowRunId: jobData.workflowRunId,
        runAttempt: jobData.runAttempt,
        workflowName: jobData.workflowName,
        htmlUrl: jobData.htmlUrl,
        headSha: jobData.headSha,
        headBranch: jobData.headBranch,
        prNumber: jobData.prNumber,
        diagnosis: aiResult.diagnosis,
        sanitizedJobs,
        existingCommentId: commentResult.commentId,
        logger: {
          warn: (message, meta) => logEvent("warn", message, meta),
        },
      });

      if (fixPrResult.created) {
        draftPrNumber = fixPrResult.prNumber;
        draftPrUrl = fixPrResult.prUrl;
        draftPrBranch = fixPrResult.branchName;

        logEvent("info", "ci_diagnosis.fix_pr.opened", {
          jobId,
          repoFullName: jobData.repoFullName,
          workflowRunId: jobData.workflowRunId,
          draftPrNumber,
          draftPrUrl,
          draftPrBranch,
        });
      } else {
        logEvent("warn", "ci_diagnosis.fix_pr.aborted", {
          jobId,
          repoFullName: jobData.repoFullName,
          workflowRunId: jobData.workflowRunId,
          reason: fixPrResult.reason,
        });
      }
    }
  }

  const finalStatus: Extract<WorkflowRunStatus, "completed" | "pr_opened"> =
    draftPrUrl ? "pr_opened" : "completed";

  await DiagnosisReport.findOneAndUpdate(
    filter,
    {
      $set: {
        workflowRunRecordId: runRecordId,
        installationId: jobData.installationId,
        failureCategory: aiResult.diagnosis.failureCategory,
        rootCauseTitle: aiResult.diagnosis.rootCauseTitle,
        rootCauseExplanation: aiResult.diagnosis.rootCauseExplanation,
        confidenceScore: aiResult.diagnosis.confidenceScore,
        isAutoFixable: aiResult.diagnosis.isAutoFixable,
        patches: aiResult.diagnosis.patches,
        promptTokens: aiResult.usage.promptTokens,
        candidatesTokens: aiResult.usage.candidatesTokens,
        latencyMs: aiResult.latencyMs,
        commentId: commentResult.commentId,
        commentUrl: commentResult.commentUrl,
        ...(draftPrNumber !== undefined ? { draftPrNumber } : {}),
        ...(draftPrUrl !== undefined ? { draftPrUrl } : {}),
        ...(draftPrBranch !== undefined ? { draftPrBranch } : {}),
      },
    },
    { upsert: true, new: true },
  );

  await WorkflowRunRecord.findOneAndUpdate(
    filter,
    {
      $set: {
        status: finalStatus,
        contextSummary,
        completedAt: new Date(),
      },
    },
    { new: true },
  );

  return {
    finalStatus,
    ...(draftPrNumber !== undefined ? { draftPrNumber } : {}),
    ...(draftPrUrl !== undefined ? { draftPrUrl } : {}),
  };
}
