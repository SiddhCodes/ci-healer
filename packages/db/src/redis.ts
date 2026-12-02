import { Redis, type RedisOptions } from "ioredis";
import type { HealthCheckResult } from "./mongo.js";

const DEFAULT_REDIS_URL = "redis://localhost:6379";

export function createRedisClient(
  url: string = process.env.REDIS_URL ?? DEFAULT_REDIS_URL,
  options: RedisOptions = {},
): Redis {
  return new Redis(url, {
    // BullMQ workers and queues expect maxRetriesPerRequest to be null on blocking connections.
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    ...options,
  });
}

export async function getRedisHealth(client: Redis): Promise<HealthCheckResult> {
  try {
    const response = await client.ping();
    if (response !== "PONG") {
      return { ok: false, error: `Unexpected PING response: ${response}` };
    }

    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Unknown Redis error",
    };
  }
}
