import {
  FailureCategoryEnum,
  type DiagnosisPatch,
  type FailureCategory,
} from "@ci-healer/shared";
import mongoose, { Schema, type HydratedDocument, type Model, type Types } from "mongoose";

export interface IDiagnosisReport {
  workflowRunRecordId: Types.ObjectId;
  installationId?: number;
  workflowRunId: number;
  runAttempt: number;
  repoFullName: string;
  failureCategory: FailureCategory;
  rootCauseTitle: string;
  rootCauseExplanation: string;
  confidenceScore: number;
  isAutoFixable: boolean;
  patches: DiagnosisPatch[];
  promptTokens?: number;
  candidatesTokens?: number;
  latencyMs?: number;
  commentId?: number;
  commentUrl?: string;
  draftPrNumber?: number;
  draftPrUrl?: string;
  draftPrBranch?: string;
  createdAt: Date;
  updatedAt: Date;
}

export type DiagnosisReportDocument = HydratedDocument<IDiagnosisReport>;

const diagnosisPatchSchema = new Schema<DiagnosisPatch>(
  {
    filePath: { type: String, required: true },
    originalSnippet: { type: String, required: true },
    replacementSnippet: { type: String, required: true },
    rationale: { type: String, required: true },
  },
  { _id: false },
);

const diagnosisReportSchema = new Schema<IDiagnosisReport>(
  {
    workflowRunRecordId: {
      type: Schema.Types.ObjectId,
      ref: "WorkflowRunRecord",
      required: true,
      index: true,
    },
    installationId: { type: Number, index: true },
    workflowRunId: { type: Number, required: true },
    runAttempt: { type: Number, required: true },
    repoFullName: { type: String, required: true, index: true },
    failureCategory: {
      type: String,
      enum: FailureCategoryEnum.options,
      required: true,
    },
    rootCauseTitle: { type: String, required: true },
    rootCauseExplanation: { type: String, required: true },
    confidenceScore: { type: Number, required: true, min: 0, max: 1 },
    isAutoFixable: { type: Boolean, required: true },
    patches: { type: [diagnosisPatchSchema], default: [] },
    promptTokens: { type: Number },
    candidatesTokens: { type: Number },
    latencyMs: { type: Number },
    commentId: { type: Number },
    commentUrl: { type: String },
    draftPrNumber: { type: Number },
    draftPrUrl: { type: String },
    draftPrBranch: { type: String },
  },
  {
    timestamps: true,
  },
);

diagnosisReportSchema.index(
  { repoFullName: 1, workflowRunId: 1, runAttempt: 1 },
  { unique: true },
);
diagnosisReportSchema.index({
  installationId: 1,
  failureCategory: 1,
  createdAt: -1,
});

export const DiagnosisReport: Model<IDiagnosisReport> =
  (mongoose.models.DiagnosisReport as Model<IDiagnosisReport> | undefined) ??
  mongoose.model<IDiagnosisReport>("DiagnosisReport", diagnosisReportSchema);
