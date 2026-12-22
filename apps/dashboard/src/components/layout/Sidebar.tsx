import type { UserProfileDto } from "@ci-healer/shared";
import {
  Bell,
  ExternalLink,
  KeyRound,
  LayoutGrid,
  ListChecks,
  LogOut,
  Search,
  X,
} from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { Link } from "react-router";
import { useEventStream } from "../../hooks/useEventStream";
import { useKeyboardShortcut } from "../../hooks/useKeyboardShortcut";
import { GITHUB_APP_SLUG } from "../../store/baseApi";
import { BrandLogo } from "../ui/BrandLogo";

interface SidebarProps {
  user: UserProfileDto;
  pathname: string;
  activeTab: string | null;
  hasActiveRuns: boolean;
  isLoggingOut: boolean;
  onLogout: () => Promise<void>;
  onNavigate?: () => void;
}

export function Sidebar({
  user,
  pathname,
  activeTab,
  hasActiveRuns,
  isLoggingOut,
  onLogout,
  onNavigate,
}: SidebarProps) {
  const { sseStatus, statusDotClass } = useEventStream();
  const [sidebarSearch, setSidebarSearch] = useState("");
  const [byokDismissed, setByokDismissed] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const installUrl = `https://github.com/apps/${GITHUB_APP_SLUG}/installations/new`;

  const focusSidebarSearch = useCallback(() => {
    searchInputRef.current?.focus();
  }, []);
  useKeyboardShortcut("f", focusSidebarSearch);

  const query = sidebarSearch.trim().toLowerCase();
  const navItems = [
    {
      label: "Overview",
      to: "/dashboard",
      icon: LayoutGrid,
      external: false,
      isActive: pathname === "/dashboard" && activeTab !== "runs",
    },
    {
      label: "Diagnosis Runs",
      to: "/dashboard?tab=runs",
      icon: ListChecks,
      external: false,
      isActive: pathname === "/dashboard" && activeTab === "runs",
    },
    {
      label: "BYOK & Guardrails",
      to: "/settings",
      icon: KeyRound,
      external: false,
      isActive: pathname.startsWith("/settings"),
    },
    {
      label: "Install on GitHub",
      to: installUrl,
      icon: ExternalLink,
      external: true,
      isActive: false,
    },
  ].filter((item) => !query || item.label.toLowerCase().includes(query));

  return (
    <div className="flex h-full flex-col bg-[#ffffff]">
      {/* Brand Header (h-55px, aligned with Topbar) */}
      <div className="flex h-[55px] shrink-0 items-center justify-between border-b border-[#ebebeb] px-4">
        <Link
          to="/"
          onClick={onNavigate}
          className="inline-flex items-center transition-opacity hover:opacity-80"
        >
          <BrandLogo />
        </Link>
      </div>

      {/* Workspace Switcher */}
      <div className="flex h-[50px] shrink-0 items-center justify-between border-b border-[#ebebeb] px-3">
        <Link
          to="/dashboard"
          onClick={onNavigate}
          className="flex min-w-0 items-center gap-2 rounded-[6px] px-1.5 py-1 transition hover:bg-[#f2f2f2]"
        >
          {user.avatarUrl ? (
            <img
              src={user.avatarUrl}
              alt={user.username}
              className="h-5 w-5 shrink-0 rounded-full border border-[#ebebeb]"
            />
          ) : (
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#171717] text-[10px] font-semibold text-white">
              {user.username.slice(0, 1).toUpperCase()}
            </span>
          )}
          <span className="truncate text-[14px] font-medium text-[#171717]">
            {user.username}
          </span>
          <span className="inline-flex h-5 shrink-0 items-center rounded-full bg-[#f2f2f2] px-2 text-[12px] font-medium text-[#4d4d4d]">
            {user.plan === "byok" || user.hasCustomKey ? "BYOK" : "Free"}
          </span>
        </Link>
      </div>

      {/* Sidebar Search */}
      <div className="px-3 pt-3">
        <div className="flex h-[36px] items-center gap-2 rounded-[6px] border border-[#ebebeb] bg-[#ffffff] px-2.5 focus-within:border-[#c9c9c9]">
          <Search className="h-3.5 w-3.5 shrink-0 text-[#8f8f8f]" />
          <input
            ref={searchInputRef}
            type="text"
            value={sidebarSearch}
            onChange={(e) => setSidebarSearch(e.target.value)}
            placeholder="Find"
            className="w-full bg-transparent text-[13px] text-[#171717] placeholder:text-[#8f8f8f] focus:outline-none"
          />
          <kbd className="inline-flex h-5 items-center rounded border border-[#ebebeb] bg-[#fafafa] px-1.5 font-mono text-[11px] text-[#8f8f8f]">
            F
          </kbd>
        </div>
      </div>

      {/* Navigation (4 functional items only) */}
      <div className="flex-1 overflow-y-auto px-3 py-3">
        <nav className="space-y-0.5" aria-label="Workspace navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            if (item.external) {
              return (
                <a
                  key={item.to}
                  href={item.to}
                  target="_blank"
                  rel="noreferrer"
                  onClick={onNavigate}
                  className="flex h-[36px] items-center gap-2.5 rounded-[6px] px-2.5 text-[14px] text-[#666666] transition hover:bg-[#f2f2f2] hover:text-[#171717]"
                >
                  <Icon className="h-4 w-4 text-[#8f8f8f]" />
                  <span>{item.label}</span>
                </a>
              );
            }

            return (
              <Link
                key={item.to}
                to={item.to}
                onClick={onNavigate}
                className={`flex h-[36px] items-center gap-2.5 rounded-[6px] px-2.5 text-[14px] transition ${
                  item.isActive
                    ? "bg-[#f2f2f2] font-medium text-[#171717]"
                    : "text-[#666666] hover:bg-[#f2f2f2] hover:text-[#171717]"
                }`}
              >
                <Icon className="h-4 w-4 text-[#8f8f8f]" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Bottom Pinned BYOK Card */}
      {!byokDismissed && user.plan !== "byok" && !user.hasCustomKey ? (
        <div className="px-3 pb-3">
          <div className="relative rounded-[8px] border border-[#ebebeb] bg-[#ffffff] p-3">
            <button
              type="button"
              onClick={() => setByokDismissed(true)}
              aria-label="Dismiss BYOK prompt"
              className="absolute right-2.5 top-2.5 text-[#8f8f8f] hover:text-[#171717]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
            <p className="text-[13px] font-semibold text-[#171717]">
              Bring Your Own Key
            </p>
            <p className="mt-1 text-[12px] leading-[17px] text-[#666666]">
              Unlock unlimited CI diagnoses with your own AES-256-GCM encrypted
              Gemini API key.
            </p>
            <Link
              to="/settings"
              onClick={onNavigate}
              className="mt-3 flex h-8 w-full items-center justify-center rounded-[6px] bg-[#171717] text-[13px] font-medium text-white transition hover:bg-[#333333]"
            >
              Configure BYOK
            </Link>
          </div>
        </div>
      ) : null}

      {/* User Footer (h-48px) */}
      <div className="flex h-[48px] shrink-0 items-center justify-between border-t border-[#ebebeb] px-3">
        <div className="flex min-w-0 items-center gap-2">
          {user.avatarUrl ? (
            <img
              src={user.avatarUrl}
              alt={user.username}
              className="h-6 w-6 rounded-full border border-[#ebebeb]"
            />
          ) : null}
          <span className="truncate text-[13px] font-medium text-[#171717]">
            @{user.username}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <Link
            to="/dashboard?tab=runs"
            onClick={onNavigate}
            title={
              sseStatus === "connected"
                ? hasActiveRuns
                  ? "SSE Live: active diagnosis in progress"
                  : "SSE Live: connected"
                : "SSE stream reconnecting"
            }
            className="relative inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[#666666] hover:bg-[#f2f2f2] hover:text-[#171717]"
          >
            <Bell className="h-4 w-4" />
            <span
              className={`absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full ${statusDotClass}`}
            />
          </Link>
          <button
            type="button"
            onClick={() => void onLogout()}
            disabled={isLoggingOut}
            title="Sign out"
            className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[#666666] hover:bg-[#f2f2f2] hover:text-[#171717]"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
