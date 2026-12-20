import { User, WorkflowRunRecord } from "@ci-healer/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMongoAuthStore } from "./authStore.js";
import { createMongoRunsStore } from "./runsStore.js";

describe("createMongoAuthStore BYOK plan restoration", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("saves previousPlan='pro' when activating BYOK and restores 'pro' on removal", async () => {
    const findByIdSpy = vi
      .spyOn(User, "findById")
      .mockReturnValueOnce({
        select: vi.fn().mockReturnValue({
          lean: vi.fn().mockResolvedValue({ plan: "pro" }),
        }),
      } as never)
      .mockReturnValueOnce({
        select: vi.fn().mockReturnValue({
          lean: vi.fn().mockResolvedValue({ plan: "byok", previousPlan: "pro" }),
        }),
      } as never);

    const updateSpy = vi
      .spyOn(User, "findByIdAndUpdate")
      .mockResolvedValue({} as never);

    const store = createMongoAuthStore();
    const saved = await store.saveByokKey("user-1", "enc-key");
    expect(saved).toEqual({ hasCustomKey: true, plan: "byok" });
    expect(updateSpy).toHaveBeenNthCalledWith(1, "user-1", {
      $set: {
        encryptedGeminiKey: "enc-key",
        hasCustomKey: true,
        plan: "byok",
        previousPlan: "pro",
      },
    });

    const removed = await store.removeByokKey("user-1");
    expect(removed).toEqual({ hasCustomKey: false, plan: "pro" });
    expect(updateSpy).toHaveBeenNthCalledWith(2, "user-1", {
      $unset: { encryptedGeminiKey: 1, previousPlan: 1 },
      $set: {
        hasCustomKey: false,
        plan: "pro",
      },
    });
    expect(findByIdSpy).toHaveBeenCalledTimes(2);
  });

  it("defaults back to 'free' when no prior 'pro' plan was recorded", async () => {
    vi.spyOn(User, "findById").mockReturnValue({
      select: vi.fn().mockReturnValue({
        lean: vi.fn().mockResolvedValue({ plan: "byok", previousPlan: "free" }),
      }),
    } as never);
    const updateSpy = vi
      .spyOn(User, "findByIdAndUpdate")
      .mockResolvedValue({} as never);

    const store = createMongoAuthStore();
    const removed = await store.removeByokKey("user-2");

    expect(removed).toEqual({ hasCustomKey: false, plan: "free" });
    expect(updateSpy).toHaveBeenCalledWith("user-2", {
      $unset: { encryptedGeminiKey: 1, previousPlan: 1 },
      $set: {
        hasCustomKey: false,
        plan: "free",
      },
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
