import { useSelector } from "react-redux";
import type { RootState } from "../store/store";

export function useEventStream() {
  const telemetry = useSelector((state: RootState) => state.telemetry);

  const isConnected = telemetry.sseStatus === "connected";
  const statusDotClass = isConnected
    ? "bg-[#0070f3]"
    : telemetry.sseStatus === "reconnecting"
      ? "bg-[#f59e0b] animate-pulse"
      : "bg-[#8f8f8f]";

  const statusPillClass = isConnected
    ? "border-[#bfdbfe] bg-[#eff6ff] text-[#0070f3]"
    : "border-[#fde68a] bg-[#fffbeb] text-[#b45309]";

  const statusLabel = isConnected ? "Connected" : "Reconnecting";

  return {
    ...telemetry,
    isConnected,
    statusDotClass,
    statusPillClass,
    statusLabel,
  };
}
