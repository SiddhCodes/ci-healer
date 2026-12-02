import type { FailureCategory } from "@ci-healer/shared";

const CATEGORY_META: Record<
  FailureCategory,
  { label: string; className: string }
> = {
  type_error: {
    label: "Type Error",
    className: "border-[#e9d5ff] bg-[#faf5ff] text-[#6b21a8]",
  },
  test_assertion: {
    label: "Test Assertion",
    className: "border-[#fde68a] bg-[#fffbeb] text-[#92400e]",
  },
  build_error: {
    label: "Build Error",
    className: "border-[#fecaca] bg-[#fef2f2] text-[#991b1b]",
  },
  lint_error: {
    label: "Lint Error",
    className: "border-[#bae6fd] bg-[#f0f9ff] text-[#075985]",
  },
  dependency_or_env: {
    label: "Dependency / Env",
    className: "border-[#fed7aa] bg-[#fff7ed] text-[#9a3412]",
  },
  flaky_or_infra: {
    label: "Flaky / Infra",
    className: "border-[#ebebeb] bg-[#fafafa] text-[#666666]",
  },
};

const STATUS_META: Record<
  string,
  { label: string; className: string; pulse?: boolean }
> = {
  pr_opened: {
    label: "PR Opened",
    className: "border-[#bbf7d0] bg-[#f0fdf4] text-[#15803d]",
  },
  completed: {
    label: "Completed",
    className: "border-[#bbf7d0] bg-[#f0fdf4] text-[#15803d]",
  },
  failed: {
    label: "Failed",
    className: "border-[#fecaca] bg-[#fef2f2] text-[#b91c1c]",
  },
  processing: {
    label: "Running",
    className: "border-[#bfdbfe] bg-[#eff6ff] text-[#0070f3]",
    pulse: true,
  },
  queued: {
    label: "Queued",
    className: "border-[#bfdbfe] bg-[#eff6ff] text-[#0070f3]",
    pulse: true,
  },
};

export function formatCategoryLabel(category: FailureCategory): string {
  return CATEGORY_META[category].label;
}

export function CategoryBadge({
  category,
}: {
  category: FailureCategory | null;
}) {
  if (!category) {
    return (
      <span className="inline-flex items-center rounded-[6px] border border-[#ebebeb] bg-[#fafafa] px-2 py-0.5 text-[12px] font-medium text-[#666666]">
        Pending
      </span>
    );
  }

  const meta = CATEGORY_META[category];
  return (
    <span
      className={`inline-flex items-center rounded-[6px] border px-2 py-0.5 text-[12px] font-medium ${meta.className}`}
    >
      {meta.label}
    </span>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const meta = STATUS_META[status] ?? {
    label: status,
    className: "border-[#ebebeb] bg-[#f2f2f2] text-[#666666]",
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[12px] font-medium ${meta.className}`}
    >
      {meta.pulse ? (
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#0070f3]" />
      ) : null}
      {meta.label}
    </span>
  );
}
