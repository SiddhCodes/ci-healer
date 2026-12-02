import type { RunListItemDto } from "@ci-healer/shared";
import { Activity } from "lucide-react";
import { useEventStream } from "../../hooks/useEventStream";

export function TelemetryCard({ latestRun }: { latestRun?: RunListItemDto }) {
  const { lastEventMessage, statusDotClass, statusLabel, statusPillClass } =
    useEventStream();

  const message =
    lastEventMessage ??
    (latestRun
      ? `${latestRun.repoFullName} #${latestRun.workflowRunId} · ${
          latestRun.rootCauseTitle ?? latestRun.status
        }`
      : "Listening for GitHub Actions webhook_run failures and worker stage updates.");

  return (
    <div className="rounded-[8px] border border-[#ebebeb] bg-[#ffffff] p-4">
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-2 text-[14px] font-semibold text-[#171717]">
          <Activity className="h-4 w-4 text-[#0070f3]" />
          Live SSE Telemetry
        </span>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[12px] font-medium ${statusPillClass}`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${statusDotClass}`} />
          {statusLabel}
        </span>
      </div>

      <div className="mt-3 rounded-[6px] border border-[#ebebeb] bg-[#fafafa] p-3">
        <p className="text-[11px] font-medium uppercase tracking-[0.04em] text-[#8f8f8f]">
          Latest Stream Event
        </p>
        <p className="mt-1 text-[13px] leading-[19px] text-[#171717]">
          {message}
        </p>
      </div>
    </div>
  );
}
