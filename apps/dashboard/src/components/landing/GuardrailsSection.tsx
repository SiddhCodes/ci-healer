import {
  FileSliders,
  GitPullRequestDraft,
  KeyRound,
  ShieldAlert,
} from "lucide-react";

const GUARDRAILS = [
  {
    title: "Source-Only Fix Guardrail",
    description:
      "Automatically rejects any patch touching *.test.*, *.spec.*, or __tests__ files.",
    icon: ShieldAlert,
  },
  {
    title: "Zero Auto-Merge",
    description:
      "Always opens Draft PRs on isolated branches and drops bot-branch webhook loops in < 1ms.",
    icon: GitPullRequestDraft,
  },
  {
    title: "Repo-Level .ci-healer.yml",
    description:
      "Configure branch filters, ignorePaths, and maxFilesPerPatch inside your repository.",
    icon: FileSliders,
  },
  {
    title: "Free + Encrypted BYOK",
    description:
      "Use the free hosted tier or plug in your own Gemini API key encrypted at rest with AES-256-GCM.",
    icon: KeyRound,
  },
];

export function GuardrailsSection() {
  return (
    <section
      id="guardrails"
      className="border-t border-[#E8E8E4] bg-[#FAFAF8] py-20"
    >
      <div className="mx-auto max-w-[1216px] px-6">
        <div className="max-w-[540px]">
          <p className="text-[13px] font-medium tracking-[0.04em] text-[#5B6CFF]">
            Guardrails
          </p>
          <h2 className="mt-2.5 text-[30px] font-medium leading-[1.15] tracking-[-0.03em] text-[#111111] sm:text-[36px]">
            Deterministic safety built into every step
          </h2>
        </div>

        <div className="mt-12 grid grid-cols-1 gap-6 sm:grid-cols-2">
          {GUARDRAILS.map(({ title, description, icon: Icon }) => (
            <div
              key={title}
              className="flex items-start gap-4 rounded-xl border border-[#E8E8E4] bg-white p-6 transition-all duration-150 hover:border-[#111111]/30 hover:shadow-[0_4px_16px_rgba(0,0,0,0.05)]"
            >
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#FAFAF8] text-[#555555] ring-1 ring-[#E8E8E4]">
                <Icon className="h-4 w-4" />
              </span>
              <div>
                <h3 className="text-[16px] font-medium tracking-[-0.015em] text-[#111111]">
                  {title}
                </h3>
                <p className="mt-1.5 text-[15px] leading-[23px] text-[#555555]">
                  {description}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
