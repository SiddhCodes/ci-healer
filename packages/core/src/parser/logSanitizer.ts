import type { FailedJobLog } from "../github/client.js";

export const DEFAULT_MAX_LOG_LINES = 180;

export interface SanitizeLogOptions {
  maxLines?: number;
}

export interface SanitizedLogResult {
  sanitizedLog: string;
  lines: string[];
  originalLineCount: number;
  keptLineCount: number;
  truncated: boolean;
}

export interface SanitizedJobLog {
  jobId: number;
  jobName: string;
  failedSteps: string[];
  sanitizedLog: string;
  originalLineCount: number;
  keptLineCount: number;
  truncated: boolean;
}

const ANSI_REGEX =
  // eslint-disable-next-line no-control-regex
  /[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;

const ISO_TIMESTAMP_PREFIX_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})\s?/;

const ERROR_SIGNAL_REGEX =
  /(##\[error\]|Error:|AssertionError|Exception|\bFAIL\b|\bTS\d+\b|Exit code|\bERR!|Process completed with exit code)/i;

const NOISE_LINE_PATTERNS: RegExp[] = [
  /^\s*Progress:\s*resolved\b/i,
  /^\s*Downloading\b/i,
  /^\s*npm warn\b/i,
  /^\s*Packages:\s*[+-]\d+/i,
  /^\s*[+]{4,}\s*$/,
];

const SETUP_GROUP_TITLE_REGEX =
  /^##\[group\](?:Set up job|Runner Image|Operating System|Runner Image Provisioner|GITHUB_TOKEN Permissions|Secret source|Prepare workflow directory|Prepare all required actions|Getting action download info|Complete job name|Post\b|Cleaning up|Run actions\/|Run pnpm\/action-setup)/i;

/** Strips ANSI color codes and GitHub Actions UTC timestamp prefixes from a single log line. */
export function stripAnsiAndTimestamp(line: string): string {
  const withoutAnsi = line.replace(ANSI_REGEX, "");
  return withoutAnsi.replace(ISO_TIMESTAMP_PREFIX_REGEX, "").trimEnd();
}

function isBoilerplateLine(line: string): boolean {
  if (ERROR_SIGNAL_REGEX.test(line)) {
    return false;
  }

  return NOISE_LINE_PATTERNS.some((pattern) => pattern.test(line));
}

function cleanRawLines(rawLog: string): string[] {
  const rawLines = rawLog.split(/\r?\n/);
  const cleaned: string[] = [];
  let inSetupGroup = false;
  let lastWasBlank = false;

  for (const rawLine of rawLines) {
    const line = stripAnsiAndTimestamp(rawLine);

    if (SETUP_GROUP_TITLE_REGEX.test(line)) {
      inSetupGroup = true;
      continue;
    }

    if (/^##\[endgroup\]/i.test(line)) {
      inSetupGroup = false;
      continue;
    }

    if (inSetupGroup) {
      if (ERROR_SIGNAL_REGEX.test(line)) {
        cleaned.push(line);
        lastWasBlank = false;
      }
      continue;
    }

    if (/^##\[group\]/i.test(line)) {
      const groupTitle = line.replace(/^##\[group\]/i, "").trim();
      if (groupTitle.length > 0 && !isBoilerplateLine(groupTitle)) {
        cleaned.push(`> ${groupTitle}`);
        lastWasBlank = false;
      }
      continue;
    }

    if (isBoilerplateLine(line)) {
      continue;
    }

    if (line.trim() === "") {
      if (!lastWasBlank && cleaned.length > 0) {
        cleaned.push("");
        lastWasBlank = true;
      }
      continue;
    }

    cleaned.push(line);
    lastWasBlank = false;
  }

  while (cleaned.length > 0 && cleaned[cleaned.length - 1] === "") {
    cleaned.pop();
  }

  return cleaned;
}

interface Interval {
  start: number;
  end: number;
}

function mergeIntervals(intervals: Interval[]): Interval[] {
  if (intervals.length === 0) {
    return [];
  }

  const sorted = [...intervals].sort((a, b) => a.start - b.start);
  const merged: Interval[] = [{ ...sorted[0]! }];

  for (let i = 1; i < sorted.length; i++) {
    const current = sorted[i]!;
    const prev = merged[merged.length - 1]!;
    if (current.start <= prev.end + 1) {
      prev.end = Math.max(prev.end, current.end);
    } else {
      merged.push({ ...current });
    }
  }

  return merged;
}

function compressWithBudget(lines: string[], maxLines: number): string[] {
  if (lines.length <= maxLines) {
    return lines;
  }

  const anchorIndices: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (ERROR_SIGNAL_REGEX.test(lines[i]!)) {
      anchorIndices.push(i);
    }
  }

  if (anchorIndices.length === 0) {
    if (maxLines <= 2) {
      return lines.slice(-maxLines);
    }
    const headCount = Math.min(25, Math.floor(maxLines * 0.2));
    const tailCount = maxLines - headCount - 1;
    return [
      ...lines.slice(0, headCount),
      `... [${lines.length - headCount - tailCount} lines omitted] ...`,
      ...lines.slice(lines.length - tailCount),
    ];
  }

  const radii = [12, 8, 5, 3, 1, 0];
  for (const radius of radii) {
    const rawIntervals = anchorIndices.map((idx) => ({
      start: Math.max(0, idx - radius),
      end: Math.min(lines.length - 1, idx + radius),
    }));

    // Always include a few trailing lines to capture final exit status summary.
    rawIntervals.push({
      start: Math.max(0, lines.length - Math.min(10, Math.max(1, radius))),
      end: lines.length - 1,
    });

    const merged = mergeIntervals(rawIntervals);
    const markerCount = Math.max(0, merged.length - 1) + (merged[0]!.start > 0 ? 1 : 0);
    const contentCount = merged.reduce(
      (sum, interval) => sum + (interval.end - interval.start + 1),
      0,
    );

    if (contentCount + markerCount <= maxLines) {
      const output: string[] = [];
      let cursor = 0;
      for (const interval of merged) {
        if (interval.start > cursor) {
          output.push(
            `... [${interval.start - cursor} lines omitted] ...`,
          );
        }
        for (let i = interval.start; i <= interval.end; i++) {
          output.push(lines[i]!);
        }
        cursor = interval.end + 1;
      }
      return output;
    }
  }

  // Fallback when there are more distinct error lines than maxLines:
  // prioritize the first few errors and the final failure block within budget.
  const selected = new Set<number>();
  const tailStart = Math.max(0, lines.length - Math.min(20, Math.floor(maxLines / 3)));
  for (let i = tailStart; i < lines.length && selected.size < maxLines; i++) {
    selected.add(i);
  }
  for (const idx of anchorIndices) {
    if (selected.size >= maxLines) break;
    selected.add(idx);
  }

  const ordered = [...selected].sort((a, b) => a - b);
  return ordered.slice(0, maxLines).map((idx) => lines[idx]!);
}

/**
 * Two-stage CI log compressor:
 * 1. Strips ANSI codes, timestamps, setup group boilerplate, and download noise.
 * 2. Shrinks context windows around error anchor lines (`[12, 8, 5, 3, 1, 0]`)
 *    until the output fits within `maxLines` (default 180).
 */
export function sanitizeLog(
  rawLog: string,
  options: SanitizeLogOptions = {},
): SanitizedLogResult {
  const maxLines = Math.max(1, options.maxLines ?? DEFAULT_MAX_LOG_LINES);
  const originalLineCount = rawLog === "" ? 0 : rawLog.split(/\r?\n/).length;
  const cleaned = cleanRawLines(rawLog);
  const compressed = compressWithBudget(cleaned, maxLines);

  return {
    sanitizedLog: compressed.join("\n"),
    lines: compressed,
    originalLineCount,
    keptLineCount: compressed.length,
    truncated: compressed.length < cleaned.length,
  };
}

export function sanitizeLogs(
  failedJobs: FailedJobLog[],
  options: SanitizeLogOptions = {},
): SanitizedJobLog[] {
  return failedJobs.map((job) => {
    const result = sanitizeLog(job.rawLog, options);
    return {
      jobId: job.jobId,
      jobName: job.jobName,
      failedSteps: job.failedSteps,
      sanitizedLog: result.sanitizedLog,
      originalLineCount: result.originalLineCount,
      keptLineCount: result.keptLineCount,
      truncated: result.truncated,
    };
  });
}
