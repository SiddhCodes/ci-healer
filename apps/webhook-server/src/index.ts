import {
  connectMongo,
  createRedisClient,
  disconnectMongo,
  getMongoHealth,
  getRedisHealth,
} from "@ci-healer/db";
import {
  CI_DIAGNOSIS_QUEUE_NAME,
  formatSafeLog,
  type CiDiagnosisJob,
} from "@ci-healer/shared";
import { Queue } from "bullmq";
import { createApp } from "./app.js";
import { createMongoAuthStore } from "./services/authStore.js";
import { createRedisEventStreamBroker } from "./services/eventsBroker.js";
import { createGitHubOAuthClient } from "./services/githubOAuth.js";
import { createMongoInstallationStore } from "./services/installationStore.js";
import { createMongoRunsStore } from "./services/runsStore.js";

const SHA_DEDUP_TTL_SECONDS = 600;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

async function main(): Promise<void> {
  const port = Number(process.env.PORT ?? 3000);
  const webhookSecret = requireEnv("GITHUB_WEBHOOK_SECRET");

  await connectMongo();
  const redisClient = createRedisClient();

  const queue = new Queue<CiDiagnosisJob>(CI_DIAGNOSIS_QUEUE_NAME, {
    connection: redisClient,
  });

  const eventsBroker = createRedisEventStreamBroker(redisClient);

  const app = createApp({
    webhookSecret,
    queue,
    checkRedisHealth: () => getRedisHealth(redisClient),
    checkMongoHealth: getMongoHealth,
    acquireShaDedup: async (repoFullName: string, headSha: string) => {
      const key = `dedup:sha:${repoFullName}:${headSha}`;
      const result = await redisClient.set(
        key,
        "1",
        "EX",
        SHA_DEDUP_TTL_SECONDS,
        "NX",
      );
      return result === "OK";
    },
    runsStore: createMongoRunsStore(),
    installationStore: createMongoInstallationStore(),
    authStore: createMongoAuthStore(),
    githubOAuth: createGitHubOAuthClient(),
    eventsBroker,
  });

  const server = app.listen(port, () => {
    console.log(formatSafeLog("info", "webhook_server.started", { port }));
  });

  const shutdown = async (signal: string): Promise<void> => {
    console.log(
      formatSafeLog("info", "webhook_server.shutting_down", { signal }),
    );

    await new Promise<void>((resolve, reject) => {
      server.close((err) => {
        if (err) reject(err);
        else resolve();
      });
    });

    await queue.close();
    await eventsBroker.close?.();
    await redisClient.quit();
    await disconnectMongo();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error) => {
  console.error(
    formatSafeLog("error", "webhook_server.fatal", {
      error: error instanceof Error ? error.message : String(error),
    }),
  );
  process.exit(1);
});
