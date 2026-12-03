import { Installation, type Redis } from "@ci-healer/db";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, RequestHandler, Response } from "express";

export const SESSION_COOKIE_NAME = "ci_healer_session";
export const OAUTH_STATE_COOKIE_NAME = "ci_healer_oauth_state";

export interface AuthenticatedUser {
  userId: string;
  githubId: string;
  username: string;
  installationIds: number[];
}

export interface AuthenticatedRequest extends Request {
  auth?: AuthenticatedUser;
}

export type AuthResolver = (
  req: Request,
) => Promise<AuthenticatedUser | null>;

interface JwtPayload {
  sub?: string;
  githubId?: string;
  username?: string;
  installationIds?: number[];
  exp?: number;
}

export function parseCookies(
  cookieHeader?: string,
): Record<string, string> {
  if (!cookieHeader) {
    return {};
  }

  const parsed: Record<string, string> = {};
  for (const segment of cookieHeader.split(";")) {
    const eqIndex = segment.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = segment.slice(0, eqIndex).trim();
    const rawValue = segment.slice(eqIndex + 1).trim();
    try {
      parsed[key] = decodeURIComponent(rawValue);
    } catch {
      parsed[key] = rawValue;
    }
  }
  return parsed;
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function base64UrlDecode(input: string): Buffer {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  const padLength = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + "=".repeat(padLength), "base64");
}

export function resolveJwtSecret(
  explicitSecret?: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (explicitSecret !== undefined) {
    return explicitSecret;
  }
  if (env.NODE_ENV === "production") {
    return env.JWT_SECRET ?? "";
  }
  return env.JWT_SECRET ?? env.ENCRYPTION_SECRET ?? "";
}

export function signAuthToken(
  payload: {
    userId: string;
    githubId: string;
    username: string;
    installationIds?: number[];
    expiresInSeconds?: number;
  },
  secret?: string,
): string {
  const resolvedSecret = resolveJwtSecret(secret);
  if (!resolvedSecret) {
    throw new Error(
      process.env.NODE_ENV === "production"
        ? "Missing JWT_SECRET for token signing"
        : "Missing JWT_SECRET or ENCRYPTION_SECRET for token signing",
    );
  }

  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const nowSec = Math.floor(Date.now() / 1000);
  const body: JwtPayload = {
    sub: payload.userId,
    githubId: payload.githubId,
    username: payload.username,
    ...(payload.installationIds
      ? { installationIds: payload.installationIds }
      : {}),
    exp: nowSec + (payload.expiresInSeconds ?? DEFAULT_JWT_EXPIRY_SECONDS),
  };
  const encodedBody = base64UrlEncode(JSON.stringify(body));
  const signingInput = `${header}.${encodedBody}`;
  const signature = base64UrlEncode(
    createHmac("sha256", resolvedSecret).update(signingInput).digest(),
  );

  return `${signingInput}.${signature}`;
}

export function verifyAuthToken(
  token: string,
  secret?: string,
): JwtPayload | null {
  const resolvedSecret = resolveJwtSecret(secret);
  if (!resolvedSecret) {
    return null;
  }

  const parts = token.split(".");
  if (parts.length !== 3) {
    return null;
  }

  const [headerB64, payloadB64, signatureB64] = parts as [
    string,
    string,
    string,
  ];
  const signingInput = `${headerB64}.${payloadB64}`;
  const expectedSig = base64UrlEncode(
    createHmac("sha256", resolvedSecret).update(signingInput).digest(),
  );

  const actualBuf = Buffer.from(signatureB64, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (
    actualBuf.length !== expectedBuf.length ||
    !timingSafeEqual(actualBuf, expectedBuf)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      base64UrlDecode(payloadB64).toString("utf8"),
    ) as JwtPayload;
    if (
      typeof parsed.exp === "number" &&
      parsed.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    if (!parsed.sub || !parsed.githubId || !parsed.username) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function extractSessionToken(req: Request): string | null {
  const cookies = parseCookies(req.header("cookie"));
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) {
    return cookieToken;
  }

  const authHeader = req.header("authorization");
  if (authHeader && authHeader.startsWith("Bearer ")) {
    return authHeader.slice("Bearer ".length).trim();
  }

  return null;
}

const DEFAULT_JWT_EXPIRY_SECONDS = 60 * 60 * 24 * 7;
const AUTH_INSTALLATION_CACHE_TTL_SECONDS = 60;

export interface InstallationIdsCache {
  get(githubId: string): Promise<number[] | null>;
  set(
    githubId: string,
    installationIds: number[],
    ttlSeconds?: number,
  ): Promise<void>;
  invalidate(githubId: string): Promise<void>;
}

function getAuthInstallationCacheKey(githubId: string): string {
  return `auth:inst_ids:${githubId}`;
}

export function createRedisInstallationIdsCache(
  redisClient: Redis,
): InstallationIdsCache {
  return {
    async get(githubId: string): Promise<number[] | null> {
      try {
        const raw = await redisClient.get(
          getAuthInstallationCacheKey(githubId),
        );
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed)
          ? parsed.filter((n): n is number => typeof n === "number")
          : null;
      } catch {
        return null;
      }
    },
    async set(
      githubId: string,
      installationIds: number[],
      ttlSeconds: number = AUTH_INSTALLATION_CACHE_TTL_SECONDS,
    ): Promise<void> {
      try {
        await redisClient.set(
          getAuthInstallationCacheKey(githubId),
          JSON.stringify(installationIds),
          "EX",
          ttlSeconds,
        );
      } catch {
        // Ignore Redis write errors; Mongo fallback remains authoritative.
      }
    },
    async invalidate(githubId: string): Promise<void> {
      try {
        await redisClient.del(getAuthInstallationCacheKey(githubId));
      } catch {
        // Ignore Redis errors on invalidation.
      }
    },
  };
}

export function createMongoJwtAuthResolver(options?: {
  secret?: string;
  installationIdsCache?: InstallationIdsCache;
}): AuthResolver {
  return async (req: Request): Promise<AuthenticatedUser | null> => {
    const token = extractSessionToken(req);
    if (!token) {
      return null;
    }

    const payload = verifyAuthToken(token, options?.secret);
    if (!payload || !payload.sub || !payload.githubId || !payload.username) {
      return null;
    }

    if (Array.isArray(payload.installationIds)) {
      return {
        userId: payload.sub,
        githubId: payload.githubId,
        username: payload.username,
        installationIds: payload.installationIds,
      };
    }

    if (options?.installationIdsCache) {
      const cached = await options.installationIdsCache.get(payload.githubId);
      if (cached !== null) {
        return {
          userId: payload.sub,
          githubId: payload.githubId,
          username: payload.username,
          installationIds: cached,
        };
      }
    }

    const installations = await Installation.find({
      $or: [
        { ownerGithubId: payload.githubId },
        { ownerUserId: payload.sub },
      ],
      suspendedAt: null,
    })
      .select("installationId")
      .lean();

    const installationIds = installations.map((inst) => inst.installationId);
    if (options?.installationIdsCache) {
      await options.installationIdsCache.set(payload.githubId, installationIds);
    }

    return {
      userId: payload.sub,
      githubId: payload.githubId,
      username: payload.username,
      installationIds,
    };
  };
}

export function createRequireAuthMiddleware(
  resolver: AuthResolver = createMongoJwtAuthResolver(),
): RequestHandler {
  return async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const auth = await resolver(req);
      if (!auth) {
        res.status(401).json({ error: "Authentication required" });
        return;
      }

      req.auth = auth;
      next();
    } catch (error) {
      next(error);
    }
  };
}
