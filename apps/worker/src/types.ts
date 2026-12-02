import type {
  InstallationTokenCache,
  createCachedInstallationOctokit,
  createFixPr,
  diagnoseFailure,
  extractStackLocations,
  fetchCommitAndPrContext,
  fetchFailedJobLogs,
  fetchReferencedFiles,
  postDiagnosisComment,
  sanitizeLogs,
} from "@ci-healer/core";
import type { QuotaRedisClient, resolveTenantPolicyAndQuota } from "./services/quota.js";
import type { fetchRepoConfig } from "./services/repoConfig.js";

export type InstallationOctokit = Awaited<
  ReturnType<typeof createCachedInstallationOctokit>
>;

export interface WorkerDependencies {
  createCachedInstallationOctokit: typeof createCachedInstallationOctokit;
  fetchFailedJobLogs: typeof fetchFailedJobLogs;
  sanitizeLogs: typeof sanitizeLogs;
  extractStackLocations: typeof extractStackLocations;
  fetchReferencedFiles: typeof fetchReferencedFiles;
  fetchCommitAndPrContext: typeof fetchCommitAndPrContext;
  diagnoseFailure: typeof diagnoseFailure;
  postDiagnosisComment: typeof postDiagnosisComment;
  createFixPr: typeof createFixPr;
  resolveTenantPolicyAndQuota: typeof resolveTenantPolicyAndQuota;
  fetchRepoConfig: typeof fetchRepoConfig;
  tokenCache?: InstallationTokenCache;
  quotaRedisClient?: QuotaRedisClient;
  publishEvent?: (channel: string, payload: string) => Promise<unknown>;
}
