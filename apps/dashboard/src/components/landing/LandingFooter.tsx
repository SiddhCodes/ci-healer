import { Terminal } from "lucide-react";
import { GITHUB_APP_SLUG, GITHUB_REPO_URL } from "../../store/baseApi";

export function LandingFooter() {
  const installUrl = `https://github.com/apps/${GITHUB_APP_SLUG}/installations/new`;

  return (
    <footer className="border-t border-[#E8E8E4] bg-white py-8">
      <div className="mx-auto flex max-w-[1216px] flex-col items-center justify-between gap-4 px-6 text-[14px] text-[#6B6B6B] sm:flex-row">
        <div className="flex items-center gap-2">
          <span className="flex h-6 w-6 items-center justify-center rounded-md bg-gradient-to-br from-[#6B7BFF] to-[#4F5BF0] text-white">
            <Terminal className="h-3.5 w-3.5" />
          </span>
          <span className="text-[15px] font-semibold tracking-[-0.01em] text-[#111111]">
            CI-Healer
          </span>
        </div>

        <div className="flex items-center gap-6">
          <a
            href={GITHUB_REPO_URL}
            target="_blank"
            rel="noreferrer"
            className="transition-colors hover:text-[#111111]"
          >
            GitHub
          </a>
          <a
            href={installUrl}
            target="_blank"
            rel="noreferrer"
            className="transition-colors hover:text-[#111111]"
          >
            Install on GitHub
          </a>
        </div>
      </div>
    </footer>
  );
}
