import { FailureCategoryEnum } from "@ci-healer/shared";
import { type RequestHandler, type Response, Router } from "express";
import type { AuthenticatedRequest } from "../middleware/requireAuth.js";
import type { WebhookAppDependencies } from "../types.js";

export function createRunsRouter(
  deps: Pick<WebhookAppDependencies, "runsStore">,
  requireAuth: RequestHandler,
): Router {
  const router = Router();

  router.get(
    "/stats",
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!deps.runsStore) {
        res.status(503).json({ error: "Runs store is not configured" });
        return;
      }

      const stats = await deps.runsStore.getStats(req.auth?.installationIds);
      res.status(200).json(stats);
    },
  );

  router.get(
    "/runs",
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!deps.runsStore) {
        res.status(503).json({ error: "Runs store is not configured" });
        return;
      }

      const rawCategory =
        typeof req.query.failureCategory === "string"
          ? req.query.failureCategory
          : undefined;
      const rawStatus =
        typeof req.query.status === "string" ? req.query.status : undefined;
      const rawRepo =
        typeof req.query.repoFullName === "string"
          ? req.query.repoFullName
          : undefined;
      const rawSearch =
        typeof req.query.search === "string" ? req.query.search.trim() : "";
      const rawPage =
        typeof req.query.page === "string"
          ? Number.parseInt(req.query.page, 10)
          : undefined;
      const rawLimit =
        typeof req.query.limit === "string"
          ? Number.parseInt(req.query.limit, 10)
          : undefined;

      let failureCategory;
      if (rawCategory && rawCategory !== "all") {
        const parsedCategory = FailureCategoryEnum.safeParse(rawCategory);
        if (!parsedCategory.success) {
          res.status(400).json({ error: "Invalid failureCategory filter" });
          return;
        }
        failureCategory = parsedCategory.data;
      }

      const result = await deps.runsStore.listRuns({
        installationIds: req.auth?.installationIds,
        repoFullName: rawRepo && rawRepo !== "all" ? rawRepo : undefined,
        failureCategory,
        status: rawStatus && rawStatus !== "all" ? rawStatus : undefined,
        search: rawSearch || undefined,
        page: rawPage && Number.isFinite(rawPage) ? rawPage : undefined,
        limit: rawLimit && Number.isFinite(rawLimit) ? rawLimit : undefined,
      });

      res.status(200).json(result);
    },
  );

  router.get(
    "/runs/:id",
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!deps.runsStore) {
        res.status(503).json({ error: "Runs store is not configured" });
        return;
      }

      const idParam = req.params.id;
      const id = Array.isArray(idParam) ? idParam[0] : idParam;
      if (!id) {
        res.status(400).json({ error: "Missing run id" });
        return;
      }

      const result = await deps.runsStore.getRunById(
        id,
        req.auth?.installationIds,
      );
      if (result.kind === "invalid_id") {
        res.status(400).json({ error: "Invalid run id" });
        return;
      }
      if (result.kind === "not_found") {
        res.status(404).json({ error: "Workflow run not found" });
        return;
      }
      if (result.kind === "forbidden") {
        res.status(403).json({ error: "Forbidden" });
        return;
      }

      res.status(200).json(result.data);
    },
  );

  return router;
}
