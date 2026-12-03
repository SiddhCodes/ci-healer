import { GITHUB_APP_SLUG } from "../../store/baseApi";
import { CircuitDiagram } from "./CircuitDiagram";

export function HeroSection() {
  const installUrl = `https://github.com/apps/${GITHUB_APP_SLUG}/installations/new`;

  return (
    <section className="flex min-h-[calc(100vh-64px)] flex-col items-center justify-center bg-[#FAFAF8] px-6 py-12">
      <div className="mx-auto flex w-full max-w-[1216px] flex-col items-center text-center">
        <h1 className="text-center text-[42px] font-medium leading-[1.05] tracking-[-0.04em] text-[#111111] sm:text-[52px] md:text-[64px] md:leading-[62px]">
          Keep broken CI builds
          <br className="hidden sm:inline" /> on a desk that heals itself
        </h1>

        <p className="mt-6 max-w-[520px] text-center text-[17px] leading-[27px] text-[#555555] sm:text-[18px] sm:leading-[28px]">
          CI-Healer captures failing GitHub Actions logs, isolates root causes
          with Gemini, and opens guardrail-checked Draft PRs automatically.
        </p>

        <div className="mt-8 flex flex-wrap items-center justify-center gap-[10px]">
          <a
            href={installUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-[36px] items-center justify-center rounded-full bg-[#171717] px-[14px] text-[15px] font-medium text-white transition-colors hover:bg-[#2a2a2a]"
          >
            Install on GitHub
          </a>
          <a
            href="#how-it-works"
            className="inline-flex h-[36px] items-center justify-center rounded-full border border-[#E8E8E4] bg-white px-[14px] text-[15px] font-medium text-[#111111] transition-colors hover:bg-[#F4F4F0]"
          >
            See how it works
          </a>
        </div>

        <CircuitDiagram />
      </div>
    </section>
  );
}
