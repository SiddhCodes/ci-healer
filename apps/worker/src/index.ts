import http from "node:http";
import type { InstallationTokenCache } from "@ci-healer/core";
import {
  connectMongo,
  createRedisClient,
  disconnectMongo,
  resolveStaleDiagnosisRuns,
} from "@ci-healer/db";
import { CI_DIAGNOSIS_QUEUE_NAME, type CiDiagnosisJob } from "@ci-healer/shared";
import { Worker } from "bullmq";
import {
  defaultWorkerDependencies,
  processDiagnosisJob,
} from "./processors/diagnosis.processor.js";
import { logEvent } from "./services/logger.js";

async function main(): Promise<void> {
  await connectMongo();
  const staleResolvedCount = await resolveStaleDiagnosisRuns();
  if (staleResolvedCount > 0) {
    logEvent("warn", "worker.stale_runs_resolved", {
      count: staleResolvedCount,
    });
  }
  const redisClient = createRedisClient();

  const tokenCache: InstallationTokenCache = {
    get: (key) => redisClient.get(key),
    set: async (key, value, ttlSeconds) => {
      await redisClient.set(key, value, "EX", ttlSeconds);
    },
  };

  const worker = new Worker<CiDiagnosisJob>(
    CI_DIAGNOSIS_QUEUE_NAME,
    async (job) =>
      processDiagnosisJob(job, {
        ...defaultWorkerDependencies,
        tokenCache,
        quotaRedisClient: redisClient,
        publishEvent: (channel, payload) =>
          redisClient.publish(channel, payload),
      }),
    {
      connection: redisClient,
      concurrency: 3,
    },
  );

  worker.on("ready", () => {
    logEvent("info", "worker.ready", {
      queue: CI_DIAGNOSIS_QUEUE_NAME,
      concurrency: 3,
    });
  });

  worker.on("failed", (job, error) => {
    logEvent("error", "worker.job_failed_event", {
      jobId: job?.id,
      error: error.message,
    });
  });

  worker.on("error", (error) => {
    logEvent("error", "worker.error", {
      error: error.message,
    });
  });

  const port = Number(process.env.PORT) || 4001;
  const healthServer = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok", service: "ci-healer-worker" }));
  });

  healthServer.listen(port, () => {
    logEvent("info", "worker.health_listening", { port });
  });

  const shutdown = async (signal: string): Promise<void> => {
    logEvent("info", "worker.shutting_down", { signal });
    healthServer.close();
    await worker.close();
    await redisClient.quit();
    await disconnectMongo();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error) => {
  logEvent("error", "worker.fatal", {
    error: error instanceof Error ? error.message : String(error),
  });
  process.exit(1);
});
