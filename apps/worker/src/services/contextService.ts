import type {
  CommitAndPrContext,
  ReferencedFileSnippet,
  SanitizedJobLog,
} from "@ci-healer/core";
import type { IWorkflowRunContextSummary } from "@ci-healer/db";
import type { CiDiagnosisJob } from "@ci-healer/shared";
import type { InstallationOctokit, WorkerDependencies } from "../types.js";
import { logEvent } from "./logger.js";

export interface ExtractedDiagnosisContext {
  sanitizedJobs: SanitizedJobLog[];
  referencedFiles: ReferencedFileSnippet[];
  commitAndPrContext: CommitAndPrContext;
  contextSummary: IWorkflowRunContextSummary;
}

/**
 * Gathers grounded CI context for Gemini:
 * downloads failed job logs, sanitizes boilerplate, extracts referenced stack frames,
 * and fetches the relevant source snippets alongside commit/PR diffs in parallel.
 */
export async function extractDiagnosisContext(
  octokit: InstallationOctokit,
  jobData: CiDiagnosisJob,
  jobId: string | undefined,
  deps: Pick<
    WorkerDependencies,
    | "fetchFailedJobLogs"
    | "sanitizeLogs"
    | "extractStackLocations"
    | "fetchReferencedFiles"
    | "fetchCommitAndPrContext"
  >,
): Promise<ExtractedDiagnosisContext> {
  const failedJobLogs = await deps.fetchFailedJobLogs(
    octokit,
    jobData.repoOwner,
    jobData.repoName,
    jobData.workflowRunId,
  );

  const sanitizedJobs = deps.sanitizeLogs(failedJobLogs);
  const combinedSanitizedLog = sanitizedJobs
    .map((entry) => entry.sanitizedLog)
    .join("\n");
  const extractedLocations = deps.extractStackLocations(combinedSanitizedLog);

  const [referencedFiles, commitAndPrContext] = await Promise.all([
    deps.fetchReferencedFiles(
      octokit,
      jobData.repoOwner,
      jobData.repoName,
      jobData.headSha,
      extractedLocations,
    ),
    deps.fetchCommitAndPrContext(
      octokit,
      jobData.repoOwner,
      jobData.repoName,
      jobData.headSha,
      jobData.prNumber,
    ),
  ]);

  const contextSummary: IWorkflowRunContextSummary = {
    failedJobCount: sanitizedJobs.length,
    failedJobs: sanitizedJobs.map((entry) => ({
      jobId: entry.jobId,
      jobName: entry.jobName,
      failedSteps: entry.failedSteps,
      sanitizedLogLineCount: entry.keptLineCount,
      sanitizedLogPreview: entry.sanitizedLog,
    })),
    extractedLocations,
    referencedFiles,
    commitSha: commitAndPrContext.commitSha,
    commitMessage: commitAndPrContext.commitMessage,
    changedFilesCount: commitAndPrContext.commitFiles.length,
    changedFiles: commitAndPrContext.commitFiles.map((f) => f.filename),
    prFilesCount: commitAndPrContext.prFiles.length,
  };

  logEvent("info", "ci_diagnosis.context.extracted", {
    jobId,
    repoFullName: jobData.repoFullName,
    workflowRunId: jobData.workflowRunId,
    failedJobCount: contextSummary.failedJobCount,
    extractedLocationCount: contextSummary.extractedLocations.length,
    referencedFileCount: contextSummary.referencedFiles.length,
    changedFilesCount: contextSummary.changedFilesCount,
    prFilesCount: contextSummary.prFilesCount,
  });

  return {
    sanitizedJobs,
    referencedFiles,
    commitAndPrContext,
    contextSummary,
  };
}
