import { formatSafeLog } from "@ci-healer/shared";
import type { NextFunction, Request, Response } from "express";

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const message = err instanceof Error ? err.message : "Internal server error";
  console.error(
    formatSafeLog("error", "webhook_server.unhandled_error", { error: message }),
  );

  if (res.headersSent) {
    return;
  }

  res.status(500).json({
    error: "Internal server error",
  });
}
