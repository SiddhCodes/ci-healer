import { createAppOctokit, createInstallationOctokit } from "@ci-healer/core";

export interface GitHubOAuthUser {
  id: number;
  login: string;
  email: string | null;
  avatar_url: string;
}

export interface GitHubInstallationRepository {
  id: number;
  full_name: string;
  private: boolean;
}

export interface GitHubUserInstallation {
  id: number;
  app_id?: number;
  account: {
    id: number;
    login: string;
    type: "User" | "Organization";
  };
  repository_selection: "all" | "selected";
  suspended_at?: string | null;
  repositories?: GitHubInstallationRepository[];
}

export interface GitHubOAuthClient {
  exchangeCodeForToken(code: string): Promise<string>;
  fetchUserAndInstallations(accessToken: string): Promise<{
    user: GitHubOAuthUser;
    installations: GitHubUserInstallation[];
  }>;
  fetchInstallationsWithRepos?(
    accessToken: string,
  ): Promise<GitHubUserInstallation[]>;
}

const GITHUB_API_TIMEOUT_MS = 10_000;

function buildGitHubHeaders(accessToken: string): Record<string, string> {
  return {
    Authorization: `Bearer ${accessToken}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "ci-healer",
  };
}

/** Keeps only installations belonging to this configured GitHub App (`GITHUB_APP_ID`). */
function filterByConfiguredAppId(
  installations: GitHubUserInstallation[],
): GitHubUserInstallation[] {
  const rawAppId = process.env.GITHUB_APP_ID;
  if (!rawAppId) {
    return installations;
  }
  const configuredAppId = Number(rawAppId);
  if (!Number.isFinite(configuredAppId)) {
    return installations;
  }

  return installations.filter(
    (inst) => inst.app_id === undefined || inst.app_id === configuredAppId,
  );
}

/** Extracts the `rel="next"` URL from GitHub's RFC 8288 `Link` response header. */
function parseNextLinkHeader(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(",")) {
    const match = part.match(/<([^>]+)>\s*;\s*rel="next"/);
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

/** Follows GitHub `Link: rel="next"` pagination until all pages are collected. */
async function fetchPaginatedGitHubList<T>(
  initialUrl: string,
  headers: Record<string, string>,
  extractItems: (payload: unknown) => T[],
): Promise<{ ok: boolean; items: T[] }> {
  const items: T[] = [];
  let nextUrl: string | null = initialUrl;

  while (nextUrl) {
    const res = await fetch(nextUrl, {
      headers,
      signal: AbortSignal.timeout(GITHUB_API_TIMEOUT_MS),
    });
    if (!res.ok) {
      return { ok: items.length > 0, items };
    }

    const data = await res.json();
    items.push(...extractItems(data));
    nextUrl = parseNextLinkHeader(res.headers.get("link"));
  }

  return { ok: true, items };
}

/** Fetches all repositories accessible to an installation using App-level credentials. */
async function listReposViaAppInstallation(
  installationId: number,
): Promise<GitHubInstallationRepository[]> {
  const octokit = createInstallationOctokit(installationId);
  const repos =
    typeof octokit.paginate === "function"
      ? await octokit.paginate(octokit.apps.listReposAccessibleToInstallation, {
          per_page: 100,
        })
      : (
          await octokit.apps.listReposAccessibleToInstallation({
            per_page: 100,
          })
        ).data.repositories;

  return repos.map((repo) => ({
    id: repo.id,
    full_name: repo.full_name,
    private: repo.private,
  }));
}

/**
 * Lists repositories for an installation, trying the user's OAuth token first
 * and falling back to App installation auth if the user token fails or lacks scope.
 */
async function fetchInstallationRepositories(
  installationId: number,
  headers: Record<string, string>,
): Promise<GitHubInstallationRepository[]> {
  try {
    const paged = await fetchPaginatedGitHubList<GitHubInstallationRepository>(
      `https://api.github.com/user/installations/${installationId}/repositories?per_page=100`,
      headers,
      (payload) =>
        ((payload as { repositories?: GitHubInstallationRepository[] })
          ?.repositories ?? []),
    );
    if (paged.ok) {
      return paged.items.map((repo) => ({
        id: repo.id,
        full_name: repo.full_name,
        private: repo.private,
      }));
    }
  } catch {
    // Fall through to app-level lookup if user token repo fetch fails.
  }

  if (process.env.GITHUB_APP_ID && process.env.GITHUB_PRIVATE_KEY) {
    try {
      return await listReposViaAppInstallation(installationId);
    } catch {
      return [];
    }
  }

  return [];
}

/**
 * Fallback installation discovery using the GitHub App JWT when a user's OAuth
 * token is missing or cannot list installations directly.
 */
export async function fetchInstallationsFromGitHubAppForUser(
  username: string,
): Promise<GitHubUserInstallation[]> {
  if (!process.env.GITHUB_APP_ID || !process.env.GITHUB_PRIVATE_KEY) {
    return [];
  }

  try {
    const appOctokit = createAppOctokit();
    const { data: inst } = await appOctokit.apps.getUserInstallation({
      username,
    });

    const repositories = await listReposViaAppInstallation(inst.id);
    const account = inst.account as {
      id?: number;
      login?: string;
      type?: string;
    } | null;

    return [
      {
        id: inst.id,
        app_id: inst.app_id,
        account: {
          id: account?.id ?? 0,
          login: account?.login ?? username,
          type: account?.type === "Organization" ? "Organization" : "User",
        },
        repository_selection:
          inst.repository_selection === "all" ? "all" : "selected",
        suspended_at: inst.suspended_at ?? null,
        repositories,
      },
    ];
  } catch {
    return [];
  }
}

/** Creates the GitHub OAuth & installation discovery client used by `/api/auth` and sync routes. */
export function createGitHubOAuthClient(config?: {
  clientId?: string;
  clientSecret?: string;
}): GitHubOAuthClient {
  const fetchInstallationsWithRepos = async (
    accessToken: string,
  ): Promise<GitHubUserInstallation[]> => {
    const headers = buildGitHubHeaders(accessToken);
    const pagedInstallations =
      await fetchPaginatedGitHubList<GitHubUserInstallation>(
        "https://api.github.com/user/installations?per_page=100",
        headers,
        (payload) =>
          ((payload as { installations?: GitHubUserInstallation[] })
            ?.installations ?? []),
      );

    if (!pagedInstallations.ok) {
      return [];
    }

    const matching = filterByConfiguredAppId(pagedInstallations.items);

    return Promise.all(
      matching.map(async (inst) => {
        const repositories = await fetchInstallationRepositories(
          inst.id,
          headers,
        );
        return {
          ...inst,
          repositories,
        };
      }),
    );
  };

  return {
    async exchangeCodeForToken(code: string): Promise<string> {
      const clientId = config?.clientId ?? process.env.GITHUB_CLIENT_ID;
      const clientSecret =
        config?.clientSecret ?? process.env.GITHUB_CLIENT_SECRET;

      if (!clientId || !clientSecret) {
        throw new Error(
          "Missing GITHUB_CLIENT_ID or GITHUB_CLIENT_SECRET configuration",
        );
      }

      const response = await fetch(
        "https://github.com/login/oauth/access_token",
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            client_id: clientId,
            client_secret: clientSecret,
            code,
          }),
          signal: AbortSignal.timeout(GITHUB_API_TIMEOUT_MS),
        },
      );

      if (!response.ok) {
        throw new Error(`GitHub token exchange failed (${response.status})`);
      }

      const data = (await response.json()) as {
        access_token?: string;
        error?: string;
        error_description?: string;
      };

      if (!data.access_token) {
        throw new Error(
          data.error_description ??
            data.error ??
            "GitHub OAuth did not return an access_token",
        );
      }

      return data.access_token;
    },

    fetchInstallationsWithRepos,

    async fetchUserAndInstallations(accessToken: string): Promise<{
      user: GitHubOAuthUser;
      installations: GitHubUserInstallation[];
    }> {
      const headers = buildGitHubHeaders(accessToken);

      const [userRes, installations] = await Promise.all([
        fetch("https://api.github.com/user", {
          headers,
          signal: AbortSignal.timeout(GITHUB_API_TIMEOUT_MS),
        }),
        fetchInstallationsWithRepos(accessToken),
      ]);

      if (!userRes.ok) {
        throw new Error(`GitHub /user failed (${userRes.status})`);
      }

      const user = (await userRes.json()) as GitHubOAuthUser;

      return { user, installations };
    },
  };
}
