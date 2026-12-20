import { DEFAULT_PROTECTED_PATHS } from "@ci-healer/db";
import type { DiagnosisPatch, DiagnosisResult } from "@ci-healer/shared";

export interface GuardrailEvaluation {
  allowed: boolean;
  violatingFile?: string;
  reason?: string;
}

function normalizePath(filePath: string): string {
  return filePath.trim().replace(/\\/g, "/").replace(/^\.\//, "");
}

/** Returns true if a file belongs to a test suite (tests must never be auto-edited to pass CI). */
export function isTestFilePath(filePath: string): boolean {
  const normalized = normalizePath(filePath);
  return /(^|\/)(?:__tests__\/|[^/]+\.(?:test|spec)\.[^/]+$)/i.test(
    normalized,
  );
}

/** Converts a simple glob pattern (`**`, `*`, `?`) into an anchored RegExp. */
export function globToRegex(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "__GLOBSTAR__")
    .replace(/\*/g, "[^/]*")
    .replace(/__GLOBSTAR__/g, ".*")
    .replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`);
}

export function matchesProtectedPath(
  filePath: string,
  protectedPaths: string[] = DEFAULT_PROTECTED_PATHS,
): boolean {
  const normalized = normalizePath(filePath);
  const basename = normalized.split("/").pop() ?? normalized;

  for (const rawPattern of protectedPaths) {
    const pattern = normalizePath(rawPattern);
    if (!pattern) continue;

    const regex = globToRegex(pattern);
    if (regex.test(normalized)) {
      return true;
    }
    // Patterns without a directory separator (e.g., ".env*", "pnpm-lock.yaml")
    // also protect matching filenames in nested workspace packages.
    if (!pattern.includes("/") && regex.test(basename)) {
      return true;
    }
  }

  return false;
}

/**
 * Enforces source-only safety guardrails before opening a Draft Fix PR:
 * - Installation `autoDraftPr` flag
 * - `.ci-healer.yml` `maxFilesPerPatch` cap
 * - Installation `allowedCategories` whitelist
 * - Never modify test files (`*.test.*`, `*.spec.*`, `__tests__/`) or protected/ignored globs
 */
export function validatePatchesAgainstGuardrails(
  patches: DiagnosisPatch[],
  options: {
    protectedPaths?: string[];
    ignorePaths?: string[];
    autoDraftPr?: boolean;
    maxFilesPerPatch?: number;
    allowedCategories?: string[];
    failureCategory?: DiagnosisResult["failureCategory"];
  } = {},
): GuardrailEvaluation {
  if (options.autoDraftPr === false) {
    return {
      allowed: false,
      reason: "autoDraftPr is disabled for this repository or installation",
    };
  }

  if (
    options.maxFilesPerPatch !== undefined &&
    patches.length > options.maxFilesPerPatch
  ) {
    return {
      allowed: false,
      reason: `Patch count (${patches.length}) exceeds maxFilesPerPatch (${options.maxFilesPerPatch})`,
    };
  }

  if (
    options.allowedCategories &&
    options.allowedCategories.length > 0 &&
    options.failureCategory &&
    !options.allowedCategories.includes(options.failureCategory)
  ) {
    return {
      allowed: false,
      reason: `Failure category '${options.failureCategory}' is not in installation allowedCategories`,
    };
  }

  const combinedProtected = [
    ...(options.protectedPaths ?? DEFAULT_PROTECTED_PATHS),
    ...(options.ignorePaths ?? []),
  ];

  for (const patch of patches) {
    if (isTestFilePath(patch.filePath)) {
      return {
        allowed: false,
        violatingFile: patch.filePath,
        reason: "Source-only guardrail rejected modification to test file",
      };
    }

    if (matchesProtectedPath(patch.filePath, combinedProtected)) {
      return {
        allowed: false,
        violatingFile: patch.filePath,
        reason: "Source-only guardrail rejected modification to protected path",
      };
    }
  }

  return { allowed: true };
}
