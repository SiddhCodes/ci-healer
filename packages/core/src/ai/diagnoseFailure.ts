import {
  DiagnosisResultSchema,
  FailureCategoryEnum,
  type DiagnosisResult,
} from "@ci-healer/shared";
import {
  GoogleGenAI,
  Type,
  type GenerateContentParameters,
  type GenerateContentResponse,
  type Schema,
} from "@google/genai";
import type { CommitAndPrContext } from "../github/client.js";
import type { SanitizedJobLog } from "../parser/logSanitizer.js";
import type { ReferencedFileSnippet } from "../parser/stackExtractor.js";

export const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";

export const DIAGNOSIS_SYSTEM_INSTRUCTION = [
  "You are a Senior Staff CI/Build Engineer diagnosing continuous integration failures.",
  "Ground every claim strictly in the sanitized CI logs, commit/PR diff, and fetched source snippets provided.",
  "Never invent file paths, function names, stack frames, or errors not present in the provided evidence.",
  "Set isAutoFixable to true ONLY when deterministic code edits can resolve the failure without guessing secrets, credentials, or external infrastructure.",
  "When logs indicate external network errors, rate limits, runner crashes, or timeout flakiness, classify failureCategory as flaky_or_infra, set confidenceScore strictly below 0.7, and set isAutoFixable to false.",
  "Return at most 3 patches, and keep rootCauseTitle concise (<= 100 characters).",
].join(" ");

export const DIAGNOSIS_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    failureCategory: {
      type: Type.STRING,
      enum: [...FailureCategoryEnum.options],
      description: "Classification of the primary CI failure.",
    },
    rootCauseTitle: {
      type: Type.STRING,
      description: "Short 1-line summary of the root cause (max 100 characters).",
    },
    rootCauseExplanation: {
      type: Type.STRING,
      description:
        "Clear technical explanation referencing exact files, functions, and commit changes.",
    },
    confidenceScore: {
      type: Type.NUMBER,
      minimum: 0,
      maximum: 1,
      description: "Confidence in the root cause diagnosis between 0 and 1.",
    },
    isAutoFixable: {
      type: Type.BOOLEAN,
      description:
        "True only when deterministic code edits can resolve the failure without guessing secrets or infra.",
    },
    patches: {
      type: Type.ARRAY,
      maxItems: "3",
      description: "Targeted code patch suggestions for up to 3 files.",
      items: {
        type: Type.OBJECT,
        properties: {
          filePath: { type: Type.STRING },
          originalSnippet: { type: Type.STRING },
          replacementSnippet: { type: Type.STRING },
          rationale: { type: Type.STRING },
        },
        required: [
          "filePath",
          "originalSnippet",
          "replacementSnippet",
          "rationale",
        ],
      },
    },
  },
  required: [
    "failureCategory",
    "rootCauseTitle",
    "rootCauseExplanation",
    "confidenceScore",
    "isAutoFixable",
    "patches",
  ],
};

export interface DiagnoseFailureInput {
  repoFullName: string;
  workflowName: string;
  headBranch: string;
  headSha: string;
  sanitizedJobs: SanitizedJobLog[];
  referencedFiles: ReferencedFileSnippet[];
  commitAndPrContext: CommitAndPrContext;
}

export interface GeminiClientLike {
  models: {
    generateContent(
      params: GenerateContentParameters,
    ): Promise<Pick<GenerateContentResponse, "text" | "usageMetadata">>;
  };
}

export interface DiagnoseFailureOptions {
  apiKey?: string;
  model?: string;
  client?: GeminiClientLike;
}

export interface DiagnoseFailureOutput {
  diagnosis: DiagnosisResult;
  usage: {
    promptTokens: number;
    candidatesTokens: number;
  };
  latencyMs: number;
  model: string;
}

/** Builds a grounded Markdown prompt combining sanitized logs, source snippets, and commit/PR diffs. */
export function buildDiagnosisPrompt(input: DiagnoseFailureInput): string {
  const sections: string[] = [
    `Repository: ${input.repoFullName}`,
    `Workflow: ${input.workflowName}`,
    `Branch: ${input.headBranch}`,
    `Commit SHA: ${input.headSha}`,
    `Commit Message: ${input.commitAndPrContext.commitMessage}`,
  ];

  sections.push(
    "## Failed Jobs & Sanitized Logs",
    ...input.sanitizedJobs.map(
      (job) =>
        `### Job: ${job.jobName} (ID: ${job.jobId})\nFailed Steps: ${job.failedSteps.join(", ") || "unknown"}\n\`\`\`\n${job.sanitizedLog}\n\`\`\``,
    ),
  );

  if (input.referencedFiles.length > 0) {
    sections.push(
      "## Referenced Source Snippets",
      ...input.referencedFiles.map(
        (file) =>
          `### ${file.filePath} (target line ${file.targetLine}, lines ${file.startLine}-${file.endLine})\n\`\`\`\n${file.snippet}\n\`\`\``,
      ),
    );
  }

  const diffs =
    input.commitAndPrContext.prFiles.length > 0
      ? input.commitAndPrContext.prFiles
      : input.commitAndPrContext.commitFiles;

  if (diffs.length > 0) {
    sections.push(
      "## Changed Files & Patches",
      ...diffs.slice(0, 15).map(
        (file) =>
          `### ${file.filename} (${file.status}, +${file.additions}/-${file.deletions})\n\`\`\`diff\n${file.patch ?? "(binary or patch omitted)"}\n\`\`\``,
      ),
    );
  }

  return sections.join("\n\n");
}

/**
 * Runs Gemini structured JSON diagnosis (`gemini-2.5-flash`, temperature 0.1)
 * and validates the response against `DiagnosisResultSchema`.
 */
export async function diagnoseFailure(
  input: DiagnoseFailureInput,
  options: DiagnoseFailureOptions = {},
): Promise<DiagnoseFailureOutput> {
  const model = options.model ?? DEFAULT_GEMINI_MODEL;

  let client: GeminiClientLike;
  if (options.client) {
    client = options.client;
  } else {
    const apiKey = options.apiKey ?? process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error("Missing required GEMINI_API_KEY configuration");
    }
    client = new GoogleGenAI({ apiKey });
  }

  const prompt = buildDiagnosisPrompt(input);
  const startMs = Date.now();

  const response = await client.models.generateContent({
    model,
    contents: prompt,
    config: {
      systemInstruction: DIAGNOSIS_SYSTEM_INSTRUCTION,
      responseMimeType: "application/json",
      responseSchema: DIAGNOSIS_RESPONSE_SCHEMA,
      temperature: 0.1,
    },
  });

  const latencyMs = Date.now() - startMs;
  const rawText = response.text;
  if (!rawText) {
    throw new Error("Gemini returned an empty response body");
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch (error) {
    throw new Error(
      `Failed to parse Gemini JSON output: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const diagnosis = DiagnosisResultSchema.parse(parsedJson);

  return {
    diagnosis,
    usage: {
      promptTokens: response.usageMetadata?.promptTokenCount ?? 0,
      candidatesTokens: response.usageMetadata?.candidatesTokenCount ?? 0,
    },
    latencyMs,
    model,
  };
}

export async function validateGeminiApiKey(
  apiKey: string,
  client?: GeminiClientLike,
): Promise<void> {
  const ai = client ?? new GoogleGenAI({ apiKey });
  await ai.models.generateContent({
    model: DEFAULT_GEMINI_MODEL,
    contents: "ping",
    config: {
      maxOutputTokens: 1,
    },
  });
}
