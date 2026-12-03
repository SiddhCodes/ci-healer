import {
  createCachedInstallationOctokit,
  createFixPr,
  diagnoseFailure,
  extractStackLocations,
  fetchCommitAndPrContext,
  fetchFailedJobLogs,
  fetchReferencedFiles,
  postDiagnosisComment,
  sanitizeLogs,
} from "@ci-healer/core";
import {
  WorkflowRunRecord,
  type IWorkflowRunContextSummary,
  type WorkflowRunStatus,
} from "@ci-healer/db";
import {
  CiDiagnosisJobSchema,
  type CiDiagnosisJob,
  type DiagnosisResult,
} from "@ci-healer/shared";
import type { Job } from "bullmq";
import { extractDiagnosisContext } from "../services/contextService.js";
import { logEvent } from "../services/logger.js";
import { publishDiagnosisAndFix } from "../services/patchService.js";
import {
  checkTenantPolicyAndQuota,
  consumeTenantQuota,
  rollbackTenantQuota,
} from "../services/quota.js";
import { fetchRepoConfig, matchesBranchFilter } from "../services/repoConfig.js";
import { createRunEventEmitter } from "../services/telemetryPublisher.js";
import type { WorkerDependencies } from "../types.js";

export const defaultWorkerDependencies: WorkerDependencies = {
  createCachedInstallationOctokit,
  fetchFailedJobLogs,
  sanitizeLogs,
  extractStackLocations,
  fetchReferencedFiles,
  fetchCommitAndPrContext,
  diagnoseFailure,
  postDiagnosisComment,
  createFixPr,
  checkTenantPolicyAndQuota,
  consumeTenantQuota,
  rollbackTenantQuota,
  fetchRepoConfig,
};

export async function processDiagnosisJob(
  job: Pick<Job<CiDiagnosisJob>, "id" | "data" | "attemptsMade">,
  deps: WorkerDependencies = defaultWorkerDependencies,
): Promise<{
  workflowRunId: number;
  status: Extract<WorkflowRunStatus, "completed" | "pr_opened" | "failed">;
  contextSummary?: IWorkflowRunContextSummary;
  diagnosis?: DiagnosisResult;
  draftPrUrl?: string;
}> {
  const parsedJob = CiDiagnosisJobSchema.parse(job.data);

  const filter = {
    repoFullName: parsedJob.repoFullName,
    workflowRunId: parsedJob.workflowRunId,
    runAttempt: parsedJob.runAttempt,
  };

  logEvent("info", "ci_diagnosis.job.received", {
    jobId: job.id,
    attemptsMade: job.attemptsMade,
    installationId: parsedJob.installationId,
    repoFullName: parsedJob.repoFullName,
    workflowRunId: parsedJob.workflowRunId,
    runAttempt: parsedJob.runAttempt,
  });

  const runRecord = await WorkflowRunRecord.findOneAndUpdate(
    filter,
    {
      $set: {
        installationId: parsedJob.installationId,
        ownerLogin: parsedJob.repoOwner,
        repoOwner: parsedJob.repoOwner,
        repoName: parsedJob.repoName,
        workflowName: parsedJob.workflowName,
        headSha: parsedJob.headSha,
        headBranch: parsedJob.headBranch,
        prNumber: parsedJob.prNumber,
        htmlUrl: parsedJob.htmlUrl,
        jobId: job.id ?? undefined,
        status: "queued",
        errorMessage: null,
      },
    },
    { upsert: true, new: true },
  );

  const emitStatus = createRunEventEmitter(
    runRecord._id.toString(),
    parsedJob,
    job.id,
    deps.publishEvent,
  );

  logEvent("info", "ci_diagnosis.record.queued", {
    jobId: job.id,
    repoFullName: parsedJob.repoFullName,
    workflowRunId: parsedJob.workflowRunId,
    runAttempt: parsedJob.runAttempt,
  });
  await emitStatus("queued", "queued");

  let tenantPolicy: Awaited<ReturnType<typeof checkTenantPolicyAndQuota>> | undefined;
  let quotaCharged = false;
  const chargeKey =
    job.id ??
    `${parsedJob.repoFullName}:${parsedJob.workflowRunId}:${parsedJob.runAttempt}`;

  try {
    tenantPolicy = await deps.checkTenantPolicyAndQuota(
      parsedJob.installationId,
      { redisClient: deps.quotaRedisClient },
    );

    if (!tenantPolicy.allowed) {
      const reason = tenantPolicy.reason ?? "Tenant quota or policy rejected";
      await WorkflowRunRecord.findOneAndUpdate(filter, {
        $set: { status: "failed", errorMessage: reason, completedAt: new Date() },
      });

      logEvent("warn", "ci_diagnosis.quota.exceeded", {
        jobId: job.id,
        installationId: parsedJob.installationId,
        repoFullName: parsedJob.repoFullName,
        workflowRunId: parsedJob.workflowRunId,
        reason,
      });
      await emitStatus("failed", "failed");

      return { workflowRunId: parsedJob.workflowRunId, status: "failed" };
    }

    await WorkflowRunRecord.findOneAndUpdate(
      filter,
      {
        $set: {
          status: "processing",
          ownerLogin: tenantPolicy.ownerLogin ?? parsedJob.repoOwner,
          startedAt: new Date(),
        },
      },
      { new: true },
    );

    logEvent("info", "ci_diagnosis.job.processing", {
      jobId: job.id,
      repoFullName: parsedJob.repoFullName,
      workflowRunId: parsedJob.workflowRunId,
      runAttempt: parsedJob.runAttempt,
      headSha: parsedJob.headSha,
      hasCustomGeminiKey: Boolean(tenantPolicy.geminiApiKey),
    });
    await emitStatus("processing", "processing");

    const octokit = await deps.createCachedInstallationOctokit(
      parsedJob.installationId,
      deps.tokenCache,
    );

    const repoConfig = await deps.fetchRepoConfig(
      octokit,
      parsedJob.repoOwner,
      parsedJob.repoName,
      parsedJob.headSha,
    );

    if (!repoConfig.enabled) {
      logEvent("info", "ci_diagnosis.repo_config.disabled", {
        jobId: job.id,
        repoFullName: parsedJob.repoFullName,
        workflowRunId: parsedJob.workflowRunId,
      });

      await WorkflowRunRecord.findOneAndUpdate(filter, {
        $set: { status: "completed", completedAt: new Date() },
      });
      await emitStatus("completed", "completed");

      return { workflowRunId: parsedJob.workflowRunId, status: "completed" };
    }

    if (
      repoConfig.branches.length > 0 &&
      !matchesBranchFilter(parsedJob.headBranch, repoConfig.branches)
    ) {
      logEvent("info", "ci_diagnosis.repo_config.branch_ignored", {
        jobId: job.id,
        repoFullName: parsedJob.repoFullName,
        headBranch: parsedJob.headBranch,
        allowedBranches: repoConfig.branches,
      });

      await WorkflowRunRecord.findOneAndUpdate(filter, {
        $set: { status: "completed", completedAt: new Date() },
      });
      await emitStatus("completed", "completed");

      return { workflowRunId: parsedJob.workflowRunId, status: "completed" };
    }

    const { sanitizedJobs, referencedFiles, commitAndPrContext, contextSummary } =
      await extractDiagnosisContext(octokit, parsedJob, job.id, deps);

    const aiResult = await deps.diagnoseFailure(
      {
        repoFullName: parsedJob.repoFullName,
        workflowName: parsedJob.workflowName,
        headBranch: parsedJob.headBranch,
        headSha: parsedJob.headSha,
        sanitizedJobs,
        referencedFiles,
        commitAndPrContext,
      },
      tenantPolicy.geminiApiKey
        ? { apiKey: tenantPolicy.geminiApiKey }
        : undefined,
    );

    const quotaConsume = await deps.consumeTenantQuota(tenantPolicy, {
      chargeKey,
      redisClient: deps.quotaRedisClient,
    });
    if (quotaConsume.exceeded) {
      const reason =
        quotaConsume.reason ?? "Tenant monthly diagnosis quota exceeded";
      await WorkflowRunRecord.findOneAndUpdate(filter, {
        $set: { status: "failed", errorMessage: reason, completedAt: new Date() },
      });

      logEvent("warn", "ci_diagnosis.quota.exceeded", {
        jobId: job.id,
        installationId: parsedJob.installationId,
        repoFullName: parsedJob.repoFullName,
        workflowRunId: parsedJob.workflowRunId,
        reason,
      });
      await emitStatus("failed", "failed");

      return { workflowRunId: parsedJob.workflowRunId, status: "failed" };
    }
    quotaCharged = quotaConsume.charged;

    logEvent("info", "ci_diagnosis.ai.diagnosed", {
      jobId: job.id,
      repoFullName: parsedJob.repoFullName,
      workflowRunId: parsedJob.workflowRunId,
      failureCategory: aiResult.diagnosis.failureCategory,
      confidenceScore: aiResult.diagnosis.confidenceScore,
      isAutoFixable: aiResult.diagnosis.isAutoFixable,
      promptTokens: aiResult.usage.promptTokens,
      candidatesTokens: aiResult.usage.candidatesTokens,
      latencyMs: aiResult.latencyMs,
    });

    await emitStatus("diagnosed", "processing", {
      failureCategory: aiResult.diagnosis.failureCategory,
      rootCauseTitle: aiResult.diagnosis.rootCauseTitle,
      confidenceScore: aiResult.diagnosis.confidenceScore,
      isAutoFixable: aiResult.diagnosis.isAutoFixable,
      latencyMs: aiResult.latencyMs,
    });

    const published = await publishDiagnosisAndFix({
      octokit,
      runRecordId: runRecord._id,
      filter,
      jobData: parsedJob,
      jobId: job.id,
      aiResult,
      sanitizedJobs,
      contextSummary,
      tenantPolicy,
      repoConfig,
      deps,
    });

    logEvent("info", "ci_diagnosis.job.completed", {
      jobId: job.id,
      repoFullName: parsedJob.repoFullName,
      workflowRunId: parsedJob.workflowRunId,
      runAttempt: parsedJob.runAttempt,
      status: published.finalStatus,
    });

    await emitStatus(published.finalStatus, published.finalStatus, {
      failureCategory: aiResult.diagnosis.failureCategory,
      rootCauseTitle: aiResult.diagnosis.rootCauseTitle,
      confidenceScore: aiResult.diagnosis.confidenceScore,
      isAutoFixable: aiResult.diagnosis.isAutoFixable,
      latencyMs: aiResult.latencyMs,
      ...(published.draftPrNumber !== undefined
        ? { draftPrNumber: published.draftPrNumber }
        : {}),
      ...(published.draftPrUrl !== undefined
        ? { draftPrUrl: published.draftPrUrl }
        : {}),
    });

    return {
      workflowRunId: parsedJob.workflowRunId,
      status: published.finalStatus,
      contextSummary,
      diagnosis: aiResult.diagnosis,
      ...(published.draftPrUrl !== undefined
        ? { draftPrUrl: published.draftPrUrl }
        : {}),
    };
  } catch (error) {
    if (quotaCharged && tenantPolicy) {
      await deps.rollbackTenantQuota(tenantPolicy, {
        chargeKey,
        redisClient: deps.quotaRedisClient,
      });
    }

    const errorMessage =
      error instanceof Error ? error.message : "Unknown worker error";

    await WorkflowRunRecord.findOneAndUpdate(filter, {
      $set: { status: "failed", errorMessage, completedAt: new Date() },
    });

    logEvent("error", "ci_diagnosis.job.failed", {
      jobId: job.id,
      repoFullName: parsedJob.repoFullName,
      workflowRunId: parsedJob.workflowRunId,
      runAttempt: parsedJob.runAttempt,
      error: errorMessage,
    });

    await emitStatus("failed", "failed");

    throw error;
  }
}
