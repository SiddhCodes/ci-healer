import type { Request, Response } from "express";
import type { z } from "zod";

export function parseWithSchema<Output>(
  schema: z.ZodType<Output, z.ZodTypeDef, unknown>,
  payload: unknown,
  res: Response,
  errorMessage: string,
): Output | null {
  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    res.status(400).json({
      error: errorMessage,
      issues: parsed.error.issues,
    });
    return null;
  }
  return parsed.data;
}

export function getSingleHeader(req: Request, name: string): string | undefined {
  const value = req.header(name);
  return typeof value === "string" ? value : undefined;
}
