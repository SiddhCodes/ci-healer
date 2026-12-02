import mongoose, { Schema, type HydratedDocument, type Model } from "mongoose";

export const DEFAULT_PROTECTED_PATHS: string[] = [
  ".env*",
  "package-lock.json",
  "pnpm-lock.yaml",
];

export interface IInstallationRepository {
  id: number;
  fullName: string;
  private: boolean;
}

export interface IInstallationSettings {
  autoDraftPr: boolean;
  protectedPaths: string[];
  allowedCategories: string[];
}

export interface IInstallation {
  installationId: number;
  accountLogin: string;
  accountType: "User" | "Organization";
  ownerGithubId?: string;
  ownerUserId?: mongoose.Types.ObjectId;
  repositorySelection: "all" | "selected";
  repositories: IInstallationRepository[];
  suspendedAt: Date | null;
  settings: IInstallationSettings;
  createdAt: Date;
  updatedAt: Date;
}

export type InstallationDocument = HydratedDocument<IInstallation>;

const installationRepositorySchema = new Schema<IInstallationRepository>(
  {
    id: { type: Number, required: true },
    fullName: { type: String, required: true },
    private: { type: Boolean, default: false, required: true },
  },
  { _id: false },
);

const installationSettingsSchema = new Schema<IInstallationSettings>(
  {
    autoDraftPr: { type: Boolean, default: true, required: true },
    protectedPaths: {
      type: [String],
      default: () => [...DEFAULT_PROTECTED_PATHS],
      required: true,
    },
    allowedCategories: {
      type: [String],
      default: () => [],
      required: true,
    },
  },
  { _id: false },
);

const installationSchema = new Schema<IInstallation>(
  {
    installationId: { type: Number, required: true, unique: true, index: true },
    accountLogin: { type: String, required: true, index: true },
    accountType: {
      type: String,
      enum: ["User", "Organization"],
      default: "Organization",
      required: true,
    },
    ownerGithubId: { type: String, index: true },
    ownerUserId: { type: Schema.Types.ObjectId, ref: "User", index: true },
    repositorySelection: {
      type: String,
      enum: ["all", "selected"],
      default: "selected",
      required: true,
    },
    repositories: {
      type: [installationRepositorySchema],
      default: () => [],
      required: true,
    },
    suspendedAt: { type: Date, default: null },
    settings: {
      type: installationSettingsSchema,
      default: () => ({
        autoDraftPr: true,
        protectedPaths: [...DEFAULT_PROTECTED_PATHS],
        allowedCategories: [],
      }),
      required: true,
    },
  },
  {
    timestamps: true,
  },
);

export const Installation: Model<IInstallation> =
  (mongoose.models.Installation as Model<IInstallation> | undefined) ??
  mongoose.model<IInstallation>("Installation", installationSchema);
