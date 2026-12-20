import { z } from "zod";

/** BullMQ queue name shared by webhook-server (producer) and worker (consumer). */
export const CI_DIAGNOSIS_QUEUE_NAME = "ci-diagnosis" as const;

/** Normalized failure taxonomy used for Gemini classification, guardrails, and analytics. */
export const FailureCategoryEnum = z.enum([
  "type_error",
  "test_assertion",
  "build_error",
  "lint_error",
  "dependency_or_env",
  "flaky_or_infra",
]);

export type FailureCategory = z.infer<typeof FailureCategoryEnum>;

/** Payload enqueued into BullMQ when a GitHub Actions `workflow_run` fails. */
export const CiDiagnosisJobSchema = z.object({
  installationId: z.number().int().positive(),
  repoOwner: z.string().min(1),
  repoName: z.string().min(1),
  repoFullName: z.string().min(1),
  workflowRunId: z.number().int().positive(),
  workflowName: z.string().min(1),
  runAttempt: z.number().int().positive(),
  headSha: z.string().min(1),
  headBranch: z.string(),
  prNumber: z.number().int().positive().nullable(),
  htmlUrl: z.string().url(),
});

export type CiDiagnosisJob = z.infer<typeof CiDiagnosisJobSchema>;

/** Exact substring replacement suggested by Gemini for a single source file. */
export const DiagnosisPatchSchema = z.object({
  filePath: z.string().min(1),
  originalSnippet: z.string(),
  replacementSnippet: z.string(),
  rationale: z.string().min(1),
});

export type DiagnosisPatch = z.infer<typeof DiagnosisPatchSchema>;

/** Structured Gemini diagnosis output validated against JSON schema constraints. */
export const DiagnosisResultSchema = z.object({
  failureCategory: FailureCategoryEnum,
  rootCauseTitle: z.string().min(1).max(100),
  rootCauseExplanation: z.string().min(1),
  confidenceScore: z.number().min(0).max(1),
  isAutoFixable: z.boolean(),
  patches: z.array(DiagnosisPatchSchema).max(3),
});

export type DiagnosisResult = z.infer<typeof DiagnosisResultSchema>;

/** Optional per-repository `.ci-healer.yml` configuration read at `headSha`. */
export const RepoCiHealerConfigSchema = z.object({
  enabled: z.boolean().default(true),
  branches: z.array(z.string().min(1)).default([]),
  ignorePaths: z.array(z.string().min(1)).default([]),
  draftPr: z.boolean().default(true),
  maxFilesPerPatch: z.number().int().min(1).max(3).default(3),
});

export type RepoCiHealerConfig = z.infer<typeof RepoCiHealerConfigSchema>;

/** Lifecycle stages streamed from worker -> Redis Pub/Sub -> SSE -> dashboard. */
export const DiagnosisStreamStageSchema = z.enum([
  "queued",
  "processing",
  "diagnosed",
  "pr_opened",
  "completed",
  "failed",
]);

export type DiagnosisStreamStage = z.infer<typeof DiagnosisStreamStageSchema>;

/** Returns the tenant-scoped Redis Pub/Sub channel for a GitHub App installation. */
export function getInstallationEventsChannel(installationId: number): string {
  return `ci-healer:events:${installationId}`;
}

export interface DiagnosisStreamEvent {
  type: "diagnosis.status";
  runRecordId: string;
  installationId: number;
  repoFullName: string;
  workflowRunId: number;
  workflowName: string;
  runAttempt: number;
  headSha: string;
  headBranch: string;
  prNumber: number | null;
  htmlUrl: string;
  stage: DiagnosisStreamStage;
  status: "queued" | "processing" | "completed" | "pr_opened" | "failed";
  failureCategory?: FailureCategory;
  rootCauseTitle?: string;
  confidenceScore?: number;
  isAutoFixable?: boolean;
  latencyMs?: number;
  draftPrNumber?: number;
  draftPrUrl?: string;
  timestamp: string;
}
