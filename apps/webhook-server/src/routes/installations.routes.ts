import { type RequestHandler, type Response, Router } from "express";
import type { AuthenticatedRequest } from "../middleware/requireAuth.js";
import type { WebhookAppDependencies } from "../types.js";

export function createInstallationsRouter(
  deps: Pick<
    WebhookAppDependencies,
    | "installationStore"
    | "authStore"
    | "githubOAuth"
    | "onInstallationUpdated"
  >,
  requireAuth: RequestHandler,
): Router {
  const router = Router();

  router.get(
    "/",
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!deps.installationStore) {
        res.status(503).json({ error: "Installation store is not configured" });
        return;
      }

      let installationIds = req.auth?.installationIds ?? [];
      let installations =
        await deps.installationStore.listByInstallationIds(installationIds);

      const needsSync =
        installations.length === 0 ||
        installations.some((inst) => inst.repositories.length === 0);

      if (needsSync && deps.authStore?.syncUserInstallations) {
        const syncedIds = await deps.authStore.syncUserInstallations(
          req.auth!.userId,
          deps.githubOAuth?.fetchInstallationsWithRepos ?? (async () => []),
        );
        if (syncedIds.length > 0) {
          await deps.onInstallationUpdated?.(syncedIds[0]!, req.auth!.githubId);
        }
        installationIds = Array.from(
          new Set([...installationIds, ...syncedIds]),
        );
        if (installationIds.length > 0) {
          installations =
            await deps.installationStore.listByInstallationIds(installationIds);
        }
      }

      res.status(200).json({ installations });
    },
  );

  return router;
}
