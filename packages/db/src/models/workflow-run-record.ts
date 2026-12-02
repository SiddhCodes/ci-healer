import mongoose, { Schema, type HydratedDocument, type Model } from "mongoose";

export type WorkflowRunStatus =
  | "queued"
  | "processing"
  | "completed"
  | "pr_opened"
  | "failed";

export interface IWorkflowRunContextSummary {
  failedJobCount: number;
  failedJobs: {
    jobId: number;
    jobName: string;
    failedSteps: string[];
    sanitizedLogLineCount: number;
    sanitizedLogPreview: string;
  }[];
  extractedLocations: {
    filePath: string;
    line: number;
    column?: number;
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
  changedFilesCount: number;
  changedFiles: string[];
  prFilesCount: number;
}

export interface IWorkflowRunRecord {
  installationId: number;
  ownerLogin?: string;
  repoOwner: string;
  repoName: string;
  repoFullName: string;
  workflowRunId: number;
  workflowName: string;
  runAttempt: number;
  headSha: string;
  headBranch: string;
  prNumber: number | null;
  htmlUrl: string;
  status: WorkflowRunStatus;
  jobId?: string;
  contextSummary?: IWorkflowRunContextSummary;
  errorMessage: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type WorkflowRunRecordDocument = HydratedDocument<IWorkflowRunRecord>;

const workflowRunRecordSchema = new Schema<IWorkflowRunRecord>(
  {
    installationId: { type: Number, required: true, index: true },
    ownerLogin: { type: String, index: true },
    repoOwner: { type: String, required: true },
    repoName: { type: String, required: true },
    repoFullName: { type: String, required: true, index: true },
    workflowRunId: { type: Number, required: true },
    workflowName: { type: String, required: true },
    runAttempt: { type: Number, required: true, default: 1 },
    headSha: { type: String, required: true },
    headBranch: { type: String, default: "" },
    prNumber: { type: Number, default: null },
    htmlUrl: { type: String, required: true },
    status: {
      type: String,
      enum: ["queued", "processing", "completed", "pr_opened", "failed"],
      default: "queued",
      required: true,
      index: true,
    },
    jobId: { type: String },
    contextSummary: { type: Schema.Types.Mixed },
    errorMessage: { type: String, default: null },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
  },
  {
    timestamps: true,
  },
);

workflowRunRecordSchema.index(
  { repoFullName: 1, workflowRunId: 1, runAttempt: 1 },
  { unique: true },
);
workflowRunRecordSchema.index({ installationId: 1, createdAt: -1 });
workflowRunRecordSchema.index({ repoFullName: 1, headSha: 1 });

export const WorkflowRunRecord: Model<IWorkflowRunRecord> =
  (mongoose.models.WorkflowRunRecord as Model<IWorkflowRunRecord> | undefined) ??
  mongoose.model<IWorkflowRunRecord>("WorkflowRunRecord", workflowRunRecordSchema);

export const DiagnosisRun = WorkflowRunRecord;
export type IDiagnosisRun = IWorkflowRunRecord;
export type DiagnosisRunDocument = WorkflowRunRecordDocument;
