const WORKFLOW_STEPS = [
  {
    number: "01.",
    title: "01. Capture & Slice Logs",
    description:
      "Listens to workflow_run failures, deduplicates parallel jobs via Redis, and slices raw logs down to the exact stack trace.",
  },
  {
    number: "02.",
    title: "02. Root-Cause Patch via Gemini",
    description:
      "Analyzes failing source context and generates a minimal unified code fix with Zod schema validation.",
  },
  {
    number: "03.",
    title: "03. Human-in-the-Loop Draft PR",
    description:
      "Opens an isolated ci-healer/fix-* Draft PR with diagnostics so you review and merge safely.",
  },
];

export function HowItWorksSection() {
  return (
    <section
      id="how-it-works"
      className="border-t border-[#E8E8E4] bg-white py-20"
    >
      <div className="mx-auto max-w-[1216px] px-6">
        <div className="max-w-[540px]">
          <p className="text-[13px] font-medium tracking-[0.04em] text-[#5B6CFF]">
            How it works
          </p>
          <h2 className="mt-2.5 text-[30px] font-medium leading-[1.15] tracking-[-0.03em] text-[#111111] sm:text-[36px]">
            From failing workflow run to guardrail-checked Draft PR
          </h2>
        </div>

        <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-3">
          {WORKFLOW_STEPS.map((step) => (
            <div
              key={step.number}
              className="rounded-xl border border-[#E8E8E4] bg-[#FAFAF8]/50 p-6 transition-all duration-150 hover:border-[#111111]/30 hover:shadow-[0_4px_16px_rgba(0,0,0,0.05)]"
            >
              <h3 className="text-[17px] font-medium tracking-[-0.02em] text-[#111111]">
                {step.title}
              </h3>
              <p className="mt-3 text-[15px] leading-[24px] text-[#555555]">
                {step.description}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
