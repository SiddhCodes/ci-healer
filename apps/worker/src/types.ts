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
import type {
  QuotaRedisClient,
  checkTenantPolicyAndQuota,
  consumeTenantQuota,
  rollbackTenantQuota,
} from "./services/quota.js";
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
  checkTenantPolicyAndQuota: typeof checkTenantPolicyAndQuota;
  consumeTenantQuota: typeof consumeTenantQuota;
  rollbackTenantQuota: typeof rollbackTenantQuota;
  fetchRepoConfig: typeof fetchRepoConfig;
  tokenCache?: InstallationTokenCache;
  quotaRedisClient?: QuotaRedisClient;
  publishEvent?: (channel: string, payload: string) => Promise<unknown>;
}
