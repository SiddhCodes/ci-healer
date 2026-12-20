import {
  DEFAULT_PROTECTED_PATHS,
  Installation,
  PLAN_MONTHLY_QUOTAS,
  User,
  decryptSecret,
  type IInstallationSettings,
  type UserPlan,
} from "@ci-healer/db";
import { logEvent } from "./logger.js";

export interface TenantQuotaResolution {
  allowed: boolean;
  reason?: string;
  geminiApiKey?: string;
  ownerLogin?: string;
  userGithubId?: string;
  userPlan?: UserPlan;
  monthlyLimit?: number | null;
  installationSettings: IInstallationSettings;
}

export interface QuotaRedisClient {
  get(key: string): Promise<string | null>;
  set(
    key: string,
    value: string,
    expiryMode: "EX",
    time: number,
    setMode: "NX",
  ): Promise<"OK" | null>;
  incr(key: string): Promise<number>;
  decr(key: string): Promise<number>;
  del(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
}

export interface ConsumeQuotaResult {
  charged: boolean;
  chargedMonthKey?: string;
  alreadyCharged?: boolean;
  exceeded?: boolean;
  reason?: string;
}

const DEFAULT_SETTINGS: IInstallationSettings = {
  autoDraftPr: true,
  protectedPaths: [...DEFAULT_PROTECTED_PATHS],
  allowedCategories: [],
};

const QUOTA_CHARGE_LOCK_TTL_SECONDS = 60 * 60 * 24 * 7;
const MONTHLY_QUOTA_KEY_TTL_SECONDS = 60 * 60 * 24 * 35;

function nextQuotaResetDate(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

function formatMonthKey(now: Date): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

function getMonthlyRedisKeyForMonth(githubId: string, monthKey: string): string {
  return `quota:user:${githubId}:${monthKey}`;
}

function getMonthlyRedisKey(githubId: string, now: Date): string {
  return getMonthlyRedisKeyForMonth(githubId, formatMonthKey(now));
}

function getChargeLockKey(chargeKey: string): string {
  return `quota:charged:${chargeKey}`;
}

async function rollbackRedisMonthlyCount(
  redisClient: QuotaRedisClient,
  redisKey: string,
): Promise<void> {
  try {
    const after = await redisClient.decr(redisKey);
    if (after < 0) {
      await redisClient.del(redisKey);
    }
  } catch {
    // Best-effort compensation when Redis is unreachable.
  }
}

/**
 * Read-only pre-flight check of installation suspension, BYOK decryption,
 * and quota availability. Does NOT increment usage counters.
 */
export async function checkTenantPolicyAndQuota(
  installationId: number,
  options: {
    redisClient?: QuotaRedisClient;
    encryptionSecret?: string;
  } = {},
): Promise<TenantQuotaResolution> {
  const installation = await Installation.findOne({ installationId }).lean();

  if (installation?.suspendedAt) {
    return {
      allowed: false,
      reason: "GitHub App installation is suspended",
      installationSettings: installation.settings ?? DEFAULT_SETTINGS,
    };
  }

  const installationSettings: IInstallationSettings = installation?.settings ?? {
    ...DEFAULT_SETTINGS,
  };

  if (!installation?.ownerGithubId) {
    logEvent("warn", "ci_diagnosis.quota.unregistered_owner", {
      installationId,
      ownerLogin: installation?.accountLogin ?? null,
      reason: "UNREGISTERED_INSTALLATION_OWNER",
    });
    return {
      allowed: false,
      reason: "UNREGISTERED_INSTALLATION_OWNER",
      ownerLogin: installation?.accountLogin,
      installationSettings,
    };
  }

  const user = await User.findOne({
    githubId: installation.ownerGithubId,
  }).lean();

  if (!user) {
    logEvent("warn", "ci_diagnosis.quota.unregistered_owner", {
      installationId,
      ownerLogin: installation.accountLogin,
      ownerGithubId: installation.ownerGithubId,
      reason: "UNREGISTERED_INSTALLATION_OWNER",
    });
    return {
      allowed: false,
      reason: "UNREGISTERED_INSTALLATION_OWNER",
      ownerLogin: installation.accountLogin,
      installationSettings,
    };
  }

  const now = new Date();
  let effectiveUsed = user.monthlyHealsUsed;
  if (user.quotaResetAt <= now) {
    await User.updateOne(
      { githubId: user.githubId, quotaResetAt: { $lte: now } },
      {
        $set: {
          monthlyHealsUsed: 0,
          quotaResetAt: nextQuotaResetDate(now),
        },
      },
    );
    effectiveUsed = 0;
  }

  const effectivePlan: UserPlan =
    user.hasCustomKey || user.plan === "byok" ? "byok" : "free";
  const limit = PLAN_MONTHLY_QUOTAS[effectivePlan];
  let decryptedApiKey: string | undefined;

  if (user.hasCustomKey && user.encryptedGeminiKey) {
    decryptedApiKey = decryptSecret(
      user.encryptedGeminiKey,
      options.encryptionSecret,
    );
  }

  if (Number.isFinite(limit)) {
    let redisUsed = 0;
    if (options.redisClient) {
      try {
        const raw = await options.redisClient.get(
          getMonthlyRedisKey(user.githubId, now),
        );
        redisUsed = raw ? Number.parseInt(raw, 10) || 0 : 0;
      } catch {
        redisUsed = 0;
      }
    }

    if (Math.max(effectiveUsed, redisUsed) >= limit) {
      return {
        allowed: false,
        reason: `Monthly diagnosis quota (${limit}) exceeded for plan '${effectivePlan}'`,
        ownerLogin: installation.accountLogin,
        userGithubId: user.githubId,
        userPlan: effectivePlan,
        monthlyLimit: limit,
        installationSettings,
      };
    }
  }

  return {
    allowed: true,
    geminiApiKey: decryptedApiKey,
    ownerLogin: installation.accountLogin,
    userGithubId: user.githubId,
    userPlan: effectivePlan,
    monthlyLimit: Number.isFinite(limit) ? limit : null,
    installationSettings,
  };
}

/**
 * Idempotently consumes 1 diagnosis unit after execution passes pre-flight checks.
 * Prevents double-charging on BullMQ retries via Redis SET NX lock and compensates
 * Redis if Mongo persistence fails or quota is exhausted concurrently.
 */
export async function consumeTenantQuota(
  policy: TenantQuotaResolution,
  options: {
    chargeKey: string;
    redisClient?: QuotaRedisClient;
  },
): Promise<ConsumeQuotaResult> {
  if (!policy.userGithubId) {
    return { charged: false };
  }

  const lockKey = getChargeLockKey(options.chargeKey);
  if (options.redisClient) {
    const acquired = await options.redisClient.set(
      lockKey,
      "1",
      "EX",
      QUOTA_CHARGE_LOCK_TTL_SECONDS,
      "NX",
    );
    if (acquired !== "OK") {
      return { charged: false, alreadyCharged: true };
    }
  }

  const now = new Date();
  const monthKey = formatMonthKey(now);
  const monthlyRedisKey = getMonthlyRedisKeyForMonth(policy.userGithubId, monthKey);
  const limit = policy.monthlyLimit ?? null;
  let redisIncremented = false;

  try {
    if (limit !== null) {
      if (options.redisClient) {
        const count = await options.redisClient.incr(monthlyRedisKey);
        redisIncremented = true;
        if (count === 1) {
          await options.redisClient.expire(
            monthlyRedisKey,
            MONTHLY_QUOTA_KEY_TTL_SECONDS,
          );
        }
        if (count > limit) {
          await rollbackRedisMonthlyCount(options.redisClient, monthlyRedisKey);
          await options.redisClient.del(lockKey).catch(() => {});
          return {
            charged: false,
            exceeded: true,
            reason: `Monthly diagnosis quota (${limit}) exceeded for plan '${policy.userPlan ?? "free"}'`,
          };
        }
      }

      const updated = await User.findOneAndUpdate(
        {
          githubId: policy.userGithubId,
          monthlyHealsUsed: { $lt: limit },
        },
        {
          $inc: { monthlyHealsUsed: 1 },
        },
        { new: true },
      ).lean();

      if (!updated) {
        if (options.redisClient && redisIncremented) {
          await rollbackRedisMonthlyCount(options.redisClient, monthlyRedisKey);
        }
        if (options.redisClient) {
          await options.redisClient.del(lockKey).catch(() => {});
        }
        return {
          charged: false,
          exceeded: true,
          reason: `Monthly diagnosis quota (${limit}) exceeded for plan '${policy.userPlan ?? "free"}'`,
        };
      }

      return { charged: true, chargedMonthKey: monthKey };
    }

    await User.updateOne(
      { githubId: policy.userGithubId },
      { $inc: { monthlyHealsUsed: 1 } },
    );
    return { charged: true, chargedMonthKey: monthKey };
  } catch (error) {
    if (options.redisClient) {
      if (redisIncremented) {
        await rollbackRedisMonthlyCount(options.redisClient, monthlyRedisKey);
      }
      await options.redisClient.del(lockKey).catch(() => {});
    }
    throw error;
  }
}

/**
 * Compensating rollback invoked when an unexpected failure occurs after quota
 * consumption so Redis counters, Mongo usage, and retry idempotency stay in sync.
 * Uses `chargedMonthKey` so a UTC month rollover never decrements the next month's quota.
 */
export async function rollbackTenantQuota(
  policy: TenantQuotaResolution,
  options: {
    chargeKey: string;
    chargedMonthKey?: string;
    redisClient?: QuotaRedisClient;
  },
): Promise<void> {
  if (!policy.userGithubId) {
    return;
  }

  const currentMonthKey = formatMonthKey(new Date());
  const targetMonthKey = options.chargedMonthKey ?? currentMonthKey;
  const monthlyRedisKey = getMonthlyRedisKeyForMonth(
    policy.userGithubId,
    targetMonthKey,
  );
  const lockKey = getChargeLockKey(options.chargeKey);

  // Only roll back Mongo's current-month counter if we are still in the same UTC month.
  if (targetMonthKey === currentMonthKey) {
    await User.updateOne(
      {
        githubId: policy.userGithubId,
        monthlyHealsUsed: { $gt: 0 },
      },
      { $inc: { monthlyHealsUsed: -1 } },
    ).catch(() => {});
  }

  if (options.redisClient) {
    if (policy.monthlyLimit !== null && policy.monthlyLimit !== undefined) {
      await rollbackRedisMonthlyCount(options.redisClient, monthlyRedisKey);
    }
    await options.redisClient.del(lockKey).catch(() => {});
  }
}
