import { createAppAuth } from "@octokit/auth-app";
import { Octokit } from "@octokit/rest";
import AdmZip from "adm-zip";

export interface GitHubAppConfig {
  appId?: string;
  privateKey?: string;
}

export const INSTALLATION_TOKEN_TTL_SECONDS = 3000;

export interface InstallationTokenCache {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
}

export interface FailedJobLog {
  jobId: number;
  jobName: string;
  failedSteps: string[];
  rawLog: string;
}

export interface ChangedFileDiff {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  changes: number;
  patch?: string;
}

export interface CommitAndPrContext {
  commitSha: string;
  commitMessage: string;
  commitFiles: ChangedFileDiff[];
  prNumber: number | null;
  prFiles: ChangedFileDiff[];
}

/** Normalizes escaped `\n` sequences commonly found in env-stored PEM private keys. */
export function normalizePrivateKey(privateKey: string): string {
  return privateKey.replace(/\\n/g, "\n").trim();
}

function resolveGitHubAppConfig(config: GitHubAppConfig = {}): {
  appId: string;
  privateKey: string;
} {
  const appId = config.appId ?? process.env.GITHUB_APP_ID;
  const rawPrivateKey = config.privateKey ?? process.env.GITHUB_PRIVATE_KEY;

  if (!appId) {
    throw new Error("Missing required GITHUB_APP_ID configuration");
  }
  if (!rawPrivateKey) {
    throw new Error("Missing required GITHUB_PRIVATE_KEY configuration");
  }

  return {
    appId,
    privateKey: normalizePrivateKey(rawPrivateKey),
  };
}

/** Creates an Octokit client authenticated as the GitHub App itself (JWT). */
export function createAppOctokit(config: GitHubAppConfig = {}): Octokit {
  const { appId, privateKey } = resolveGitHubAppConfig(config);

  return new Octokit({
    authStrategy: createAppAuth,
    auth: { appId, privateKey },
  });
}

/** Creates an Octokit client authenticated for a specific GitHub App installation. */
export function createInstallationOctokit(
  installationId: number,
  config: GitHubAppConfig = {},
): Octokit {
  const { appId, privateKey } = resolveGitHubAppConfig(config);

  return new Octokit({
    authStrategy: createAppAuth,
    auth: { appId, privateKey, installationId },
  });
}

/**
 * Creates an installation-scoped Octokit backed by Redis token caching (50-min TTL
 * vs GitHub's 60-min expiration) so worker jobs avoid redundant JWT exchanges.
 */
export async function createCachedInstallationOctokit(
  installationId: number,
  tokenCache?: InstallationTokenCache,
  config: GitHubAppConfig = {},
): Promise<Octokit> {
  if (!tokenCache) {
    return createInstallationOctokit(installationId, config);
  }

  const cacheKey = `gh:inst_token:${installationId}`;
  const cachedToken = await tokenCache.get(cacheKey);
  if (cachedToken) {
    return new Octokit({ auth: cachedToken });
  }

  const { appId, privateKey } = resolveGitHubAppConfig(config);
  const auth = createAppAuth({
    appId,
    privateKey,
    installationId,
  });

  const installationAuth = await auth({ type: "installation" });
  await tokenCache.set(
    cacheKey,
    installationAuth.token,
    INSTALLATION_TOKEN_TTL_SECONDS,
  );

  return new Octokit({ auth: installationAuth.token });
}

function decodeLogPayload(data: unknown): string {
  if (typeof data === "string") {
    return data;
  }

  let buffer: Buffer;
  if (Buffer.isBuffer(data)) {
    buffer = data;
  } else if (data instanceof ArrayBuffer) {
    buffer = Buffer.from(data);
  } else if (ArrayBuffer.isView(data)) {
    buffer = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  } else {
    return String(data ?? "");
  }

  // GitHub Actions log endpoints can return a PK-zipped payload when buffered.
  if (buffer.length >= 2 && buffer[0] === 0x50 && buffer[1] === 0x4b) {
    const zip = new AdmZip(buffer);
    return zip
      .getEntries()
      .filter((entry) => !entry.isDirectory)
      .map((entry) => entry.getData().toString("utf8"))
      .join("\n");
  }

  return buffer.toString("utf8");
}

export async function fetchFailedJobLogs(
  octokit: Octokit,
  owner: string,
  repo: string,
  runId: number,
): Promise<FailedJobLog[]> {
  const jobs =
    typeof octokit.paginate === "function"
      ? await octokit.paginate(octokit.actions.listJobsForWorkflowRun, {
          owner,
          repo,
          run_id: runId,
          per_page: 100,
        })
      : (
          await octokit.actions.listJobsForWorkflowRun({
            owner,
            repo,
            run_id: runId,
            per_page: 100,
          })
        ).data.jobs;

  const failedJobs = jobs.filter((job) => job.conclusion === "failure");

  const results: FailedJobLog[] = [];
  for (const job of failedJobs) {
    const failedSteps = (job.steps ?? [])
      .filter((step) => step.conclusion === "failure")
      .map((step) => step.name);

    const logResponse = await octokit.actions.downloadJobLogsForWorkflowRun({
      owner,
      repo,
      job_id: job.id,
    });

    results.push({
      jobId: job.id,
      jobName: job.name,
      failedSteps,
      rawLog: decodeLogPayload(logResponse.data),
    });
  }

  return results;
}

export async function fetchCommitAndPrContext(
  octokit: Octokit,
  owner: string,
  repo: string,
  headSha: string,
  prNumber: number | null,
): Promise<CommitAndPrContext> {
  const commitResponse = await octokit.repos.getCommit({
    owner,
    repo,
    ref: headSha,
  });

  const commitFiles: ChangedFileDiff[] = (commitResponse.data.files ?? []).map(
    (file) => ({
      filename: file.filename,
      status: file.status ?? "modified",
      additions: file.additions ?? 0,
      deletions: file.deletions ?? 0,
      changes: file.changes ?? 0,
      patch: file.patch,
    }),
  );

  let prFiles: ChangedFileDiff[] = [];
  if (prNumber !== null) {
    const rawPrFiles =
      typeof octokit.paginate === "function"
        ? await octokit.paginate(octokit.pulls.listFiles, {
            owner,
            repo,
            pull_number: prNumber,
            per_page: 100,
          })
        : (
            await octokit.pulls.listFiles({
              owner,
              repo,
              pull_number: prNumber,
              per_page: 100,
            })
          ).data;

    prFiles = rawPrFiles.map((file) => ({
      filename: file.filename,
      status: file.status,
      additions: file.additions,
      deletions: file.deletions,
      changes: file.changes,
      patch: file.patch,
    }));
  }

  return {
    commitSha: commitResponse.data.sha,
    commitMessage: commitResponse.data.commit.message,
    commitFiles,
    prNumber,
    prFiles,
  };
}
