import type { HealthCheckResult } from "@ci-healer/db";
import type { CiDiagnosisJob } from "@ci-healer/shared";
import type { JobsOptions } from "bullmq";
import type { AuthResolver } from "./middleware/requireAuth.js";
import type { AuthStore } from "./services/authStore.js";
import type { EventStreamBroker } from "./services/eventsBroker.js";
import type { GitHubOAuthClient } from "./services/githubOAuth.js";
import type { InstallationStore } from "./services/installationStore.js";
import type { RunsStore } from "./services/runsStore.js";

export interface DiagnosisQueue {
  add(
    name: string,
    data: CiDiagnosisJob,
    options?: JobsOptions,
  ): Promise<unknown>;
}

export interface WebhookAppDependencies {
  webhookSecret: string;
  queue: DiagnosisQueue;
  checkRedisHealth: () => Promise<HealthCheckResult>;
  checkMongoHealth: () => Promise<HealthCheckResult>;
  acquireShaDedup?: (repoFullName: string, headSha: string) => Promise<boolean>;
  runsStore?: RunsStore;
  installationStore?: InstallationStore;
  authResolver?: AuthResolver;
  authStore?: AuthStore;
  githubOAuth?: GitHubOAuthClient;
  validateGeminiKey?: (apiKey: string) => Promise<void>;
  eventsBroker?: EventStreamBroker;
  frontendUrl?: string;
  rateLimitConfig?: {
    authMax?: number;
    webhookMax?: number;
  };
}
