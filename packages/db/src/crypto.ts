import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;

/** Derives a fixed 32-byte AES-256 key from `ENCRYPTION_SECRET` via SHA-256. */
function deriveKey(secret: string): Buffer {
  if (!secret) {
    throw new Error("Missing ENCRYPTION_SECRET for AES-256-GCM key derivation");
  }
  return createHash("sha256").update(secret, "utf8").digest();
}

/**
 * Encrypts sensitive user credentials (GitHub OAuth tokens, BYOK Gemini keys)
 * using AES-256-GCM and encodes them as `iv:authTag:ciphertext` (base64).
 */
export function encryptSecret(
  plaintext: string,
  secret: string = process.env.ENCRYPTION_SECRET ?? "",
): string {
  const key = deriveKey(secret);
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return [
    iv.toString("base64"),
    authTag.toString("base64"),
    encrypted.toString("base64"),
  ].join(":");
}

/** Decrypts and authenticates an `iv:authTag:ciphertext` secret created by `encryptSecret`. */
export function decryptSecret(
  payload: string,
  secret: string = process.env.ENCRYPTION_SECRET ?? "",
): string {
  const parts = payload.split(":");
  if (parts.length !== 3) {
    throw new Error("Invalid encrypted secret format");
  }

  const [ivB64, authTagB64, dataB64] = parts as [string, string, string];
  const key = deriveKey(secret);
  const iv = Buffer.from(ivB64, "base64");
  const authTag = Buffer.from(authTagB64, "base64");
  const ciphertext = Buffer.from(dataB64, "base64");

  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}
