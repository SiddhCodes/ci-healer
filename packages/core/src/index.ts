export {
  DEFAULT_GEMINI_MODEL,
  DIAGNOSIS_RESPONSE_SCHEMA,
  DIAGNOSIS_SYSTEM_INSTRUCTION,
  buildDiagnosisPrompt,
  diagnoseFailure,
  validateGeminiApiKey,
} from "./ai/diagnoseFailure.js";
export type {
  DiagnoseFailureInput,
  DiagnoseFailureOptions,
  DiagnoseFailureOutput,
  GeminiClientLike,
} from "./ai/diagnoseFailure.js";

export {
  INSTALLATION_TOKEN_TTL_SECONDS,
  createAppOctokit,
  createCachedInstallationOctokit,
  createInstallationOctokit,
  fetchCommitAndPrContext,
  fetchFailedJobLogs,
  normalizePrivateKey,
} from "./github/client.js";
export type {
  ChangedFileDiff,
  CommitAndPrContext,
  FailedJobLog,
  GitHubAppConfig,
  InstallationTokenCache,
} from "./github/client.js";

export {
  AUTO_FIX_CONFIDENCE_THRESHOLD,
  applyUniquePatch,
  createFixPr,
} from "./github/createFixPr.js";
export type {
  CreateFixPrParams,
  CreateFixPrResult,
} from "./github/createFixPr.js";

export {
  buildDiagnosisCommentMarker,
  formatDiagnosisComment,
  postDiagnosisComment,
} from "./github/postComment.js";
export type {
  FormatDiagnosisCommentInput,
  PostDiagnosisCommentParams,
  PostDiagnosisCommentResult,
} from "./github/postComment.js";

export {
  DEFAULT_MAX_LOG_LINES,
  sanitizeLog,
  sanitizeLogs,
  stripAnsiAndTimestamp,
} from "./parser/logSanitizer.js";
export type {
  SanitizedJobLog,
  SanitizedLogResult,
  SanitizeLogOptions,
} from "./parser/logSanitizer.js";

export {
  extractStackLocations,
  fetchReferencedFiles,
  normalizeRepoFilePath,
  sliceLinesWithContext,
} from "./parser/stackExtractor.js";
export type {
  ReferencedFileSnippet,
  StackLocation,
} from "./parser/stackExtractor.js";
