import { describe, expect, it } from "vitest";
import { sanitizeLog, sanitizeLogs, stripAnsiAndTimestamp } from "./logSanitizer.js";

describe("logSanitizer", () => {
  it("strips ANSI color escape codes and leading ISO-8601 timestamps", () => {
    const rawLine =
      "2026-12-02T07:15:32.1234567Z \u001b[31mFAIL\u001b[39m \u001b[1msrc/app.test.ts\u001b[22m";

    expect(stripAnsiAndTimestamp(rawLine)).toBe("FAIL src/app.test.ts");
  });

  it("removes boilerplate setup noise while preserving ##[error] and error keywords", () => {
    const rawLog = [
      "2026-12-02T07:15:01.000Z ##[group]Set up job",
      "2026-12-02T07:15:02.000Z Current runner version: '2.321.0'",
      "2026-12-02T07:15:03.000Z ##[endgroup]",
      "2026-12-02T07:15:04.000Z ##[group]Run actions/checkout@v4",
      "2026-12-02T07:15:05.000Z Syncing repository: acme/ci-healer",
      "2026-12-02T07:15:06.000Z ##[endgroup]",
      "2026-12-02T07:15:07.000Z Progress: resolved 120, reused 100, downloaded 20",
      "2026-12-02T07:15:08.000Z Downloading typescript@5.7.2",
      "2026-12-02T07:15:09.000Z npm warn deprecated inflight@1.0.6",
      "2026-12-02T07:15:10.000Z > Run pnpm test",
      "2026-12-02T07:15:11.000Z \u001b[31mFAIL\u001b[39m src/math.test.ts",
      "2026-12-02T07:15:12.000Z AssertionError: expected 4 to equal 5",
      "2026-12-02T07:15:13.000Z src/math.ts(14,3): error TS2322: Type 'string' is not assignable to type 'number'.",
      "2026-12-02T07:15:14.000Z ##[error]Process completed with exit code 1.",
    ].join("\n");

    const result = sanitizeLog(rawLog);

    expect(result.sanitizedLog).not.toContain("Current runner version");
    expect(result.sanitizedLog).not.toContain("Syncing repository");
    expect(result.sanitizedLog).not.toContain("Progress: resolved");
    expect(result.sanitizedLog).not.toContain("Downloading typescript");
    expect(result.sanitizedLog).not.toContain("npm warn");
    expect(result.sanitizedLog).toContain("FAIL src/math.test.ts");
    expect(result.sanitizedLog).toContain("AssertionError: expected 4 to equal 5");
    expect(result.sanitizedLog).toContain("TS2322");
    expect(result.sanitizedLog).toContain("##[error]Process completed with exit code 1.");
  });

  it("compresses a 2,000-line raw log to under 180 lines while keeping failure anchor and context", () => {
    const lines: string[] = [];
    for (let i = 1; i <= 1400; i++) {
      lines.push(`2026-12-02T07:10:00.000Z [build] compiling module-${i}.ts`);
    }

    lines.push("2026-12-02T07:11:00.000Z [build] checking src/services/auth.ts");
    lines.push(
      "2026-12-02T07:11:01.000Z \u001b[31msrc/services/auth.ts(42,10): error TS2345: Argument of type 'null' is not assignable.\u001b[39m",
    );
    lines.push("2026-12-02T07:11:02.000Z   at verifyToken (src/services/auth.ts:42:10)");

    for (let i = 1; i <= 597; i++) {
      lines.push(`2026-12-02T07:12:00.000Z [cleanup] step line ${i}`);
    }
    lines.push("2026-12-02T07:12:59.000Z ##[error]Process completed with exit code 2.");

    expect(lines.length).toBeGreaterThanOrEqual(2000);

    const result = sanitizeLog(lines.join("\n"));

    expect(result.originalLineCount).toBeGreaterThanOrEqual(2000);
    expect(result.keptLineCount).toBeLessThan(180);
    expect(result.truncated).toBe(true);
    expect(result.sanitizedLog).toContain("checking src/services/auth.ts");
    expect(result.sanitizedLog).toContain("src/services/auth.ts(42,10): error TS2345");
    expect(result.sanitizedLog).toContain("##[error]Process completed with exit code 2.");
  });

  it("sanitizes an array of failed job logs", () => {
    const output = sanitizeLogs([
      {
        jobId: 101,
        jobName: "test",
        failedSteps: ["Run vitest"],
        rawLog: "2026-12-02T07:00:00Z Error: boom",
      },
    ]);

    expect(output).toEqual([
      {
        jobId: 101,
        jobName: "test",
        failedSteps: ["Run vitest"],
        sanitizedLog: "Error: boom",
        originalLineCount: 1,
        keptLineCount: 1,
        truncated: false,
      },
    ]);
  });
});
