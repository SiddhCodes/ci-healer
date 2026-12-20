// Matches GitHub tokens (ghs_, gho_, ghp_, ghu_, ghr_), JWTs, and Google Gemini API keys.
const GITHUB_TOKEN_REGEX = /\b(?:ghs|gho|ghp|ghu|ghr)_[A-Za-z0-9_]{8,}\b/g;
const JWT_REGEX =
  /\beyJ[A-Za-z0-9_-]{4,}\.eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\b/g;
const GEMINI_KEY_REGEX = /\bAIza[0-9A-Za-z_-]{20,}\b/g;

// Object keys whose values are always masked regardless of value format.
const SENSITIVE_KEY_REGEX =
  /^(?:token|accessToken|refreshToken|apiKey|geminiApiKey|encryptedGeminiKey|privateKey|authorization|cookie|secret|jwt|password)$/i;

/** Scrubs recognizable API keys, GitHub tokens, and JWTs from an arbitrary log string. */
export function redactString(input: string): string {
  return input
    .replace(GITHUB_TOKEN_REGEX, "[REDACTED_GITHUB_TOKEN]")
    .replace(JWT_REGEX, "[REDACTED_JWT]")
    .replace(GEMINI_KEY_REGEX, "[REDACTED_GEMINI_KEY]");
}

/** Recursively masks sensitive keys and token patterns in structured log metadata. */
export function redactLogValue(
  value: unknown,
  seen: WeakSet<object> = new WeakSet(),
): unknown {
  if (typeof value === "string") {
    return redactString(value);
  }

  if (
    value === null ||
    value === undefined ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message),
    };
  }

  if (Array.isArray(value)) {
    if (seen.has(value)) return "[Circular]";
    seen.add(value);
    return value.map((item) => redactLogValue(item, seen));
  }

  if (typeof value === "object") {
    if (seen.has(value)) return "[Circular]";
    seen.add(value);

    const output: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      if (SENSITIVE_KEY_REGEX.test(key) && val !== undefined && val !== null) {
        output[key] = "[REDACTED]";
      } else {
        output[key] = redactLogValue(val, seen);
      }
    }
    return output;
  }

  return String(value);
}

/** Formats a single-line JSON log record with automatic secret redaction. */
export function formatSafeLog(
  level: "info" | "warn" | "error",
  event: string,
  data: Record<string, unknown> = {},
): string {
  const safeData = redactLogValue(data) as Record<string, unknown>;
  return JSON.stringify({
    timestamp: new Date().toISOString(),
    level,
    event,
    ...safeData,
  });
}
