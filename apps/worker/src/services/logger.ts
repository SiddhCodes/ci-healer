import { formatSafeLog } from "@ci-healer/shared";

export function logEvent(
  level: "info" | "warn" | "error",
  event: string,
  data: Record<string, unknown> = {},
): void {
  const payload = formatSafeLog(level, event, data);

  if (level === "error") {
    console.error(payload);
  } else {
    console.log(payload);
  }
}
