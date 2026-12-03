import type { RunListItemDto } from "@ci-healer/shared";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RunsList } from "./RunsList";

const sampleRuns: RunListItemDto[] = [
  {
    id: "run-1",
    repoFullName: "acme/ci-healer",
    workflowRunId: 101,
    workflowName: "CI",
    runAttempt: 1,
    headSha: "abcdef123456",
    headBranch: "feat/fix",
    prNumber: 12,
    htmlUrl: "https://github.com/acme/ci-healer/actions/runs/101",
    status: "pr_opened",
    failureCategory: "type_error",
    rootCauseTitle: "Fix return type in math.ts",
    confidenceScore: 0.94,
    isAutoFixable: true,
    latencyMs: 1200,
    draftPrNumber: 44,
    draftPrUrl: "https://github.com/acme/ci-healer/pull/44",
    createdAt: new Date().toISOString(),
    completedAt: new Date().toISOString(),
  },
];

describe("RunsList", () => {
  it("renders runs and displays pagination totalCount instead of page slice length", () => {
    render(
      <RunsList
        runs={sampleRuns}
        totalCount={42}
        meanLatencyMs={1350}
        page={1}
        totalPages={3}
        onPageChange={vi.fn()}
        onInspectRun={vi.fn()}
      />,
    );

    expect(screen.getByText("acme/ci-healer")).toBeInTheDocument();
    expect(screen.getByText("Fix return type in math.ts")).toBeInTheDocument();
    expect(screen.getByText("42 total runs · 1350 ms avg")).toBeInTheDocument();
  });

  it("triggers status filter and pagination callbacks", () => {
    const onStatusFilterChange = vi.fn();
    const onPageChange = vi.fn();
    const onInspectRun = vi.fn();

    render(
      <RunsList
        runs={sampleRuns}
        totalCount={42}
        meanLatencyMs={1350}
        page={1}
        totalPages={3}
        onPageChange={onPageChange}
        onInspectRun={onInspectRun}
        statusFilter="all"
        onStatusFilterChange={onStatusFilterChange}
        showStatusFilters
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Failed" }));
    expect(onStatusFilterChange).toHaveBeenCalledWith("failed");

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onPageChange).toHaveBeenCalledWith(2);

    fireEvent.click(screen.getByRole("button", { name: "Inspect Patch" }));
    expect(onInspectRun).toHaveBeenCalledWith("run-1");
  });
});
