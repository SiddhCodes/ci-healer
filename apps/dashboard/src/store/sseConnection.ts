import type { DiagnosisStreamEvent } from "@ci-healer/shared";
import { API_BASE_URL } from "./baseApi";
import {
  sseConnected,
  sseEventReceived,
  sseReconnecting,
} from "./telemetrySlice";

export type DiagnosisEventListener = (event: DiagnosisStreamEvent) => void;

export type TelemetryAction =
  | ReturnType<typeof sseConnected>
  | ReturnType<typeof sseReconnecting>
  | ReturnType<typeof sseEventReceived>;

export type TelemetryDispatch = (action: TelemetryAction) => unknown;

type ConnectionState = "connecting" | "connected" | "reconnecting";

const listeners = new Set<DiagnosisEventListener>();
let eventSource: EventSource | null = null;
let connectionState: ConnectionState = "connecting";
let activeDispatch: TelemetryDispatch | null = null;

function closeActiveEventSource(): void {
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
  connectionState = "connecting";
  activeDispatch = null;
}

function openSharedEventSource(): void {
  const source = new EventSource(`${API_BASE_URL}/api/events/stream`, {
    withCredentials: true,
  });

  const handleConnected = () => {
    if (connectionState !== "connected") {
      connectionState = "connected";
      activeDispatch?.(sseConnected());
    }
  };

  const handleError = () => {
    if (connectionState !== "reconnecting") {
      connectionState = "reconnecting";
      activeDispatch?.(sseReconnecting());
    }
  };

  const handleDiagnosisStatus = (event: MessageEvent<string>) => {
    try {
      const payload = JSON.parse(event.data) as DiagnosisStreamEvent;
      if (payload.type !== "diagnosis.status") return;

      connectionState = "connected";
      activeDispatch?.(sseEventReceived(payload));

      for (const listener of [...listeners]) {
        listener(payload);
      }
    } catch {
      // Ignore malformed SSE event payloads.
    }
  };

  source.addEventListener("open", handleConnected);
  source.addEventListener("connected", handleConnected);
  source.addEventListener("error", handleError);
  source.addEventListener(
    "diagnosis.status",
    handleDiagnosisStatus as EventListener,
  );

  eventSource = source;
}

/**
 * Subscribes a listener to the shared singleton `EventSource` (`/api/events/stream`).
 * Uses reference counting so multiple mounted RTK Query cache entries share one
 * HTTP SSE connection, closing it only when the last subscriber unmounts.
 */
export function subscribeToDiagnosisEvents(
  listener: DiagnosisEventListener,
  dispatch: TelemetryDispatch,
): () => void {
  if (
    typeof window === "undefined" ||
    typeof EventSource === "undefined"
  ) {
    return () => {};
  }

  activeDispatch = dispatch;
  const wasEmpty = listeners.size === 0;
  listeners.add(listener);

  if (wasEmpty || !eventSource) {
    connectionState = "connecting";
    openSharedEventSource();
  } else if (connectionState === "connected") {
    dispatch(sseConnected());
  } else if (connectionState === "reconnecting") {
    dispatch(sseReconnecting());
  }

  let active = true;
  return () => {
    if (!active) return;
    active = false;

    listeners.delete(listener);
    if (listeners.size === 0) {
      closeActiveEventSource();
    }
  };
}

export function resetSseConnectionForTest(): void {
  listeners.clear();
  closeActiveEventSource();
}
