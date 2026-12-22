import { Link } from "react-router";
import { GITHUB_APP_SLUG, GITHUB_REPO_URL } from "../../store/baseApi";
import { BrandLogo } from "../ui/BrandLogo";

export function LandingFooter() {
  const installUrl = `https://github.com/apps/${GITHUB_APP_SLUG}/installations/new`;

  return (
    <footer className="border-t border-[#E8E8E4] bg-white py-8">
      <div className="mx-auto flex max-w-[1216px] flex-col items-center justify-between gap-4 px-6 text-[14px] text-[#6B6B6B] sm:flex-row">
        <Link to="/" className="flex items-center">
          <BrandLogo />
        </Link>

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
