import { validateGeminiApiKey } from "@ci-healer/core";
import { encryptSecret } from "@ci-healer/db";
import express, { type Request, type RequestHandler, type Response, Router } from "express";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import {
  OAUTH_STATE_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  parseCookies,
  signAuthToken,
  type AuthenticatedRequest,
} from "../middleware/requireAuth.js";
import { parseWithSchema } from "../middleware/validateRequest.js";
import type { WebhookAppDependencies } from "../types.js";

const OAUTH_STATE_BYTES = 24;
const OAUTH_STATE_COOKIE_MAX_AGE_MS = 10 * 60 * 1000;
const SESSION_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const ByokPayloadSchema = z.object({
  apiKey: z.string().trim().min(10, "Invalid Gemini API key"),
});

export function createAuthRouter(
  deps: Pick<
    WebhookAppDependencies,
    "authStore" | "githubOAuth" | "validateGeminiKey" | "onInstallationUpdated"
  >,
  requireAuth: RequestHandler,
  options: { frontendUrl: string; isProd: boolean },
): Router {
  const router = Router();

  router.get("/github", (_req: Request, res: Response) => {
    const clientId = process.env.GITHUB_CLIENT_ID;
    if (!clientId) {
      res.status(500).json({ error: "GITHUB_CLIENT_ID is not configured" });
      return;
    }

    const state = randomBytes(OAUTH_STATE_BYTES).toString("hex");
    const callbackUrl =
      process.env.GITHUB_CALLBACK_URL ??
      `http://localhost:${process.env.PORT ?? 3000}/api/auth/github/callback`;

    res.cookie(OAUTH_STATE_COOKIE_NAME, state, {
      httpOnly: true,
      sameSite: options.isProd ? "none" : "lax",
      secure: options.isProd,
      maxAge: OAUTH_STATE_COOKIE_MAX_AGE_MS,
      path: "/",
    });

    const authorizeUrl = new URL("https://github.com/login/oauth/authorize");
    authorizeUrl.searchParams.set("client_id", clientId);
    authorizeUrl.searchParams.set("redirect_uri", callbackUrl);
    authorizeUrl.searchParams.set("state", state);
    authorizeUrl.searchParams.set("scope", "read:user user:email");

    res.redirect(authorizeUrl.toString());
  });

  router.get("/github/callback", async (req: Request, res: Response) => {
    if (!deps.githubOAuth || !deps.authStore) {
      res.status(503).json({ error: "GitHub OAuth is not configured" });
      return;
    }

    const code = typeof req.query.code === "string" ? req.query.code : "";
    const state = typeof req.query.state === "string" ? req.query.state : "";
    const cookies = parseCookies(req.header("cookie"));
    const expectedState = cookies[OAUTH_STATE_COOKIE_NAME];

    res.clearCookie(OAUTH_STATE_COOKIE_NAME, { path: "/" });

    if (!code || !state || !expectedState || state !== expectedState) {
      res.status(400).json({ error: "Invalid OAuth state or missing code" });
      return;
    }

    try {
      const accessToken = await deps.githubOAuth.exchangeCodeForToken(code);
      const { user, installations } =
        await deps.githubOAuth.fetchUserAndInstallations(accessToken);

      const encryptedGithubToken = process.env.ENCRYPTION_SECRET
        ? encryptSecret(accessToken)
        : undefined;

      const linked = await deps.authStore.upsertUserAndLinkInstallations({
        githubUser: user,
        githubInstallations: installations,
        ...(encryptedGithubToken ? { encryptedGithubToken } : {}),
      });

      const sessionJwt = signAuthToken({
        userId: linked.userId,
        githubId: linked.githubId,
        username: linked.username,
      });

      res.cookie(SESSION_COOKIE_NAME, sessionJwt, {
        httpOnly: true,
        sameSite: options.isProd ? "none" : "lax",
        secure: options.isProd,
        maxAge: SESSION_COOKIE_MAX_AGE_MS,
        path: "/",
      });

      res.redirect(`${options.frontendUrl}/dashboard`);
    } catch (error) {
      res.status(502).json({
        error: error instanceof Error ? error.message : "GitHub OAuth failed",
      });
    }
  });

  router.get(
    "/me",
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!deps.authStore) {
        res.status(503).json({ error: "Auth store is not configured" });
        return;
      }

      let installationIds = req.auth!.installationIds;
      let me = await deps.authStore.getMe(req.auth!.userId, installationIds);
      if (!me) {
        res.status(404).json({ error: "User not found" });
        return;
      }

      const needsSync =
        me.installations.length === 0 ||
        me.installations.some((inst) => inst.repositories.length === 0);

      if (needsSync && deps.authStore.syncUserInstallations) {
        const syncedIds = await deps.authStore.syncUserInstallations(
          req.auth!.userId,
          deps.githubOAuth?.fetchInstallationsWithRepos ?? (async () => []),
        );
        installationIds = Array.from(
          new Set([...installationIds, ...syncedIds]),
        );
        if (syncedIds.length > 0) {
          await deps.onInstallationUpdated?.(syncedIds[0]!, req.auth!.githubId);
          me =
            (await deps.authStore.getMe(req.auth!.userId, installationIds)) ??
            me;
        }
      }

      res.status(200).json(me);
    },
  );

  router.post("/logout", (_req: Request, res: Response) => {
    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      sameSite: options.isProd ? "none" : "lax",
      secure: options.isProd,
      path: "/",
    });
    res.status(200).json({ ok: true });
  });

  router.put(
    "/byok",
    express.json(),
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!deps.authStore) {
        res.status(503).json({ error: "Auth store is not configured" });
        return;
      }

      const parsed = parseWithSchema(
        ByokPayloadSchema,
        req.body,
        res,
        "Invalid BYOK payload",
      );
      if (!parsed) return;

      const validator =
        deps.validateGeminiKey ?? ((key: string) => validateGeminiApiKey(key));

      try {
        await validator(parsed.apiKey);
      } catch (error) {
        res.status(400).json({
          error: `Gemini API key validation failed: ${
            error instanceof Error ? error.message : "Unauthorized key"
          }`,
        });
        return;
      }

      const encrypted = encryptSecret(parsed.apiKey);
      const updated = await deps.authStore.saveByokKey(
        req.auth!.userId,
        encrypted,
      );
      res.status(200).json(updated);
    },
  );

  router.delete(
    "/byok",
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!deps.authStore) {
        res.status(503).json({ error: "Auth store is not configured" });
        return;
      }

      const updated = await deps.authStore.removeByokKey(req.auth!.userId);
      res.status(200).json(updated);
    },
  );

  return router;
}
