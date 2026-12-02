import { describe, expect, it } from "vitest";
import { formatSafeLog, redactString } from "./redact.js";

describe("secret log redaction", () => {
  it("redacts GitHub tokens, JWTs, and Gemini API keys from strings", () => {
    const sampleJwt =
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEifQ.sig_value_123456";
    const input = [
      "ghs_installationToken12345678",
      "gho_oauthUserToken987654321",
      sampleJwt,
      "AIzaSyDummyGeminiKeyValue1234567890",
    ].join(" ");

    const redacted = redactString(input);

    expect(redacted).not.toContain("ghs_installationToken");
    expect(redacted).not.toContain("gho_oauthUserToken");
    expect(redacted).not.toContain(sampleJwt);
    expect(redacted).not.toContain("AIzaSyDummyGeminiKeyValue");
    expect(redacted).toContain("[REDACTED_GITHUB_TOKEN]");
    expect(redacted).toContain("[REDACTED_JWT]");
    expect(redacted).toContain("[REDACTED_GEMINI_KEY]");
  });

  it("redacts sensitive object properties and nested error messages in JSON logs", () => {
    const json = formatSafeLog("error", "test.failure", {
      apiKey: "AIzaSySecretKey1234567890123",
      authorization: "Bearer gho_secret123456",
      nested: {
        token: "ghs_nestedToken123456",
        safeField: "ok",
      },
      error: new Error("Failed with token ghs_errToken123456789"),
    });

    const parsed = JSON.parse(json) as {
      apiKey: string;
      authorization: string;
      nested: { token: string; safeField: string };
      error: { message: string };
    };

    expect(parsed.apiKey).toBe("[REDACTED]");
    expect(parsed.authorization).toBe("[REDACTED]");
    expect(parsed.nested.token).toBe("[REDACTED]");
    expect(parsed.nested.safeField).toBe("ok");
    expect(parsed.error.message).toBe(
      "Failed with token [REDACTED_GITHUB_TOKEN]",
    );
  });
});
