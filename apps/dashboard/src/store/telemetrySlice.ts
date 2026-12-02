import type { DiagnosisStreamEvent } from "@ci-healer/shared";
import { createSlice, type PayloadAction } from "@reduxjs/toolkit";

export type SseConnectionState = "connecting" | "connected" | "reconnecting";

export interface TelemetryState {
  sseStatus: SseConnectionState;
  lastConnectedAt: string | null;
  lastEvent: DiagnosisStreamEvent | null;
  lastEventMessage: string | null;
}

const initialState: TelemetryState = {
  sseStatus: "connecting",
  lastConnectedAt: null,
  lastEvent: null,
  lastEventMessage: null,
};

function formatEventSummary(event: DiagnosisStreamEvent): string {
  const stageLabel = event.stage.replace(/_/g, " ");
  const title = event.rootCauseTitle
    ? ` — ${event.rootCauseTitle}`
    : event.draftPrNumber
      ? ` — PR #${event.draftPrNumber}`
      : "";
  return `${event.repoFullName} #${event.workflowRunId}: ${stageLabel}${title}`;
}

export const telemetrySlice = createSlice({
  name: "telemetry",
  initialState,
  reducers: {
    sseConnected(state) {
      state.sseStatus = "connected";
      state.lastConnectedAt = new Date().toISOString();
    },
    sseReconnecting(state) {
      state.sseStatus = "reconnecting";
    },
    sseEventReceived(state, action: PayloadAction<DiagnosisStreamEvent>) {
      state.sseStatus = "connected";
      state.lastEvent = action.payload;
      state.lastEventMessage = formatEventSummary(action.payload);
    },
  },
});

export const { sseConnected, sseReconnecting, sseEventReceived } =
  telemetrySlice.actions;
