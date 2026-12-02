import {
  RepoCiHealerConfigSchema,
  type RepoCiHealerConfig,
} from "@ci-healer/shared";
import { parse as parseYaml } from "yaml";
import { globToRegex } from "./guardrails.js";

export interface RepoContentReader {
  repos: {
    getContent(params: {
      owner: string;
      repo: string;
      path: string;
      ref: string;
    }): Promise<{ data: unknown }>;
  };
}

export const DEFAULT_REPO_CONFIG: RepoCiHealerConfig =
  RepoCiHealerConfigSchema.parse({});

export function parseRepoConfigYaml(yamlContent: string): RepoCiHealerConfig {
  const parsed = parseYaml(yamlContent);
  if (parsed === null || parsed === undefined) {
    return DEFAULT_REPO_CONFIG;
  }
  return RepoCiHealerConfigSchema.parse(parsed);
}

export function matchesBranchFilter(
  branch: string,
  allowedBranches: string[],
): boolean {
  if (allowedBranches.length === 0) {
    return true;
  }

  return allowedBranches.some((pattern) => {
    const trimmed = pattern.trim();
    if (!trimmed) return false;
    return globToRegex(trimmed).test(branch);
  });
}

function isNotFoundError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    (error as { status?: number }).status === 404
  );
}

export async function fetchRepoConfig(
  octokit: RepoContentReader,
  owner: string,
  repo: string,
  headSha: string,
): Promise<RepoCiHealerConfig> {
  try {
    const response = await octokit.repos.getContent({
      owner,
      repo,
      path: ".ci-healer.yml",
      ref: headSha,
    });

    const data = response.data;
    if (
      !data ||
      typeof data !== "object" ||
      Array.isArray(data) ||
      !("type" in data) ||
      data.type !== "file" ||
      !("content" in data) ||
      typeof data.content !== "string"
    ) {
      return DEFAULT_REPO_CONFIG;
    }

    const rawYaml = Buffer.from(data.content, "base64").toString("utf8");
    return parseRepoConfigYaml(rawYaml);
  } catch (error) {
    if (isNotFoundError(error)) {
      return DEFAULT_REPO_CONFIG;
    }
    throw error;
  }
}
