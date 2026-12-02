import { WorkflowRunRecord } from "../models/workflow-run-record.js";

export const STALE_RUN_TIMEOUT_MS = 5 * 60 * 1000;
export const STALE_RUN_ERROR_MESSAGE =
  "Diagnosis timed out or worker restarted before completion";

/**
 * Transitions stale queued/processing diagnosis runs older than maxAgeMs
 * to `failed` so interrupted worker restarts never leave runs stuck.
 */
export async function resolveStaleDiagnosisRuns(options?: {
  installationIds?: number[];
  maxAgeMs?: number;
}): Promise<number> {
  const cutoff = new Date(
    Date.now() - (options?.maxAgeMs ?? STALE_RUN_TIMEOUT_MS),
  );
  const filter: Record<string, unknown> = {
    status: { $in: ["queued", "processing"] },
    updatedAt: { $lt: cutoff },
  };

  if (options?.installationIds && options.installationIds.length > 0) {
    filter.installationId = { $in: options.installationIds };
  }

  const now = new Date();
  const result = await WorkflowRunRecord.updateMany(filter, {
    $set: {
      status: "failed",
      errorMessage: STALE_RUN_ERROR_MESSAGE,
      completedAt: now,
    },
  });

  return result.modifiedCount ?? 0;
}
