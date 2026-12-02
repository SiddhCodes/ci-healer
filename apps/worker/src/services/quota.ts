import {
  DEFAULT_PROTECTED_PATHS,
  Installation,
  PLAN_MONTHLY_QUOTAS,
  User,
  decryptSecret,
  type IInstallationSettings,
} from "@ci-healer/db";

export interface TenantQuotaResolution {
  allowed: boolean;
  reason?: string;
  geminiApiKey?: string;
  ownerLogin?: string;
  installationSettings: IInstallationSettings;
}

export interface QuotaRedisClient {
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
}

const DEFAULT_SETTINGS: IInstallationSettings = {
  autoDraftPr: true,
  protectedPaths: [...DEFAULT_PROTECTED_PATHS],
  allowedCategories: [],
};

function nextQuotaResetDate(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

export async function resolveTenantPolicyAndQuota(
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
    return {
      allowed: true,
      ownerLogin: installation?.accountLogin,
      installationSettings,
    };
  }

  const user = await User.findOne({
    githubId: installation.ownerGithubId,
  }).lean();

  if (!user) {
    return {
      allowed: true,
      ownerLogin: installation.accountLogin,
      installationSettings,
    };
  }

  const now = new Date();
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
  }

  const limit = PLAN_MONTHLY_QUOTAS[user.plan];
  let decryptedApiKey: string | undefined;

  if (user.hasCustomKey && user.encryptedGeminiKey) {
    decryptedApiKey = decryptSecret(
      user.encryptedGeminiKey,
      options.encryptionSecret,
    );
  }

  if (Number.isFinite(limit)) {
    if (options.redisClient) {
      const monthKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
      const redisKey = `quota:user:${user.githubId}:${monthKey}`;
      const count = await options.redisClient.incr(redisKey);
      if (count === 1) {
        await options.redisClient.expire(redisKey, 60 * 60 * 24 * 35);
      }
      if (count > limit) {
        return {
          allowed: false,
          reason: `Monthly diagnosis quota (${limit}) exceeded for plan '${user.plan}'`,
          ownerLogin: installation.accountLogin,
          installationSettings,
        };
      }
    }

    const updated = await User.findOneAndUpdate(
      {
        githubId: user.githubId,
        monthlyHealsUsed: { $lt: limit },
      },
      {
        $inc: { monthlyHealsUsed: 1 },
      },
      { new: true },
    ).lean();

    if (!updated) {
      return {
        allowed: false,
        reason: `Monthly diagnosis quota (${limit}) exceeded for plan '${user.plan}'`,
        ownerLogin: installation.accountLogin,
        installationSettings,
      };
    }
  } else {
    await User.updateOne(
      { githubId: user.githubId },
      { $inc: { monthlyHealsUsed: 1 } },
    );
  }

  return {
    allowed: true,
    geminiApiKey: decryptedApiKey,
    ownerLogin: installation.accountLogin,
    installationSettings,
  };
}
