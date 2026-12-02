import { describe, expect, it } from "vitest";
import {
  isTestFilePath,
  matchesProtectedPath,
  validatePatchesAgainstGuardrails,
} from "./guardrails.js";

describe("worker source-only guardrails", () => {
  it("identifies test file paths across common conventions", () => {
    expect(isTestFilePath("src/app.test.ts")).toBe(true);
    expect(isTestFilePath("packages/core/src/client.spec.tsx")).toBe(true);
    expect(isTestFilePath("apps/worker/__tests__/processor.ts")).toBe(true);
    expect(isTestFilePath("src/services/auth.ts")).toBe(false);
  });

  it("matches default protected paths including nested .env and lockfiles", () => {
    expect(matchesProtectedPath(".env")).toBe(true);
    expect(matchesProtectedPath(".env.production")).toBe(true);
    expect(matchesProtectedPath("apps/webhook-server/.env.local")).toBe(true);
    expect(matchesProtectedPath("pnpm-lock.yaml")).toBe(true);
    expect(matchesProtectedPath("package-lock.json")).toBe(true);
    expect(matchesProtectedPath("src/index.ts")).toBe(false);
  });

  it("rejects patches touching tests or protected paths and allows clean source edits", () => {
    const testRejection = validatePatchesAgainstGuardrails([
      {
        filePath: "apps/webhook-server/src/app.test.ts",
        originalSnippet: "expect(1).toBe(2)",
        replacementSnippet: "expect(1).toBe(1)",
        rationale: "Make test pass",
      },
    ]);
    expect(testRejection.allowed).toBe(false);
    expect(testRejection.violatingFile).toBe(
      "apps/webhook-server/src/app.test.ts",
    );

    const envRejection = validatePatchesAgainstGuardrails([
      {
        filePath: ".env.local",
        originalSnippet: "A=1",
        replacementSnippet: "A=2",
        rationale: "Update env",
      },
    ]);
    expect(envRejection.allowed).toBe(false);

    const validSource = validatePatchesAgainstGuardrails([
      {
        filePath: "packages/core/src/math.ts",
        originalSnippet: "return 'bad';",
        replacementSnippet: "return a + b;",
        rationale: "Return numeric sum",
      },
    ]);
    expect(validSource.allowed).toBe(true);
  });
});
