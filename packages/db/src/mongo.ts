import mongoose from "mongoose";

export interface HealthCheckResult {
  ok: boolean;
  error?: string;
}

const DEFAULT_MONGODB_URI = "mongodb://localhost:27017/ci_healer";

export async function connectMongo(
  uri: string = process.env.MONGODB_URI ?? DEFAULT_MONGODB_URI,
): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 1) {
    return mongoose;
  }

  return mongoose.connect(uri, {
    serverSelectionTimeoutMS: 5000,
  });
}

export async function disconnectMongo(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

export async function getMongoHealth(): Promise<HealthCheckResult> {
  try {
    if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
      return { ok: false, error: "MongoDB connection is not ready" };
    }

    await mongoose.connection.db.admin().ping();
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Unknown MongoDB error",
    };
  }
}
