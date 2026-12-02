import { InstallationSettingsUpdateSchema } from "@ci-healer/shared";
import express, { type RequestHandler, type Response, Router } from "express";
import type { AuthenticatedRequest } from "../middleware/requireAuth.js";
import { parseWithSchema } from "../middleware/validateRequest.js";
import type { WebhookAppDependencies } from "../types.js";

export function createSettingsRouter(
  deps: Pick<WebhookAppDependencies, "installationStore">,
  requireAuth: RequestHandler,
): Router {
  const router = Router();

  router.patch(
    "/:installationId/settings",
    express.json(),
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!deps.installationStore) {
        res.status(503).json({ error: "Installation store is not configured" });
        return;
      }

      const rawId = Array.isArray(req.params.installationId)
        ? req.params.installationId[0]
        : req.params.installationId;
      const installationId = Number.parseInt(rawId ?? "", 10);
      if (!Number.isFinite(installationId) || installationId <= 0) {
        res.status(400).json({ error: "Invalid installationId parameter" });
        return;
      }

      if (!req.auth?.installationIds.includes(installationId)) {
        res
          .status(403)
          .json({ error: "Forbidden: installation not owned by user" });
        return;
      }

      const parsed = parseWithSchema(
        InstallationSettingsUpdateSchema,
        req.body,
        res,
        "Invalid settings payload",
      );
      if (!parsed) return;

      const updated = await deps.installationStore.updateSettings(
        installationId,
        parsed,
      );
      if (!updated) {
        res.status(404).json({ error: "Installation not found" });
        return;
      }

      res.status(200).json({ installation: updated });
    },
  );

  return router;
}
