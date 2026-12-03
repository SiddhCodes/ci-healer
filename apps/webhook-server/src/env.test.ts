import { afterEach, describe, expect, it } from "vitest";
import { validateWebhookServerEnv } from "./env.js";
import {
  resolveJwtSecret,
  signAuthToken,
  verifyAuthToken,
} from "./middleware/requireAuth.js";

describe("validateWebhookServerEnv", () => {
  it("requires GITHUB_WEBHOOK_SECRET in all environments", () => {
    expect(() => validateWebhookServerEnv({ NODE_ENV: "development" })).toThrow(
      "Missing required environment variable: GITHUB_WEBHOOK_SECRET",
    );
  });

  it("requires distinct JWT_SECRET and ENCRYPTION_SECRET in production", () => {
    expect(() =>
      validateWebhookServerEnv({
        NODE_ENV: "production",
        GITHUB_WEBHOOK_SECRET: "whsec",
        ENCRYPTION_SECRET: "enc-secret",
      }),
    ).toThrow("Missing required environment variable in production: JWT_SECRET");

    expect(() =>
      validateWebhookServerEnv({
        NODE_ENV: "production",
        GITHUB_WEBHOOK_SECRET: "whsec",
        JWT_SECRET: "jwt-secret",
      }),
    ).toThrow(
      "Missing required environment variable in production: ENCRYPTION_SECRET",
    );

    expect(() =>
      validateWebhookServerEnv({
        NODE_ENV: "production",
        GITHUB_WEBHOOK_SECRET: "whsec",
        JWT_SECRET: "shared-secret",
        ENCRYPTION_SECRET: "shared-secret",
      }),
    ).toThrow("JWT_SECRET and ENCRYPTION_SECRET must not be identical");
  });

  it("passes in production when distinct secrets are provided", () => {
    const validated = validateWebhookServerEnv({
      NODE_ENV: "production",
      GITHUB_WEBHOOK_SECRET: "whsec",
      JWT_SECRET: "jwt-secret-distinct",
      ENCRYPTION_SECRET: "enc-secret-distinct",
    });

    expect(validated).toEqual({
      webhookSecret: "whsec",
      jwtSecret: "jwt-secret-distinct",
      encryptionSecret: "enc-secret-distinct",
    });
  });

  it("allows non-production startup without JWT_SECRET and ENCRYPTION_SECRET", () => {
    expect(
      validateWebhookServerEnv({
        NODE_ENV: "development",
        GITHUB_WEBHOOK_SECRET: "whsec",
      }),
    ).toEqual({ webhookSecret: "whsec" });
  });
});

describe("resolveJwtSecret / JWT production isolation", () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevJwtSecret = process.env.JWT_SECRET;
  const prevEncSecret = process.env.ENCRYPTION_SECRET;

  afterEach(() => {
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;

    if (prevJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevJwtSecret;

    if (prevEncSecret === undefined) delete process.env.ENCRYPTION_SECRET;
    else process.env.ENCRYPTION_SECRET = prevEncSecret;
  });

  it("never falls back to ENCRYPTION_SECRET in production", () => {
    process.env.NODE_ENV = "production";
    delete process.env.JWT_SECRET;
    process.env.ENCRYPTION_SECRET = "enc-only-secret";

    expect(resolveJwtSecret()).toBe("");
    expect(() =>
      signAuthToken({
        userId: "u1",
        githubId: "g1",
        username: "octocat",
      }),
    ).toThrow("Missing JWT_SECRET for token signing");

    const signedWithEnc = signAuthToken(
      { userId: "u1", githubId: "g1", username: "octocat" },
      "enc-only-secret",
    );
    expect(verifyAuthToken(signedWithEnc)).toBeNull();
  });

  it("retains ENCRYPTION_SECRET fallback in non-production", () => {
    process.env.NODE_ENV = "development";
    delete process.env.JWT_SECRET;
    process.env.ENCRYPTION_SECRET = "dev-enc-secret";

    expect(resolveJwtSecret()).toBe("dev-enc-secret");
    const token = signAuthToken({
      userId: "u1",
      githubId: "g1",
      username: "octocat",
    });
    expect(verifyAuthToken(token)?.githubId).toBe("g1");
  });
});
