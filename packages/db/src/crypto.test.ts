import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "./crypto.js";

describe("AES-256-GCM secret encryption", () => {
  const secret = "super-secret-encryption-key-for-tests";

  it("encrypts and decrypts BYOK Gemini keys cleanly", () => {
    const plaintext = "AIzaSyExampleSecretKey123456";
    const encrypted = encryptSecret(plaintext, secret);

    expect(encrypted).not.toContain(plaintext);
    expect(encrypted.split(":")).toHaveLength(3);
    expect(decryptSecret(encrypted, secret)).toBe(plaintext);
  });

  it("fails decryption with wrong secret", () => {
    const encrypted = encryptSecret("AIzaSyExampleSecretKey123456", secret);
    expect(() => decryptSecret(encrypted, "wrong-secret")).toThrow();
  });
});
