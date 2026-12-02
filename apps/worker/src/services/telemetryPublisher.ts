import type { WorkflowRunStatus } from "@ci-healer/db";
import {
  getInstallationEventsChannel,
  type CiDiagnosisJob,
  type DiagnosisStreamEvent,
  type DiagnosisStreamStage,
} from "@ci-healer/shared";
import { logEvent } from "./logger.js";

export type RunEventEmitter = (
  stage: DiagnosisStreamStage,
  status: WorkflowRunStatus,
  extra?: Partial<DiagnosisStreamEvent>,
) => Promise<void>;

export function createRunEventEmitter(
  runRecordId: string,
  jobData: CiDiagnosisJob,
  jobId: string | undefined,
  publishEvent?: (channel: string, payload: string) => Promise<unknown>,
): RunEventEmitter {
  return async (stage, status, extra = {}) => {
    if (!publishEvent) return;

    const eventPayload: DiagnosisStreamEvent = {
      type: "diagnosis.status",
      runRecordId,
      installationId: jobData.installationId,
      repoFullName: jobData.repoFullName,
      workflowRunId: jobData.workflowRunId,
      workflowName: jobData.workflowName,
      runAttempt: jobData.runAttempt,
      headSha: jobData.headSha,
      headBranch: jobData.headBranch,
      prNumber: jobData.prNumber,
      htmlUrl: jobData.htmlUrl,
      stage,
      status,
      timestamp: new Date().toISOString(),
      ...extra,
    };

    try {
      await publishEvent(
        getInstallationEventsChannel(jobData.installationId),
        JSON.stringify(eventPayload),
      );
    } catch (err) {
      logEvent("warn", "ci_diagnosis.pubsub.publish_failed", {
        jobId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };
}
