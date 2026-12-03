import cors from "cors";
import express, { type Express, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import { RedisStore, type RedisReply } from "rate-limit-redis";
import { errorHandler } from "./middleware/errorHandler.js";
import { createRequireAuthMiddleware } from "./middleware/requireAuth.js";
import { createAuthRouter } from "./routes/auth.routes.js";
import { createEventsRouter } from "./routes/events.routes.js";
import { createInstallationsRouter } from "./routes/installations.routes.js";
import { createRunsRouter } from "./routes/runs.routes.js";
import { createSettingsRouter } from "./routes/settings.routes.js";
import { createWebhooksRouter } from "./routes/webhooks.routes.js";
import type { WebhookAppDependencies } from "./types.js";

export type { DiagnosisQueue, WebhookAppDependencies } from "./types.js";

export function createApp(deps: WebhookAppDependencies): Express {
  const app = express();
  const requireAuth = createRequireAuthMiddleware(deps.authResolver);
  const frontendUrl =
    deps.frontendUrl ?? process.env.FRONTEND_URL ?? "http://localhost:3001";
  const isProd = process.env.NODE_ENV === "production";

  app.set("trust proxy", 1);
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
    }),
  );
  app.use(
    cors({
      origin: frontendUrl,
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization"],
    }),
  );

  const makeRateLimitStore = (prefix: string) =>
    deps.redisClient
      ? new RedisStore({
          prefix,
          sendCommand: (...args: string[]) =>
            deps.redisClient!.call(args[0]!, ...args.slice(1)) as Promise<RedisReply>,
        })
      : undefined;

  const authRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: deps.rateLimitConfig?.authMax ?? 60,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    passOnStoreError: true,
    store: makeRateLimitStore("rl:auth:"),
    message: { error: "Too many authentication requests, try again later" },
  });

  const webhookRateLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: deps.rateLimitConfig?.webhookMax ?? 300,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    passOnStoreError: true,
    store: makeRateLimitStore("rl:webhook:"),
    message: { error: "Webhook rate limit exceeded" },
  });

  app.get("/health", async (_req: Request, res: Response) => {
    const [redis, mongodb] = await Promise.all([
      deps.checkRedisHealth(),
      deps.checkMongoHealth(),
    ]);

    const healthy = redis.ok && mongodb.ok;
    res.status(healthy ? 200 : 503).json({
      status: healthy ? "ok" : "degraded",
      checks: { redis, mongodb },
    });
  });

  app.use("/api/auth", authRateLimiter);
  app.use(
    "/api/auth",
    createAuthRouter(deps, requireAuth, { frontendUrl, isProd }),
  );
  app.use(
    "/api/installations",
    createInstallationsRouter(deps, requireAuth),
  );
  app.use("/api/installations", createSettingsRouter(deps, requireAuth));
  app.use("/api/events", createEventsRouter(deps, requireAuth));
  app.use("/api", createRunsRouter(deps, requireAuth));
  app.use(
    "/api/webhooks",
    createWebhooksRouter(deps, webhookRateLimiter),
  );

  app.use(errorHandler);

  return app;
}
