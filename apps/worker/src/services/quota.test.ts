import { Installation, User } from "@ci-healer/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { processDiagnosisJob } from "../processors/diagnosis.processor.js";
import type { WorkerDependencies } from "../types.js";
import {
  checkTenantPolicyAndQuota,
  consumeTenantQuota,
  rollbackTenantQuota,
  type QuotaRedisClient,
} from "./quota.js";

function createInMemoryQuotaRedis(): QuotaRedisClient & {
  store: Map<string, string>;
} {
  const store = new Map<string, string>();
  return {
    store,
    async get(key) {
      return store.get(key) ?? null;
    },
    async set(key, value, _ex, _ttl, mode) {
      if (mode === "NX" && store.has(key)) {
        return null;
      }
      store.set(key, value);
      return "OK";
    },
    async incr(key) {
      const next = (Number.parseInt(store.get(key) ?? "0", 10) || 0) + 1;
      store.set(key, String(next));
      return next;
    },
    async decr(key) {
      const next = (Number.parseInt(store.get(key) ?? "0", 10) || 0) - 1;
      store.set(key, String(next));
      return next;
    },
    async del(key) {
      return store.delete(key) ? 1 : 0;
    },
    async expire() {
      return 1;
    },
  };
}

describe("quota check, idempotent charge, and rollback", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("checks availability read-only without incrementing Redis or Mongo", async () => {
    const redis = createInMemoryQuotaRedis();
    vi.spyOn(Installation, "findOne").mockReturnValue({
      lean: vi.fn().mockResolvedValue({
        installationId: 100,
        accountLogin: "acme",
        ownerGithubId: "gh-1",
        suspendedAt: null,
        settings: {
          autoDraftPr: true,
          protectedPaths: [".env*"],
          allowedCategories: [],
        },
      }),
    } as never);

    const updateOneSpy = vi.spyOn(User, "updateOne");
    const findOneAndUpdateSpy = vi.spyOn(User, "findOneAndUpdate");

    vi.spyOn(User, "findOne").mockReturnValue({
      lean: vi.fn().mockResolvedValue({
        githubId: "gh-1",
        plan: "free",
        hasCustomKey: false,
        monthlyHealsUsed: 3,
        quotaResetAt: new Date(Date.now() + 86_400_000),
      }),
    } as never);

    const policy = await checkTenantPolicyAndQuota(100, { redisClient: redis });
    expect(policy.allowed).toBe(true);
    expect(policy.monthlyLimit).toBe(20);
    expect(redis.store.size).toBe(0);
    expect(updateOneSpy).not.toHaveBeenCalled();
    expect(findOneAndUpdateSpy).not.toHaveBeenCalled();
  });

  it("prevents double-charging on BullMQ retries for the same jobId", async () => {
    const redis = createInMemoryQuotaRedis();
    const findOneAndUpdateSpy = vi
      .spyOn(User, "findOneAndUpdate")
      .mockReturnValue({
        lean: vi.fn().mockResolvedValue({ githubId: "gh-1", monthlyHealsUsed: 1 }),
      } as never);

    const policy = {
      allowed: true,
      userGithubId: "gh-1",
      userPlan: "free" as const,
      monthlyLimit: 20,
      installationSettings: {
        autoDraftPr: true,
        protectedPaths: [],
        allowedCategories: [],
      },
    };

    const first = await consumeTenantQuota(policy, {
      chargeKey: "job-123",
      redisClient: redis,
    });
    const retry = await consumeTenantQuota(policy, {
      chargeKey: "job-123",
      redisClient: redis,
    });

    expect(first).toEqual({
      charged: true,
      chargedMonthKey: expect.stringMatching(/^\d{4}-\d{2}$/),
    });
    expect(retry).toEqual({ charged: false, alreadyCharged: true });
    expect(findOneAndUpdateSpy).toHaveBeenCalledTimes(1);
  });

  it("rolls back Redis counter and charge lock when Mongo limit update returns null", async () => {
    const redis = createInMemoryQuotaRedis();
    vi.spyOn(User, "findOneAndUpdate").mockReturnValue({
      lean: vi.fn().mockResolvedValue(null),
    } as never);

    const policy = {
      allowed: true,
      userGithubId: "gh-1",
      userPlan: "free" as const,
      monthlyLimit: 20,
      installationSettings: {
        autoDraftPr: true,
        protectedPaths: [],
        allowedCategories: [],
      },
    };

    const result = await consumeTenantQuota(policy, {
      chargeKey: "job-race",
      redisClient: redis,
    });

    expect(result.charged).toBe(false);
    expect(result.exceeded).toBe(true);
    expect(redis.store.get("quota:charged:job-race")).toBeUndefined();
    const monthlyEntry = [...redis.store.entries()].find(([k]) =>
      k.startsWith("quota:user:gh-1:"),
    );
    expect(monthlyEntry?.[1]).toBe("0");
  });

  it("does not consume quota when .ci-healer.yml disables healing", async () => {
    const { WorkflowRunRecord } = await import("@ci-healer/db");
    vi.spyOn(WorkflowRunRecord, "findOneAndUpdate").mockResolvedValue({
      _id: { toString: () => "run-obj-1" },
    } as never);

    const consumeMock = vi.fn();
    const diagnoseMock = vi.fn();

    const deps: WorkerDependencies = {
      createCachedInstallationOctokit: vi.fn().mockResolvedValue({} as never),
      fetchFailedJobLogs: vi.fn(),
      sanitizeLogs: vi.fn(),
      extractStackLocations: vi.fn(),
      fetchReferencedFiles: vi.fn(),
      fetchCommitAndPrContext: vi.fn(),
      diagnoseFailure: diagnoseMock,
      postDiagnosisComment: vi.fn(),
      createFixPr: vi.fn(),
      checkTenantPolicyAndQuota: vi.fn().mockResolvedValue({
        allowed: true,
        userGithubId: "gh-1",
        userPlan: "free",
        monthlyLimit: 20,
        installationSettings: {
          autoDraftPr: true,
          protectedPaths: [],
          allowedCategories: [],
        },
      }),
      consumeTenantQuota: consumeMock,
      rollbackTenantQuota: vi.fn(),
      fetchRepoConfig: vi.fn().mockResolvedValue({
        enabled: false,
        branches: [],
        ignorePaths: [],
        draftPr: true,
        maxFilesPerPatch: 3,
      }),
    };

    const res = await processDiagnosisJob(
      {
        id: "job-disabled",
        attemptsMade: 0,
        data: {
          installationId: 100,
          repoOwner: "acme",
          repoName: "app",
          repoFullName: "acme/app",
          workflowRunId: 500,
          workflowName: "CI",
          runAttempt: 1,
          headSha: "abc123",
          headBranch: "main",
          prNumber: 1,
          htmlUrl: "https://github.com/acme/app/actions/runs/500",
        },
      },
      deps,
    );

    expect(res.status).toBe("completed");
    expect(diagnoseMock).not.toHaveBeenCalled();
    expect(consumeMock).not.toHaveBeenCalled();
  });

  it("rolls back the exact charged UTC month key without decrementing a rolled-over month in Mongo", async () => {
    const redis = createInMemoryQuotaRedis();
    redis.store.set("quota:user:gh-1:1999-12", "4");
    redis.store.set("quota:charged:job-rollover", "1");

    const updateOneSpy = vi
      .spyOn(User, "updateOne")
      .mockResolvedValue({} as never);

    const policy = {
      allowed: true,
      userGithubId: "gh-1",
      userPlan: "free" as const,
      monthlyLimit: 20,
      installationSettings: {
        autoDraftPr: true,
        protectedPaths: [],
        allowedCategories: [],
      },
    };

    await rollbackTenantQuota(policy, {
      chargeKey: "job-rollover",
      chargedMonthKey: "1999-12",
      redisClient: redis,
    });

    expect(updateOneSpy).not.toHaveBeenCalled();
    expect(redis.store.get("quota:user:gh-1:1999-12")).toBe("3");
    expect(redis.store.get("quota:charged:job-rollover")).toBeUndefined();
  });

  it("compensates both Mongo and Redis on rollbackTenantQuota", async () => {
    const redis = createInMemoryQuotaRedis();
    const updateOneSpy = vi
      .spyOn(User, "updateOne")
      .mockResolvedValue({} as never);
    vi.spyOn(User, "findOneAndUpdate").mockReturnValue({
      lean: vi.fn().mockResolvedValue({ githubId: "gh-1", monthlyHealsUsed: 1 }),
    } as never);

    const policy = {
      allowed: true,
      userGithubId: "gh-1",
      userPlan: "free" as const,
      monthlyLimit: 20,
      installationSettings: {
        autoDraftPr: true,
        protectedPaths: [],
        allowedCategories: [],
      },
    };

    await consumeTenantQuota(policy, {
      chargeKey: "job-rb",
      redisClient: redis,
    });
    await rollbackTenantQuota(policy, {
      chargeKey: "job-rb",
      redisClient: redis,
    });

    expect(updateOneSpy).toHaveBeenCalledWith(
      { githubId: "gh-1", monthlyHealsUsed: { $gt: 0 } },
      { $inc: { monthlyHealsUsed: -1 } },
    );
    expect(redis.store.get("quota:charged:job-rb")).toBeUndefined();
    const monthlyEntry = [...redis.store.entries()].find(([k]) =>
      k.startsWith("quota:user:gh-1:"),
    );
    expect(monthlyEntry?.[1]).toBe("0");
  });

  it("fails closed when the installation owner has no registered User document", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(Installation, "findOne").mockReturnValue({
      lean: vi.fn().mockResolvedValue({
        installationId: 202,
        accountLogin: "unregistered-org",
        ownerGithubId: "gh-missing",
        suspendedAt: null,
        settings: {
          autoDraftPr: true,
          protectedPaths: [".env*"],
          allowedCategories: [],
        },
      }),
    } as never);
    vi.spyOn(User, "findOne").mockReturnValue({
      lean: vi.fn().mockResolvedValue(null),
    } as never);

    const policy = await checkTenantPolicyAndQuota(202);

    expect(policy.allowed).toBe(false);
    expect(policy.reason).toBe("UNREGISTERED_INSTALLATION_OWNER");
    expect(policy.ownerLogin).toBe("unregistered-org");
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining('"event":"ci_diagnosis.quota.unregistered_owner"'),
    );
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining('"installationId":202'),
    );
  });

  it("fails closed when installation record or ownerGithubId is missing", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(Installation, "findOne").mockReturnValue({
      lean: vi.fn().mockResolvedValue(null),
    } as never);

    const policy = await checkTenantPolicyAndQuota(303);

    expect(policy.allowed).toBe(false);
    expect(policy.reason).toBe("UNREGISTERED_INSTALLATION_OWNER");
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining('"installationId":303'),
    );
  });

  it("normalizes legacy non-BYOK user plans to 'free' with 20/month limit", async () => {
    const redis = createInMemoryQuotaRedis();
    vi.spyOn(Installation, "findOne").mockReturnValue({
      lean: vi.fn().mockResolvedValue({
        installationId: 404,
        accountLogin: "legacy-org",
        ownerGithubId: "gh-legacy",
        suspendedAt: null,
        settings: {
          autoDraftPr: true,
          protectedPaths: [".env*"],
          allowedCategories: [],
        },
      }),
    } as never);
    vi.spyOn(User, "findOne").mockReturnValue({
      lean: vi.fn().mockResolvedValue({
        githubId: "gh-legacy",
        plan: "pro",
        hasCustomKey: false,
        monthlyHealsUsed: 20,
        quotaResetAt: new Date(Date.now() + 86_400_000),
      }),
    } as never);

    const policy = await checkTenantPolicyAndQuota(404, { redisClient: redis });

    expect(policy.allowed).toBe(false);
    expect(policy.userPlan).toBe("free");
    expect(policy.monthlyLimit).toBe(20);
  });
});
