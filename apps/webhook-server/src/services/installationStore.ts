import {
  DEFAULT_PROTECTED_PATHS,
  Installation,
  type IInstallation,
} from "@ci-healer/db";
import type {
  InstallationDto,
  InstallationSettingsUpdate,
  WebhookInstallation,
  WebhookInstallationRepos,
} from "@ci-healer/shared";

export interface InstallationStore {
  handleInstallationEvent(payload: WebhookInstallation): Promise<void>;
  handleInstallationReposEvent(payload: WebhookInstallationRepos): Promise<void>;
  listByInstallationIds(installationIds: number[]): Promise<InstallationDto[]>;
  updateSettings(
    installationId: number,
    settings: InstallationSettingsUpdate,
  ): Promise<InstallationDto | null>;
}

/** Maps a Mongoose `Installation` document to the public API DTO with safe defaults. */
export function toInstallationDto(doc: IInstallation): InstallationDto {
  return {
    installationId: doc.installationId,
    accountLogin: doc.accountLogin,
    accountType: doc.accountType,
    ownerGithubId: doc.ownerGithubId ?? null,
    repositorySelection: doc.repositorySelection,
    repositories: doc.repositories.map((repo) => ({
      id: repo.id,
      fullName: repo.fullName,
      private: repo.private,
    })),
    suspendedAt: doc.suspendedAt ? doc.suspendedAt.toISOString() : null,
    settings: {
      autoDraftPr: doc.settings?.autoDraftPr ?? true,
      protectedPaths:
        doc.settings?.protectedPaths ?? [...DEFAULT_PROTECTED_PATHS],
      allowedCategories: doc.settings?.allowedCategories ?? [],
    },
  };
}

export function createMongoInstallationStore(): InstallationStore {
  return {
    async handleInstallationEvent(payload: WebhookInstallation): Promise<void> {
      const { action, installation, repositories } = payload;
      const installationId = installation.id;

      if (action === "created") {
        const mappedRepos = (repositories ?? []).map((repo) => ({
          id: repo.id,
          fullName: repo.full_name,
          private: repo.private,
        }));

        await Installation.findOneAndUpdate(
          { installationId },
          {
            $set: {
              accountLogin: installation.account.login,
              accountType: installation.account.type,
              ownerGithubId:
                installation.account.id !== undefined
                  ? String(installation.account.id)
                  : undefined,
              repositorySelection: installation.repository_selection,
              repositories: mappedRepos,
              suspendedAt: null,
            },
            $setOnInsert: {
              settings: {
                autoDraftPr: true,
                protectedPaths: [...DEFAULT_PROTECTED_PATHS],
                allowedCategories: [],
              },
            },
          },
          { upsert: true, new: true },
        );
        return;
      }

      if (action === "deleted") {
        await Installation.deleteOne({ installationId });
        return;
      }

      if (action === "suspend") {
        await Installation.updateOne(
          { installationId },
          { $set: { suspendedAt: new Date() } },
        );
        return;
      }

      if (action === "unsuspend") {
        await Installation.updateOne(
          { installationId },
          { $set: { suspendedAt: null } },
        );
      }
    },

    async handleInstallationReposEvent(
      payload: WebhookInstallationRepos,
    ): Promise<void> {
      const installationId = payload.installation.id;

      if (payload.action === "added" && payload.repositories_added.length > 0) {
        const addedRepos = payload.repositories_added.map((repo) => ({
          id: repo.id,
          fullName: repo.full_name,
          private: repo.private,
        }));
        const addedIds = addedRepos.map((repo) => repo.id);

        // Remove matching IDs first so re-added repos do not duplicate entries.
        await Installation.updateOne(
          { installationId },
          { $pull: { repositories: { id: { $in: addedIds } } } },
        );

        await Installation.updateOne(
          { installationId },
          {
            $push: { repositories: { $each: addedRepos } },
            ...(payload.installation.repository_selection
              ? {
                  $set: {
                    repositorySelection:
                      payload.installation.repository_selection,
                  },
                }
              : {}),
          },
        );
        return;
      }

      if (
        payload.action === "removed" &&
        payload.repositories_removed.length > 0
      ) {
        const removedIds = payload.repositories_removed.map((repo) => repo.id);
        await Installation.updateOne(
          { installationId },
          {
            $pull: { repositories: { id: { $in: removedIds } } },
            ...(payload.installation.repository_selection
              ? {
                  $set: {
                    repositorySelection:
                      payload.installation.repository_selection,
                  },
                }
              : {}),
          },
        );
      }
    },

    async listByInstallationIds(
      installationIds: number[],
    ): Promise<InstallationDto[]> {
      if (installationIds.length === 0) {
        return [];
      }

      const docs = await Installation.find({
        installationId: { $in: installationIds },
      })
        .sort({ accountLogin: 1 })
        .lean();

      return docs.map(toInstallationDto);
    },

    async updateSettings(
      installationId: number,
      settings: InstallationSettingsUpdate,
    ): Promise<InstallationDto | null> {
      const updates: Record<string, unknown> = {};
      if (settings.autoDraftPr !== undefined) {
        updates["settings.autoDraftPr"] = settings.autoDraftPr;
      }
      if (settings.protectedPaths !== undefined) {
        updates["settings.protectedPaths"] = settings.protectedPaths;
      }
      if (settings.allowedCategories !== undefined) {
        updates["settings.allowedCategories"] = settings.allowedCategories;
      }

      const updated = await Installation.findOneAndUpdate(
        { installationId },
        { $set: updates },
        { new: true },
      ).lean();

      return updated ? toInstallationDto(updated) : null;
    },
  };
}
