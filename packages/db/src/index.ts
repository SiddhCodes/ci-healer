export { connectMongo, disconnectMongo, getMongoHealth } from "./mongo.js";
export type { HealthCheckResult } from "./mongo.js";

export { createRedisClient, getRedisHealth } from "./redis.js";
export type { Redis, RedisOptions } from "ioredis";
export { decryptSecret, encryptSecret } from "./crypto.js";

export { PLAN_MONTHLY_QUOTAS, User } from "./models/user.js";
export type { BaseUserPlan, IUser, UserDocument, UserPlan } from "./models/user.js";

export {
  DEFAULT_PROTECTED_PATHS,
  Installation,
} from "./models/installation.js";
export type {
  IInstallation,
  IInstallationRepository,
  IInstallationSettings,
  InstallationDocument,
} from "./models/installation.js";

export { DiagnosisRun, WorkflowRunRecord } from "./models/workflow-run-record.js";
export type {
  DiagnosisRunDocument,
  IDiagnosisRun,
  IWorkflowRunContextSummary,
  IWorkflowRunRecord,
  WorkflowRunRecordDocument,
  WorkflowRunStatus,
} from "./models/workflow-run-record.js";

export {
  STALE_RUN_ERROR_MESSAGE,
  STALE_RUN_TIMEOUT_MS,
  resolveStaleDiagnosisRuns,
} from "./repositories/runsRepository.js";

export { DiagnosisReport } from "./models/diagnosis-report.js";
export type {
  DiagnosisReportDocument,
  IDiagnosisReport,
} from "./models/diagnosis-report.js";
