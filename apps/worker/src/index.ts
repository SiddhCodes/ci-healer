import http from "node:http";
import type { InstallationTokenCache } from "@ci-healer/core";
import {
  connectMongo,
  createRedisClient,
  disconnectMongo,
  getRedisHealth,
  resolveStaleDiagnosisRuns,
} from "@ci-healer/db";
import { CI_DIAGNOSIS_QUEUE_NAME, type CiDiagnosisJob } from "@ci-healer/shared";
import { Worker } from "bullmq";
import {
  defaultWorkerDependencies,
  processDiagnosisJob,
} from "./processors/diagnosis.processor.js";
import { logEvent } from "./services/logger.js";

const STALE_CLEANUP_INTERVAL_MS = 60_000;

async function runStaleCleanupSweep(): Promise<void> {
  try {
    const staleResolvedCount = await resolveStaleDiagnosisRuns();
    if (staleResolvedCount > 0) {
      logEvent("warn", "worker.stale_runs_resolved", {
        count: staleResolvedCount,
      });
    }
  } catch (error) {
    logEvent("error", "worker.stale_cleanup_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

async function main(): Promise<void> {
  const startedAtMs = Date.now();
  await connectMongo();
  await runStaleCleanupSweep();
  const redisClient = createRedisClient();

  const staleCleanupTimer = setInterval(() => {
    void runStaleCleanupSweep();
  }, STALE_CLEANUP_INTERVAL_MS);
  staleCleanupTimer.unref();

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
    const maxAttempts = job?.opts?.attempts ?? 1;
    const attemptsMade = job?.attemptsMade ?? 0;
    const exhausted = attemptsMade >= maxAttempts;

    logEvent(
      "error",
      exhausted ? "worker.job_permanently_failed" : "worker.job_failed_event",
      {
        jobId: job?.id,
        runId: job?.data?.workflowRunId,
        repoFullName: job?.data?.repoFullName,
        attemptsMade,
        maxAttempts,
        failedReason: error.message,
      },
    );
  });

  worker.on("error", (error) => {
    logEvent("error", "worker.error", {
      error: error.message,
    });
  });

  // Render free Web Service requires an open HTTP port for health checks even on worker processes.
  const port = Number(process.env.PORT) || 4001;
  const healthServer = http.createServer(async (req, res) => {
    const pathname = (req.url ?? "/").split("?")[0];
    if (req.method === "GET" && pathname === "/health") {
      const redis = await getRedisHealth(redisClient);
      const healthy = redis.ok;
      res.writeHead(healthy ? 200 : 503, {
        "Content-Type": "application/json",
      });
      res.end(
        JSON.stringify({
          status: healthy ? "ok" : "degraded",
          service: "ci-healer-worker",
          uptimeSeconds: Math.floor((Date.now() - startedAtMs) / 1000),
          checks: { redis },
        }),
      );
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Not found" }));
  });

  healthServer.listen(port, () => {
    logEvent("info", "worker.health_listening", { port });
  });

  const shutdown = async (signal: string): Promise<void> => {
    logEvent("info", "worker.shutting_down", { signal });
    clearInterval(staleCleanupTimer);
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
