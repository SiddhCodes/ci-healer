import { describe, expect, it, vi } from "vitest";
import { validatePatchesAgainstGuardrails } from "./guardrails.js";
import {
  DEFAULT_REPO_CONFIG,
  fetchRepoConfig,
  matchesBranchFilter,
  parseRepoConfigYaml,
  type RepoContentReader,
} from "./repoConfig.js";

describe(".ci-healer.yml parser & enforcement", () => {
  it("parses and validates a complete .ci-healer.yml config", () => {
    const yaml = `
enabled: true
branches:
  - main
  - develop
  - "feat/*"
ignorePaths:
  - "docs/**"
  - "*.md"
  - "migrations/**"
draftPr: false
maxFilesPerPatch: 2
`;

    const config = parseRepoConfigYaml(yaml);
    expect(config).toEqual({
      enabled: true,
      branches: ["main", "develop", "feat/*"],
      ignorePaths: ["docs/**", "*.md", "migrations/**"],
      draftPr: false,
      maxFilesPerPatch: 2,
    });
  });

  it("gracefully ignores 404 when .ci-healer.yml is absent", async () => {
    const notFoundError = Object.assign(new Error("Not Found"), { status: 404 });
    const mockOctokit: RepoContentReader = {
      repos: {
        getContent: vi.fn().mockRejectedValue(notFoundError),
      },
    };

    const config = await fetchRepoConfig(mockOctokit, "acme", "repo", "sha123");
    expect(config).toEqual(DEFAULT_REPO_CONFIG);
  });

  it("fetches and decodes base64 .ci-healer.yml from headSha", async () => {
    const yaml = "enabled: false\nmaxFilesPerPatch: 1\n";
    const mockOctokit: RepoContentReader = {
      repos: {
        getContent: vi.fn().mockResolvedValue({
          data: {
            type: "file",
            content: Buffer.from(yaml, "utf8").toString("base64"),
          },
        }),
      },
    };

    const config = await fetchRepoConfig(mockOctokit, "acme", "repo", "sha123");
    expect(config.enabled).toBe(false);
    expect(config.maxFilesPerPatch).toBe(1);
  });

  it("matches branch globs and rejects ignorePaths / maxFilesPerPatch violations", () => {
    expect(matchesBranchFilter("main", ["main", "feat/*"])).toBe(true);
    expect(matchesBranchFilter("feat/sse-stream", ["main", "feat/*"])).toBe(
      true,
    );
    expect(matchesBranchFilter("hotfix/1", ["main", "feat/*"])).toBe(false);

    const ignoredPathRes = validatePatchesAgainstGuardrails(
      [
        {
          filePath: "migrations/001_init.ts",
          originalSnippet: "a",
          replacementSnippet: "b",
          rationale: "fix",
        },
      ],
      { ignorePaths: ["docs/**", "*.md", "migrations/**"] },
    );
    expect(ignoredPathRes.allowed).toBe(false);

    const maxFilesRes = validatePatchesAgainstGuardrails(
      [
        {
          filePath: "src/a.ts",
          originalSnippet: "a",
          replacementSnippet: "b",
          rationale: "1",
        },
        {
          filePath: "src/b.ts",
          originalSnippet: "a",
          replacementSnippet: "b",
          rationale: "2",
        },
      ],
      { maxFilesPerPatch: 1 },
    );
    expect(maxFilesRes.allowed).toBe(false);
  });
});
