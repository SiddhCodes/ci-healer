import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkflowRunRecord } from "./models/workflow-run-record.js";
import {
  STALE_RUN_ERROR_MESSAGE,
  STALE_RUN_TIMEOUT_MS,
  resolveStaleDiagnosisRuns,
} from "./repositories/runsRepository.js";

describe("resolveStaleDiagnosisRuns", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("marks stale queued/processing runs older than 5 minutes as failed", async () => {
    const updateManySpy = vi
      .spyOn(WorkflowRunRecord, "updateMany")
      .mockResolvedValue({
        acknowledged: true,
        matchedCount: 2,
        modifiedCount: 2,
        upsertedCount: 0,
        upsertedId: null,
      });

    const modified = await resolveStaleDiagnosisRuns({
      installationIds: [12345],
    });

    expect(modified).toBe(2);
    expect(updateManySpy).toHaveBeenCalledTimes(1);

    const [filterArg, updateArg] = updateManySpy.mock.calls[0] as [
      Record<string, unknown>,
      { $set: Record<string, unknown> },
    ];
    expect(filterArg.status).toEqual({ $in: ["queued", "processing"] });
    expect(filterArg.installationId).toEqual({ $in: [12345] });
    const cutoff = (filterArg.updatedAt as { $lt: Date }).$lt;
    expect(cutoff).toBeInstanceOf(Date);
    expect(Date.now() - cutoff.getTime()).toBeGreaterThanOrEqual(
      STALE_RUN_TIMEOUT_MS - 1000,
    );
    expect(updateArg.$set.status).toBe("failed");
    expect(updateArg.$set.errorMessage).toBe(STALE_RUN_ERROR_MESSAGE);
    expect(updateArg.$set.completedAt).toBeInstanceOf(Date);
  });
});
