import type { Octokit } from "@octokit/rest";

export interface StackLocation {
  filePath: string;
  line: number;
  column?: number;
}

export interface ReferencedFileSnippet {
  filePath: string;
  targetLine: number;
  startLine: number;
  endLine: number;
  snippet: string;
}

const MAX_REFERENCED_FILES = 5;
const CONTEXT_LINE_RADIUS = 35;

const SUPPORTED_EXT = "(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)";

const TS_PAREN_REGEX = new RegExp(
  `([.\\w@/-]+\\.${SUPPORTED_EXT})\\((\\d+),(\\d+)\\)`,
  "g",
);

const COLON_LOCATION_REGEX = new RegExp(
  `(?:file://)?([.\\w@/-]+\\.${SUPPORTED_EXT}):(\\d+)(?::(\\d+))?`,
  "g",
);

const ESLINT_FILE_HEADER_REGEX = new RegExp(
  `^\\s*(?:file://)?([.\\w@/-]+\\.${SUPPORTED_EXT})\\s*$`,
);

const ESLINT_DIAGNOSTIC_LINE_REGEX =
  /^\s*(\d+):(\d+)\s+(?:error|warning)\b/;

/**
 * Normalizes runner-absolute file paths (e.g. `/home/runner/work/repo/repo/src/a.ts`)
 * into repo-relative paths while filtering out URLs, Node internals, and `node_modules`.
 */
export function normalizeRepoFilePath(rawPath: string): string | null {
  let normalized = rawPath.trim().replace(/^file:\/\//, "").replace(/\\/g, "/");

  if (
    normalized.startsWith("http://") ||
    normalized.startsWith("https://") ||
    normalized.startsWith("node:") ||
    normalized.includes("<anonymous>")
  ) {
    return null;
  }

  // Strip GitHub Actions runner workspace prefixes like /home/runner/work/repo/repo/...
  const runnerWorkMatch = normalized.match(
    /^\/(?:home\/runner\/work|__w)\/[^/]+\/[^/]+\/(.+)$/,
  );
  if (runnerWorkMatch?.[1]) {
    normalized = runnerWorkMatch[1];
  } else {
    const genericWorkspaceMatch = normalized.match(
      /^\/(?:github\/workspace|workspace)\/(.+)$/,
    );
    if (genericWorkspaceMatch?.[1]) {
      normalized = genericWorkspaceMatch[1];
    }
  }

  // Ignore absolute system paths that were not inside a runner workspace.
  if (normalized.startsWith("/")) {
    return null;
  }

  normalized = normalized.replace(/^\.\//, "");

  if (
    !normalized ||
    normalized.includes("node_modules/") ||
    normalized.startsWith("node_modules") ||
    normalized.startsWith("internal/")
  ) {
    return null;
  }

  return normalized;
}

/** Extracts deduplicated `filePath:line(:column)` locations from TypeScript, Vite/Vitest, Node, and ESLint logs. */
export function extractStackLocations(logText: string): StackLocation[] {
  const locations: StackLocation[] = [];
  const seen = new Set<string>();

  const recordLocation = (
    rawPath: string,
    lineStr: string,
    colStr?: string,
  ): void => {
    const filePath = normalizeRepoFilePath(rawPath);
    if (!filePath) return;

    const line = Number.parseInt(lineStr, 10);
    if (!Number.isFinite(line) || line <= 0) return;

    const column = colStr ? Number.parseInt(colStr, 10) : undefined;
    const key = `${filePath}:${line}`;
    if (seen.has(key)) return;

    seen.add(key);
    locations.push({
      filePath,
      line,
      ...(column !== undefined && Number.isFinite(column) ? { column } : {}),
    });
  };

  let currentEslintFile: string | null = null;
  const lines = logText.split(/\r?\n/);

  for (const lineText of lines) {
    for (const match of lineText.matchAll(TS_PAREN_REGEX)) {
      if (match[1] && match[2]) {
        recordLocation(match[1], match[2], match[3]);
      }
    }

    for (const match of lineText.matchAll(COLON_LOCATION_REGEX)) {
      if (match[1] && match[2]) {
        recordLocation(match[1], match[2], match[3]);
      }
    }

    const headerMatch = lineText.match(ESLINT_FILE_HEADER_REGEX);
    if (headerMatch?.[1]) {
      currentEslintFile = normalizeRepoFilePath(headerMatch[1]);
      continue;
    }

    if (currentEslintFile) {
      const diagMatch = lineText.match(ESLINT_DIAGNOSTIC_LINE_REGEX);
      if (diagMatch?.[1]) {
        recordLocation(currentEslintFile, diagMatch[1], diagMatch[2]);
      } else if (lineText.trim() === "") {
        currentEslintFile = null;
      }
    }
  }

  return locations;
}

export function sliceLinesWithContext(
  content: string,
  targetLine: number,
  radius: number = CONTEXT_LINE_RADIUS,
): { startLine: number; endLine: number; snippet: string } {
  const lines = content.split(/\r?\n/);
  const totalLines = lines.length;
  const clampedTarget = Math.min(Math.max(1, targetLine), Math.max(1, totalLines));
  const startLine = Math.max(1, clampedTarget - radius);
  const endLine = Math.min(totalLines, clampedTarget + radius);

  const snippet = lines
    .slice(startLine - 1, endLine)
    .map((line, index) => `${startLine + index}: ${line}`)
    .join("\n");

  return { startLine, endLine, snippet };
}

export async function fetchReferencedFiles(
  octokit: Octokit,
  owner: string,
  repo: string,
  headSha: string,
  extractedLocations: StackLocation[],
): Promise<ReferencedFileSnippet[]> {
  const uniqueByFile: StackLocation[] = [];
  const seenFiles = new Set<string>();

  for (const location of extractedLocations) {
    if (seenFiles.has(location.filePath)) continue;
    seenFiles.add(location.filePath);
    uniqueByFile.push(location);
    if (uniqueByFile.length >= MAX_REFERENCED_FILES) {
      break;
    }
  }

  const snippets: ReferencedFileSnippet[] = [];

  for (const location of uniqueByFile) {
    try {
      const response = await octokit.repos.getContent({
        owner,
        repo,
        path: location.filePath,
        ref: headSha,
      });

      const data = response.data;
      if (
        Array.isArray(data) ||
        data.type !== "file" ||
        !("content" in data) ||
        typeof data.content !== "string"
      ) {
        continue;
      }

      const decoded = Buffer.from(data.content, "base64").toString("utf8");
      const sliced = sliceLinesWithContext(decoded, location.line);

      snippets.push({
        filePath: location.filePath,
        targetLine: location.line,
        startLine: sliced.startLine,
        endLine: sliced.endLine,
        snippet: sliced.snippet,
      });
    } catch {
      // Skip files that no longer exist at headSha or cannot be read.
      continue;
    }
  }

  return snippets;
}
