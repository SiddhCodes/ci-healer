import { Installation, User, WorkflowRunRecord } from "@ci-healer/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMongoAuthStore } from "./authStore.js";
import { createMongoRunsStore } from "./runsStore.js";

describe("createMongoAuthStore BYOK plan and quota behavior", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("activates 'byok' on saveByokKey and restores 'free' on removeByokKey", async () => {
    const updateSpy = vi
      .spyOn(User, "findByIdAndUpdate")
      .mockResolvedValue({} as never);

    const store = createMongoAuthStore();
    const saved = await store.saveByokKey("user-1", "enc-key");
    expect(saved).toEqual({ hasCustomKey: true, plan: "byok" });
    expect(updateSpy).toHaveBeenNthCalledWith(1, "user-1", {
      $unset: { previousPlan: 1 },
      $set: {
        encryptedGeminiKey: "enc-key",
        hasCustomKey: true,
        plan: "byok",
      },
    });

    const removed = await store.removeByokKey("user-1");
    expect(removed).toEqual({ hasCustomKey: false, plan: "free" });
    expect(updateSpy).toHaveBeenNthCalledWith(2, "user-1", {
      $unset: { encryptedGeminiKey: 1, previousPlan: 1 },
      $set: {
        hasCustomKey: false,
        plan: "free",
      },
    });
  });

  it("resets expired monthly quota in getMe and normalizes legacy plans to free", async () => {
    const pastReset = new Date("2020-01-01T00:00:00.000Z");
    const nextReset = new Date("2027-01-01T00:00:00.000Z");

    vi.spyOn(User, "findById").mockReturnValue({
      lean: vi.fn().mockResolvedValue({
        _id: { toString: () => "user-1" },
        githubId: "gh-1",
        username: "octocat",
        plan: "pro",
        hasCustomKey: false,
        monthlyHealsUsed: 18,
        quotaResetAt: pastReset,
      }),
    } as never);

    const resetUpdateSpy = vi
      .spyOn(User, "findOneAndUpdate")
      .mockReturnValue({
        lean: vi.fn().mockResolvedValue({
          _id: { toString: () => "user-1" },
          githubId: "gh-1",
          username: "octocat",
          plan: "pro",
          hasCustomKey: false,
          monthlyHealsUsed: 0,
          quotaResetAt: nextReset,
        }),
      } as never);

    vi.spyOn(Installation, "find").mockReturnValue({
      sort: vi.fn().mockReturnValue({
        lean: vi.fn().mockResolvedValue([]),
      }),
    } as never);

    const store = createMongoAuthStore();
    const me = await store.getMe("user-1", []);

    expect(resetUpdateSpy).toHaveBeenCalledTimes(1);
    expect(me?.user).toMatchObject({
      plan: "free",
      hasCustomKey: false,
      monthlyHealsUsed: 0,
      monthlyQuotaLimit: 20,
      quotaResetAt: nextReset.toISOString(),
    });
  });
});

describe("createMongoRunsStore stats aggregation", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("computes dashboard stats via MongoDB aggregation without loading run IDs into memory", async () => {
    const aggregateSpy = vi
      .spyOn(WorkflowRunRecord, "aggregate")
      .mockResolvedValueOnce([
        { totalRunsAnalyzed: 12, autoFixPrsOpened: 5 },
      ] as never)
      .mockResolvedValueOnce([
        {
          latency: [{ avgLatency: 1423.6 }],
          categories: [
            { _id: "type_error", count: 7 },
            { _id: "lint_error", count: 3 },
          ],
        },
      ] as never);

    const findSpy = vi.spyOn(WorkflowRunRecord, "find");
    const store = createMongoRunsStore();
    const stats = await store.getStats([1001]);

    expect(findSpy).not.toHaveBeenCalled();
    expect(aggregateSpy).toHaveBeenCalledTimes(2);
    expect(stats).toEqual({
      totalRunsAnalyzed: 12,
      meanLatencyMs: 1424,
      autoFixPrsOpened: 5,
      topFailureCategory: { category: "type_error", count: 7 },
      failureCategoryBreakdown: [
        { category: "type_error", count: 7 },
        { category: "lint_error", count: 3 },
      ],
    });
  });
});
