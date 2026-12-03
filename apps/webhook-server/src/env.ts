export interface ValidatedWebhookServerEnv {
  webhookSecret: string;
  jwtSecret?: string;
  encryptionSecret?: string;
}

export function validateWebhookServerEnv(
  env: NodeJS.ProcessEnv = process.env,
): ValidatedWebhookServerEnv {
  const webhookSecret = env.GITHUB_WEBHOOK_SECRET?.trim();
  if (!webhookSecret) {
    throw new Error(
      "Missing required environment variable: GITHUB_WEBHOOK_SECRET",
    );
  }

  const jwtSecret = env.JWT_SECRET?.trim();
  const encryptionSecret = env.ENCRYPTION_SECRET?.trim();

  if (env.NODE_ENV === "production") {
    if (!jwtSecret) {
      throw new Error(
        "Missing required environment variable in production: JWT_SECRET",
      );
    }
    if (!encryptionSecret) {
      throw new Error(
        "Missing required environment variable in production: ENCRYPTION_SECRET",
      );
    }
    if (jwtSecret === encryptionSecret) {
      throw new Error(
        "Invalid configuration in production: JWT_SECRET and ENCRYPTION_SECRET must not be identical",
      );
    }
  }

  return {
    webhookSecret,
    ...(jwtSecret ? { jwtSecret } : {}),
    ...(encryptionSecret ? { encryptionSecret } : {}),
  };
}
