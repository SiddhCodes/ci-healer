import mongoose, { Schema, type HydratedDocument, type Model } from "mongoose";

export type UserPlan = "free" | "byok" | "pro";
export type BaseUserPlan = Exclude<UserPlan, "byok">;

/** Monthly diagnosis run limits per billing tier. */
export const PLAN_MONTHLY_QUOTAS: Record<UserPlan, number> = {
  free: 20,
  byok: Number.POSITIVE_INFINITY,
  pro: 500,
};

export interface IUser {
  githubId: string;
  username: string;
  email?: string;
  avatarUrl?: string;
  encryptedGithubToken?: string;
  encryptedGeminiKey?: string;
  hasCustomKey: boolean;
  plan: UserPlan;
  /** Stores the user's pre-BYOK tier ("free" | "pro") so removing BYOK restores it accurately. */
  previousPlan?: BaseUserPlan;
  monthlyHealsUsed: number;
  quotaResetAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type UserDocument = HydratedDocument<IUser>;

/** Returns the first day of the next UTC month for monthly quota resets. */
function defaultQuotaResetDate(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

const userSchema = new Schema<IUser>(
  {
    githubId: { type: String, required: true, unique: true, index: true },
    username: { type: String, required: true },
    email: { type: String },
    avatarUrl: { type: String },
    encryptedGithubToken: { type: String },
    encryptedGeminiKey: { type: String },
    hasCustomKey: { type: Boolean, default: false, required: true },
    plan: {
      type: String,
      enum: ["free", "byok", "pro"],
      default: "free",
      required: true,
    },
    previousPlan: {
      type: String,
      enum: ["free", "pro"],
    },
    monthlyHealsUsed: { type: Number, default: 0, required: true, min: 0 },
    quotaResetAt: {
      type: Date,
      default: defaultQuotaResetDate,
      required: true,
    },
  },
  {
    timestamps: true,
  },
);

export const User: Model<IUser> =
  (mongoose.models.User as Model<IUser> | undefined) ??
  mongoose.model<IUser>("User", userSchema);
