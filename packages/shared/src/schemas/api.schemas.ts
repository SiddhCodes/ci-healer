import { z } from "zod";
import {
  FailureCategoryEnum,
  type DiagnosisPatch,
  type FailureCategory,
} from "./diagnosis.schemas.js";

export const InstallationSettingsUpdateSchema = z
  .object({
    autoDraftPr: z.boolean().optional(),
    protectedPaths: z.array(z.string().min(1)).optional(),
    allowedCategories: z.array(FailureCategoryEnum).optional(),
  })
  .refine(
    (data) =>
      data.autoDraftPr !== undefined ||
      data.protectedPaths !== undefined ||
      data.allowedCategories !== undefined,
    { message: "At least one setting field must be provided" },
  );

export type InstallationSettingsUpdate = z.infer<
  typeof InstallationSettingsUpdateSchema
>;

export interface RunListItemDto {
  id: string;
  repoFullName: string;
  workflowRunId: number;
  workflowName: string;
  runAttempt: number;
  headSha: string;
  headBranch: string;
  prNumber: number | null;
  htmlUrl: string;
  status: "queued" | "processing" | "completed" | "pr_opened" | "failed";
  failureCategory: FailureCategory | null;
  rootCauseTitle: string | null;
  confidenceScore: number | null;
  isAutoFixable: boolean | null;
  latencyMs: number | null;
  draftPrNumber: number | null;
  draftPrUrl: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface RunDetailDto extends RunListItemDto {
  errorMessage: string | null;
  diagnosis: {
    failureCategory: FailureCategory;
    rootCauseTitle: string;
    rootCauseExplanation: string;
    confidenceScore: number;
    isAutoFixable: boolean;
    patches: DiagnosisPatch[];
    promptTokens: number | null;
    candidatesTokens: number | null;
    latencyMs: number | null;
    commentId: number | null;
    commentUrl: string | null;
    draftPrNumber: number | null;
    draftPrUrl: string | null;
    draftPrBranch: string | null;
  } | null;
  contextSummary: {
    failedJobCount: number;
    failedJobs: {
      jobId: number;
      jobName: string;
      failedSteps: string[];
      sanitizedLogLineCount: number;
      sanitizedLogPreview: string;
    }[];
    referencedFiles: {
      filePath: string;
      targetLine: number;
      startLine: number;
      endLine: number;
      snippet: string;
    }[];
    commitSha: string;
    commitMessage: string;
    changedFiles: string[];
  } | null;
}

export interface DashboardStatsDto {
  totalRunsAnalyzed: number;
  meanLatencyMs: number;
  autoFixPrsOpened: number;
  topFailureCategory: {
    category: FailureCategory;
    count: number;
  } | null;
  failureCategoryBreakdown: {
    category: FailureCategory;
    count: number;
  }[];
}

export interface InstallationDto {
  installationId: number;
  accountLogin: string;
  accountType: "User" | "Organization";
  ownerGithubId: string | null;
  repositorySelection: "all" | "selected";
  repositories: {
    id: number;
    fullName: string;
    private: boolean;
  }[];
  suspendedAt: string | null;
  settings: {
    autoDraftPr: boolean;
    protectedPaths: string[];
    allowedCategories: string[];
  };
}

export interface PaginatedRunsResponseDto {
  runs: RunListItemDto[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  stats: DashboardStatsDto;
}

export interface UserProfileDto {
  id: string;
  githubId: string;
  username: string;
  email: string | null;
  avatarUrl: string | null;
  plan: "free" | "byok" | "pro";
  hasCustomKey: boolean;
  monthlyHealsUsed: number;
  monthlyQuotaLimit: number | null;
  quotaResetAt: string;
}

export interface AuthMeResponseDto {
  user: UserProfileDto;
  installations: InstallationDto[];
}
