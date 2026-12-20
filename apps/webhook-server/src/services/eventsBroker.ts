import { formatSafeLog, getInstallationEventsChannel } from "@ci-healer/shared";
import type { Redis } from "@ci-healer/db";

export interface EventStreamBroker {
  subscribe(
    installationIds: number[],
    onMessage: (rawJson: string) => void,
  ): Promise<() => Promise<void>>;
  close?(): Promise<void>;
}

/**
 * Multiplexes Redis Pub/Sub installation channels across active SSE HTTP clients.
 * Uses a single dedicated duplicated Redis connection in subscriber mode so
 * hundreds of connected dashboards do not open hundreds of Redis connections.
 */
export function createRedisEventStreamBroker(
  baseRedisClient: Redis,
): EventStreamBroker {
  const subscriber = baseRedisClient.duplicate();
  const listenersByChannel = new Map<string, Set<(msg: string) => void>>();

  // Prevent unhandled EventEmitter errors on temporary Redis connection blips.
  subscriber.on("error", (err) => {
    console.error(
      formatSafeLog("error", "events_broker.redis_subscriber_error", {
        error: err.message,
      }),
    );
  });

  subscriber.on("message", (channel, message) => {
    const listeners = listenersByChannel.get(channel);
    if (!listeners) return;
    for (const listener of [...listeners]) {
      listener(message);
    }
  });

  return {
    async subscribe(
      installationIds: number[],
      onMessage: (rawJson: string) => void,
    ): Promise<() => Promise<void>> {
      const channels = [
        ...new Set(
          installationIds.map((id) => getInstallationEventsChannel(id)),
        ),
      ];

      const newlySubscribed: string[] = [];
      for (const channel of channels) {
        let listeners = listenersByChannel.get(channel);
        if (!listeners) {
          listeners = new Set();
          listenersByChannel.set(channel, listeners);
          newlySubscribed.push(channel);
        }
        listeners.add(onMessage);
      }

      if (newlySubscribed.length > 0) {
        await subscriber.subscribe(...newlySubscribed);
      }

      return async () => {
        const toUnsubscribe: string[] = [];
        for (const channel of channels) {
          const listeners = listenersByChannel.get(channel);
          if (!listeners) continue;
          listeners.delete(onMessage);
          if (listeners.size === 0) {
            listenersByChannel.delete(channel);
            toUnsubscribe.push(channel);
          }
        }

        if (toUnsubscribe.length > 0 && subscriber.status === "ready") {
          await subscriber.unsubscribe(...toUnsubscribe);
        }
      };
    },

    async close(): Promise<void> {
      listenersByChannel.clear();
      await subscriber.quit();
    },
  };
}
