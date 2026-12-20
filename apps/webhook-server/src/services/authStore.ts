import {
  DEFAULT_PROTECTED_PATHS,
  Installation,
  PLAN_MONTHLY_QUOTAS,
  User,
  decryptSecret,
  type IUser,
} from "@ci-healer/db";
import type {
  AuthMeResponseDto,
  UserProfileDto,
} from "@ci-healer/shared";
import type { Types } from "mongoose";
import {
  fetchInstallationsFromGitHubAppForUser,
  type GitHubOAuthUser,
  type GitHubUserInstallation,
} from "./githubOAuth.js";
import { toInstallationDto } from "./installationStore.js";

export interface AuthStore {
  upsertUserAndLinkInstallations(params: {
    githubUser: GitHubOAuthUser;
    githubInstallations: GitHubUserInstallation[];
    encryptedGithubToken?: string;
  }): Promise<{
    userId: string;
    githubId: string;
    username: string;
    installationIds: number[];
  }>;
  syncUserInstallations?(
    userId: string,
    fetchInstallations: (
      accessToken: string,
    ) => Promise<GitHubUserInstallation[]>,
  ): Promise<number[]>;
  getMe(
    userId: string,
    installationIds: number[],
  ): Promise<AuthMeResponseDto | null>;
  saveByokKey(
    userId: string,
    encryptedGeminiKey: string,
  ): Promise<{ hasCustomKey: true; plan: "byok" }>;
  removeByokKey(
    userId: string,
  ): Promise<{ hasCustomKey: false; plan: "free" | "pro" }>;
}

function toUserProfileDto(
  doc: IUser & { _id: { toString(): string } },
): UserProfileDto {
  const limit = PLAN_MONTHLY_QUOTAS[doc.plan];
  return {
    id: doc._id.toString(),
    githubId: doc.githubId,
    username: doc.username,
    email: doc.email ?? null,
    avatarUrl: doc.avatarUrl ?? null,
    plan: doc.plan,
    hasCustomKey: doc.hasCustomKey,
    monthlyHealsUsed: doc.monthlyHealsUsed,
    monthlyQuotaLimit: Number.isFinite(limit) ? limit : null,
    quotaResetAt: doc.quotaResetAt.toISOString(),
  };
}

async function upsertLinkedInstallationsForUser(
  ownerUserId: Types.ObjectId,
  ownerGithubId: string,
  githubInstallations: GitHubUserInstallation[],
): Promise<void> {
  for (const inst of githubInstallations) {
    const mappedRepos = Array.isArray(inst.repositories)
      ? inst.repositories.map((repo) => ({
          id: repo.id,
          fullName: repo.full_name,
          private: repo.private,
        }))
      : undefined;

    await Installation.findOneAndUpdate(
      { installationId: inst.id },
      {
        $set: {
          accountLogin: inst.account.login,
          accountType: inst.account.type,
          ownerGithubId,
          ownerUserId,
          repositorySelection: inst.repository_selection,
          suspendedAt: inst.suspended_at ? new Date(inst.suspended_at) : null,
          ...(mappedRepos !== undefined ? { repositories: mappedRepos } : {}),
        },
        $setOnInsert: {
          ...(mappedRepos === undefined ? { repositories: [] } : {}),
          settings: {
            autoDraftPr: true,
            protectedPaths: [...DEFAULT_PROTECTED_PATHS],
            allowedCategories: [],
          },
        },
      },
      { upsert: true, new: true },
    );
  }
}

export function createMongoAuthStore(): AuthStore {
  return {
    async upsertUserAndLinkInstallations({
      githubUser,
      githubInstallations,
      encryptedGithubToken,
    }) {
      const githubId = String(githubUser.id);

      const userDoc = await User.findOneAndUpdate(
        { githubId },
        {
          $set: {
            username: githubUser.login,
            ...(githubUser.email ? { email: githubUser.email } : {}),
            avatarUrl: githubUser.avatar_url,
            ...(encryptedGithubToken ? { encryptedGithubToken } : {}),
          },
          $setOnInsert: {
            plan: "free",
            hasCustomKey: false,
            monthlyHealsUsed: 0,
          },
        },
        { upsert: true, new: true },
      ).lean();

      await upsertLinkedInstallationsForUser(
        userDoc._id,
        githubId,
        githubInstallations,
      );

      const linkedInstallations = await Installation.find({
        $or: [{ ownerGithubId: githubId }, { ownerUserId: userDoc._id }],
        suspendedAt: null,
      })
        .select("installationId")
        .lean();

      return {
        userId: userDoc._id.toString(),
        githubId,
        username: userDoc.username,
        installationIds: linkedInstallations.map((i) => i.installationId),
      };
    },

    async syncUserInstallations(userId, fetchInstallations) {
      const userDoc = await User.findById(userId).lean();
      if (!userDoc) {
        return [];
      }

      let discovered: GitHubUserInstallation[] = [];
      if (userDoc.encryptedGithubToken) {
        try {
          const accessToken = decryptSecret(userDoc.encryptedGithubToken);
          discovered = await fetchInstallations(accessToken);
        } catch {
          discovered = [];
        }
      }

      if (discovered.length === 0) {
        discovered = await fetchInstallationsFromGitHubAppForUser(
          userDoc.username,
        );
      }

      if (discovered.length > 0) {
        await upsertLinkedInstallationsForUser(
          userDoc._id,
          userDoc.githubId,
          discovered,
        );
      }

      const linked = await Installation.find({
        $or: [{ ownerGithubId: userDoc.githubId }, { ownerUserId: userDoc._id }],
        suspendedAt: null,
      })
        .select("installationId")
        .lean();

      return linked.map((i) => i.installationId);
    },

    async getMe(
      userId: string,
      installationIds: number[],
    ): Promise<AuthMeResponseDto | null> {
      const userDoc = await User.findById(userId).lean();
      if (!userDoc) {
        return null;
      }

      const installationDocs = await Installation.find({
        $or: [
          { ownerGithubId: userDoc.githubId },
          { ownerUserId: userDoc._id },
          ...(installationIds.length > 0
            ? [{ installationId: { $in: installationIds } }]
            : []),
        ],
      })
        .sort({ accountLogin: 1 })
        .lean();

      const installations = installationDocs.map(toInstallationDto);

      return {
        user: toUserProfileDto(userDoc),
        installations,
      };
    },

    async saveByokKey(
      userId: string,
      encryptedGeminiKey: string,
    ): Promise<{ hasCustomKey: true; plan: "byok" }> {
      const current = await User.findById(userId)
        .select("plan previousPlan")
        .lean();

      // Preserve the user's underlying tier ("free" | "pro") so deleting BYOK restores it.
      const previousPlan =
        current?.plan === "pro" || current?.plan === "free"
          ? current.plan
          : current?.previousPlan;

      await User.findByIdAndUpdate(userId, {
        $set: {
          encryptedGeminiKey,
          hasCustomKey: true,
          plan: "byok",
          ...(previousPlan ? { previousPlan } : {}),
        },
      });
      return { hasCustomKey: true, plan: "byok" };
    },

    async removeByokKey(
      userId: string,
    ): Promise<{ hasCustomKey: false; plan: "free" | "pro" }> {
      const current = await User.findById(userId)
        .select("plan previousPlan")
        .lean();
      const nextPlan: "free" | "pro" =
        current?.previousPlan === "pro" || current?.plan === "pro"
          ? "pro"
          : "free";

      await User.findByIdAndUpdate(userId, {
        $unset: { encryptedGeminiKey: 1, previousPlan: 1 },
        $set: {
          hasCustomKey: false,
          plan: nextPlan,
        },
      });

      return { hasCustomKey: false, plan: nextPlan };
    },
  };
}
