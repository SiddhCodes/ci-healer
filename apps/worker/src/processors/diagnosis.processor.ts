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
import type { RepoCiHealerConfig } from "@ci-healer/shared";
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
import {
  createRunEventEmitter,
  type RunEventEmitter,
} from "../services/telemetryPublisher.js";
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

interface RunFilter {
  repoFullName: string;
  workflowRunId: number;
  runAttempt: number;
}

async function markRunRejected(
  filter: RunFilter,
  parsedJob: CiDiagnosisJob,
  jobId: string | undefined,
  reason: string,
  emitStatus: RunEventEmitter,
): Promise<{ workflowRunId: number; status: "failed" }> {
  await WorkflowRunRecord.findOneAndUpdate(filter, {
    $set: { status: "failed", errorMessage: reason, completedAt: new Date() },
  });

  logEvent("warn", "ci_diagnosis.quota.exceeded", {
    jobId,
    installationId: parsedJob.installationId,
    repoFullName: parsedJob.repoFullName,
    workflowRunId: parsedJob.workflowRunId,
    reason,
  });
  await emitStatus("failed", "failed");

  return { workflowRunId: parsedJob.workflowRunId, status: "failed" };
}

async function shouldSkipByRepoConfig(
  repoConfig: RepoCiHealerConfig,
  parsedJob: CiDiagnosisJob,
  jobId: string | undefined,
  filter: RunFilter,
  emitStatus: RunEventEmitter,
): Promise<boolean> {
  if (!repoConfig.enabled) {
    logEvent("info", "ci_diagnosis.repo_config.disabled", {
      jobId,
      repoFullName: parsedJob.repoFullName,
      workflowRunId: parsedJob.workflowRunId,
    });
  } else if (
    repoConfig.branches.length > 0 &&
    !matchesBranchFilter(parsedJob.headBranch, repoConfig.branches)
  ) {
    logEvent("info", "ci_diagnosis.repo_config.branch_ignored", {
      jobId,
      repoFullName: parsedJob.repoFullName,
      headBranch: parsedJob.headBranch,
      allowedBranches: repoConfig.branches,
    });
  } else {
    return false;
  }

  await WorkflowRunRecord.findOneAndUpdate(filter, {
    $set: { status: "completed", completedAt: new Date() },
  });
  await emitStatus("completed", "completed");
  return true;
}

/**
 * End-to-end BullMQ job processor for a single failed GitHub Actions workflow run:
 * 1. Persist `queued` run record & stream initial SSE status.
 * 2. Run read-only tenant suspension, BYOK decryption, and quota pre-flight check.
 * 3. Check `.ci-healer.yml` opt-out / branch filters.
 * 4. Fetch & sanitize logs, extract stack snippets, and call Gemini for structured diagnosis.
 * 5. Atomically charge 1 monthly quota unit (with compensating rollback on later failure).
 * 6. Post PR/commit comment, run source-only guardrails, and open Draft Fix PR if safe.
 */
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

  const filter: RunFilter = {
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

  // 1. Upsert queued record and initialize live SSE status emitter.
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
  let chargedMonthKey: string | undefined;
  const chargeKey =
    job.id ??
    `${parsedJob.repoFullName}:${parsedJob.workflowRunId}:${parsedJob.runAttempt}`;

  try {
    // 2. Pre-flight tenant suspension, BYOK decryption, and quota check (read-only).
    tenantPolicy = await deps.checkTenantPolicyAndQuota(
      parsedJob.installationId,
      { redisClient: deps.quotaRedisClient },
    );

    if (!tenantPolicy.allowed) {
      return await markRunRejected(
        filter,
        parsedJob,
        job.id,
        tenantPolicy.reason ?? "Tenant quota or policy rejected",
        emitStatus,
      );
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

    // 3. Respect per-repository `.ci-healer.yml` opt-out and branch filters.
    const repoConfig = await deps.fetchRepoConfig(
      octokit,
      parsedJob.repoOwner,
      parsedJob.repoName,
      parsedJob.headSha,
    );

    if (
      await shouldSkipByRepoConfig(repoConfig, parsedJob, job.id, filter, emitStatus)
    ) {
      return { workflowRunId: parsedJob.workflowRunId, status: "completed" };
    }

    // 4. Extract sanitized CI context and run Gemini diagnosis.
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

    // 5. Idempotently charge 1 quota unit only after Gemini succeeds.
    const quotaConsume = await deps.consumeTenantQuota(tenantPolicy, {
      chargeKey,
      redisClient: deps.quotaRedisClient,
    });
    if (quotaConsume.exceeded) {
      return await markRunRejected(
        filter,
        parsedJob,
        job.id,
        quotaConsume.reason ?? "Tenant monthly diagnosis quota exceeded",
        emitStatus,
      );
    }
    quotaCharged = quotaConsume.charged;
    chargedMonthKey = quotaConsume.chargedMonthKey;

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

    // 6. Publish GitHub comment, enforce guardrails, open Draft Fix PR, and persist report.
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
        ...(chargedMonthKey ? { chargedMonthKey } : {}),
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
