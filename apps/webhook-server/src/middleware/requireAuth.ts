import { Installation } from "@ci-healer/db";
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

export function signAuthToken(
  payload: {
    userId: string;
    githubId: string;
    username: string;
    installationIds?: number[];
    expiresInSeconds?: number;
  },
  secret: string = process.env.JWT_SECRET ?? process.env.ENCRYPTION_SECRET ?? "",
): string {
  if (!secret) {
    throw new Error("Missing JWT_SECRET or ENCRYPTION_SECRET for token signing");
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
    exp: nowSec + (payload.expiresInSeconds ?? 60 * 60 * 24 * 7),
  };
  const encodedBody = base64UrlEncode(JSON.stringify(body));
  const signingInput = `${header}.${encodedBody}`;
  const signature = base64UrlEncode(
    createHmac("sha256", secret).update(signingInput).digest(),
  );

  return `${signingInput}.${signature}`;
}

export function verifyAuthToken(
  token: string,
  secret: string = process.env.JWT_SECRET ?? process.env.ENCRYPTION_SECRET ?? "",
): JwtPayload | null {
  if (!secret) {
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
    createHmac("sha256", secret).update(signingInput).digest(),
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

export function createMongoJwtAuthResolver(secret?: string): AuthResolver {
  return async (req: Request): Promise<AuthenticatedUser | null> => {
    const token = extractSessionToken(req);
    if (!token) {
      return null;
    }

    const payload = verifyAuthToken(token, secret);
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

    const installations = await Installation.find({
      $or: [
        { ownerGithubId: payload.githubId },
        { ownerUserId: payload.sub },
      ],
      suspendedAt: null,
    })
      .select("installationId")
      .lean();

    return {
      userId: payload.sub,
      githubId: payload.githubId,
      username: payload.username,
      installationIds: installations.map((inst) => inst.installationId),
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
