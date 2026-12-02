import type { Octokit } from "@octokit/rest";
import { describe, expect, it, vi } from "vitest";
import {
  extractStackLocations,
  fetchReferencedFiles,
} from "./stackExtractor.js";

describe("stackExtractor", () => {
  it("extracts TypeScript paren and colon locations and ignores node_modules", () => {
    const log = [
      "apps/worker/src/processor.ts(28,14): error TS2339: Property 'foo' does not exist.",
      "packages/core/src/github/client.ts:88:7 - error TS18048: 'data' is possibly 'undefined'.",
      "node_modules/vitest/dist/index.js:120:4: internal error",
      "at Object.<anonymous> (node_modules/@octokit/rest/dist/index.js:12:5)",
    ].join("\n");

    const locations = extractStackLocations(log);

    expect(locations).toEqual([
      {
        filePath: "apps/worker/src/processor.ts",
        line: 28,
        column: 14,
      },
      {
        filePath: "packages/core/src/github/client.ts",
        line: 88,
        column: 7,
      },
    ]);
  });

  it("extracts Node, Vitest, and ESLint stack trace locations and normalizes runner workspace paths", () => {
    const log = [
      "AssertionError: expected 200 to be 202",
      " ❯ apps/webhook-server/src/app.test.ts:54:12",
      "    at verifyHandler (/home/runner/work/ci-healer/ci-healer/apps/webhook-server/src/app.ts:42:10)",
      "    at processTicksAndRejections (node:internal/process/task_queues:95:5)",
      "/home/runner/work/ci-healer/ci-healer/packages/shared/src/schemas.ts",
      "  19:5  error  Unsafe assignment  @typescript-eslint/no-unsafe-assignment",
    ].join("\n");

    const locations = extractStackLocations(log);

    expect(locations).toEqual([
      {
        filePath: "apps/webhook-server/src/app.test.ts",
        line: 54,
        column: 12,
      },
      {
        filePath: "apps/webhook-server/src/app.ts",
        line: 42,
        column: 10,
      },
      {
        filePath: "packages/shared/src/schemas.ts",
        line: 19,
        column: 5,
      },
    ]);
  });

  it("fetches top 5 unique referenced files and slices ±35 lines around target line", async () => {
    const fileLines = Array.from({ length: 120 }, (_, i) => `const line${i + 1} = ${i + 1};`);
    const encodedContent = Buffer.from(fileLines.join("\n"), "utf8").toString("base64");

    const getContentMock = vi.fn().mockResolvedValue({
      data: {
        type: "file",
        content: encodedContent,
      },
    });

    const mockOctokit = {
      repos: {
        getContent: getContentMock,
      },
    } as unknown as Octokit;

    const locations = [
      { filePath: "src/a.ts", line: 60 },
      { filePath: "src/a.ts", line: 75 }, // duplicate file should not consume another slot
      { filePath: "src/b.ts", line: 10 },
      { filePath: "src/c.ts", line: 20 },
      { filePath: "src/d.ts", line: 30 },
      { filePath: "src/e.ts", line: 40 },
      { filePath: "src/f.ts", line: 50 }, // 6th unique file should be capped out
    ];

    const snippets = await fetchReferencedFiles(
      mockOctokit,
      "acme",
      "ci-healer",
      "deadbeef",
      locations,
    );

    expect(snippets).toHaveLength(5);
    expect(getContentMock).toHaveBeenCalledTimes(5);
    expect(snippets[0]).toMatchObject({
      filePath: "src/a.ts",
      targetLine: 60,
      startLine: 25,
      endLine: 95,
    });
    expect(snippets[0]?.snippet).toContain("60: const line60 = 60;");
    expect(snippets[1]).toMatchObject({
      filePath: "src/b.ts",
      targetLine: 10,
      startLine: 1,
      endLine: 45,
    });
  });
});
