import {
  CheckCircle2,
  Clock,
  Cpu,
  ExternalLink,
  FileCode2,
  GitPullRequestDraft,
  Loader2,
  Terminal,
  XCircle,
} from "lucide-react";
import { useGetRunDetailQuery } from "../../store/runsApi";
import { CategoryBadge, StatusBadge } from "../ui/Badge";
import { Modal } from "../ui/Modal";

interface PatchDiffDrawerProps {
  runId: string | null;
  onClose: () => void;
}

export function PatchDiffDrawer({ runId, onClose }: PatchDiffDrawerProps) {
  const { data: run, isLoading, isError } = useGetRunDetailQuery(runId ?? "", {
    skip: !runId,
  });

  const totalTokens =
    (run?.diagnosis?.promptTokens ?? 0) +
    (run?.diagnosis?.candidatesTokens ?? 0);

  return (
    <Modal
      open={Boolean(runId)}
      onClose={onClose}
      eyebrow="Diagnosis Detail"
      title={
        run
          ? `${run.repoFullName} — ${run.workflowName} #${run.workflowRunId}`
          : "Loading workflow run..."
      }
    >
      {isLoading ? (
        <div className="flex items-center justify-center py-20 text-[14px] text-[#666666]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#0070f3]" />
          Loading diagnosis context...
        </div>
      ) : isError || !run ? (
        <div className="rounded-[8px] border border-[#fecaca] bg-[#fef2f2] p-4 text-[13px] text-[#b91c1c]">
          Failed to load run details.
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={run.status} />
              <CategoryBadge category={run.failureCategory} />
              <span className="rounded-[6px] border border-[#ebebeb] bg-[#ffffff] px-2 py-0.5 font-mono text-[12px] text-[#666666]">
                {run.headBranch || run.headSha.slice(0, 7)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <a
                href={run.htmlUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[#ebebeb] bg-[#ffffff] px-3 text-[13px] font-medium text-[#171717] hover:bg-[#f2f2f2]"
              >
                Workflow Run
                <ExternalLink className="h-3.5 w-3.5 text-[#8f8f8f]" />
              </a>
              {run.diagnosis?.draftPrUrl ? (
                <a
                  href={run.diagnosis.draftPrUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-[#171717] px-3 text-[13px] font-medium text-white hover:bg-[#333333]"
                >
                  <GitPullRequestDraft className="h-3.5 w-3.5" />
                  Draft Fix PR #{run.diagnosis.draftPrNumber}
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              ) : null}
            </div>
          </div>

          {run.errorMessage ? (
            <div className="rounded-[8px] border border-[#fecaca] bg-[#fef2f2] p-4 text-[13px] text-[#b91c1c]">
              <strong>Error:</strong> {run.errorMessage}
            </div>
          ) : null}

          <div className="rounded-[8px] border border-[#ebebeb] bg-[#ffffff] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[15px] font-semibold text-[#171717]">
                {run.diagnosis?.rootCauseTitle ?? "Pending AI Diagnosis"}
              </h3>
              {run.diagnosis ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#ebebeb] bg-[#fafafa] px-2.5 py-0.5 text-[12px] font-medium text-[#171717]">
                  {run.diagnosis.isAutoFixable ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#0070f3]" />
                      Auto-Fixable
                    </>
                  ) : (
                    <>
                      <XCircle className="h-3.5 w-3.5 text-[#8f8f8f]" />
                      Comment Only
                    </>
                  )}
                </span>
              ) : null}
            </div>

            {run.diagnosis ? (
              <>
                <p className="mt-3 whitespace-pre-wrap text-[14px] leading-[22px] text-[#666666]">
                  {run.diagnosis.rootCauseExplanation}
                </p>
                <div className="mt-4 flex flex-wrap items-center gap-5 border-t border-[#ebebeb] pt-3 text-[12px] text-[#666666] tabular-nums">
                  <span>
                    Confidence:{" "}
                    <strong className="text-[#171717]">
                      {Math.round(run.diagnosis.confidenceScore * 100)}%
                    </strong>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5 text-[#8f8f8f]" />
                    {run.diagnosis.latencyMs ?? 0} ms
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Cpu className="h-3.5 w-3.5 text-[#8f8f8f]" />
                    {totalTokens} tokens
                  </span>
                </div>
              </>
            ) : (
              <p className="mt-2 text-[13px] text-[#8f8f8f]">
                Diagnosis has not completed yet.
              </p>
            )}
          </div>

          {run.diagnosis && run.diagnosis.patches.length > 0 ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <FileCode2 className="h-4 w-4 text-[#171717]" />
                <h3 className="text-[14px] font-semibold text-[#171717]">
                  Unified Patch Diffs
                </h3>
              </div>

              {run.diagnosis.patches.map((patch, idx) => (
                <div
                  key={`${patch.filePath}-${idx}`}
                  className="overflow-hidden rounded-[8px] border border-[#ebebeb] bg-[#ffffff]"
                >
                  <div className="border-b border-[#ebebeb] bg-[#fafafa] px-4 py-2.5">
                    <p className="font-mono text-[12px] font-medium text-[#171717]">
                      {patch.filePath}
                    </p>
                    <p className="mt-0.5 text-[12px] text-[#666666]">
                      {patch.rationale}
                    </p>
                  </div>
                  <pre className="overflow-x-auto p-3 font-mono text-[12px] leading-relaxed">
                    {patch.originalSnippet.split("\n").map((line, i) => (
                      <div
                        key={`orig-${i}`}
                        className="bg-[#fef2f2] px-2 text-[#b91c1c]"
                      >
                        - {line}
                      </div>
                    ))}
                    {patch.replacementSnippet.split("\n").map((line, i) => (
                      <div
                        key={`repl-${i}`}
                        className="bg-[#f0fdf4] px-2 text-[#15803d]"
                      >
                        + {line}
                      </div>
                    ))}
                  </pre>
                </div>
              ))}
            </div>
          ) : null}

          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Terminal className="h-4 w-4 text-[#171717]" />
              <h3 className="text-[14px] font-semibold text-[#171717]">
                Sanitized CI Log &amp; Stack Trace Snippets
              </h3>
            </div>

            {run.contextSummary && run.contextSummary.failedJobs.length > 0 ? (
              run.contextSummary.failedJobs.map((job) => (
                <div
                  key={job.jobId}
                  className="overflow-hidden rounded-[8px] border border-[#ebebeb] bg-[#ffffff]"
                >
                  <div className="flex items-center justify-between border-b border-[#ebebeb] bg-[#fafafa] px-4 py-2">
                    <span className="text-[12px] font-medium text-[#171717]">
                      {job.jobName}
                    </span>
                    <span className="text-[11px] text-[#666666] tabular-nums">
                      {job.sanitizedLogLineCount} lines
                    </span>
                  </div>
                  <pre className="max-h-72 overflow-auto p-4 font-mono text-[12px] text-[#171717]">
                    {job.sanitizedLogPreview}
                  </pre>
                </div>
              ))
            ) : (
              <p className="rounded-[8px] border border-[#ebebeb] bg-[#ffffff] p-4 text-[13px] text-[#8f8f8f]">
                No sanitized error snippets recorded.
              </p>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}
