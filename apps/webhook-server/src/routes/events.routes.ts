import { type RequestHandler, type Response, Router } from "express";
import type { AuthenticatedRequest } from "../middleware/requireAuth.js";
import type { WebhookAppDependencies } from "../types.js";

const SSE_KEEPALIVE_INTERVAL_MS = 25_000;

export function createEventsRouter(
  deps: Pick<WebhookAppDependencies, "eventsBroker">,
  requireAuth: RequestHandler,
): Router {
  const router = Router();

  router.get(
    "/stream",
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!deps.eventsBroker) {
        res.status(503).json({ error: "Event stream broker is not configured" });
        return;
      }

      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders?.();

      res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);

      const installationIds = req.auth?.installationIds ?? [];
      const unsubscribe = await deps.eventsBroker.subscribe(
        installationIds,
        (rawJson) => {
          if (!res.writableEnded) {
            res.write(`event: diagnosis.status\ndata: ${rawJson}\n\n`);
          }
        },
      );

      const keepAliveTimer = setInterval(() => {
        if (!res.writableEnded) {
          res.write(": keepalive\n\n");
        }
      }, SSE_KEEPALIVE_INTERVAL_MS);

      let cleanedUp = false;
      const cleanup = () => {
        if (cleanedUp) return;
        cleanedUp = true;
        clearInterval(keepAliveTimer);
        void unsubscribe().catch(() => {});
      };

      req.on("close", cleanup);
      res.on("close", cleanup);
    },
  );

  return router;
}
