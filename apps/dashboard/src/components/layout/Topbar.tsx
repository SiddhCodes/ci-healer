import { ChevronsUpDown, Menu, Plus, Settings } from "lucide-react";
import { Link } from "react-router";
import { GITHUB_APP_SLUG } from "../../store/baseApi";
import { BrandMark } from "../ui/BrandLogo";

interface TopbarProps {
  installedRepos: string[];
  selectedRepo: string;
  pageTitle: string;
  onSelectRepo: (repo: string) => void;
  onOpenMobileSidebar: () => void;
}

export function Topbar({
  installedRepos,
  selectedRepo,
  pageTitle,
  onSelectRepo,
  onOpenMobileSidebar,
}: TopbarProps) {
  const installUrl = `https://github.com/apps/${GITHUB_APP_SLUG}/installations/new`;

  return (
    <header className="sticky top-0 z-30 flex h-[55px] items-center justify-between border-b border-[#ebebeb] bg-[#ffffff] px-4 sm:px-6">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onOpenMobileSidebar}
          className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] border border-[#ebebeb] bg-[#ffffff] text-[#171717] hover:bg-[#f2f2f2] lg:hidden"
          aria-label="Open sidebar"
        >
          <Menu className="h-4 w-4" />
        </button>

        <Link
          to="/"
          aria-label="CI-Healer home"
          className="inline-flex items-center lg:hidden"
        >
          <BrandMark size="sm" />
        </Link>

        <div className="relative flex items-center">
          <select
            aria-label="Repository filter"
            value={selectedRepo}
            onChange={(e) => onSelectRepo(e.target.value)}
            className="h-8 appearance-none rounded-[6px] border border-[#ebebeb] bg-[#ffffff] pl-2.5 pr-7 text-[13px] font-medium text-[#171717] transition hover:bg-[#f2f2f2] focus:outline-none"
          >
            <option value="all">All Repositories</option>
            {installedRepos.map((repo) => (
              <option key={repo} value={repo}>
                {repo}
              </option>
            ))}
          </select>
          <ChevronsUpDown className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-[#8f8f8f]" />
        </div>
      </div>

      <div className="hidden text-[14px] font-medium text-[#171717] sm:block">
        {pageTitle}
      </div>

      <div className="flex items-center gap-2">
        <a
          href={installUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[#ebebeb] bg-[#ffffff] px-3 text-[13px] font-medium text-[#171717] transition hover:bg-[#f2f2f2]"
        >
          <Plus className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Add Repository</span>
        </a>
        <Link
          to="/settings"
          className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[#ebebeb] bg-[#ffffff] px-3 text-[13px] font-medium text-[#171717] transition hover:bg-[#f2f2f2]"
        >
          <Settings className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Settings</span>
        </Link>
      </div>
    </header>
  );
}
