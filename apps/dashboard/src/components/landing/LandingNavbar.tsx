import { Menu, Terminal, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { API_BASE_URL } from "../../store/baseApi";

const NAV_LINKS = [
  { label: "How it works", href: "#how-it-works" },
  { label: "Guardrails", href: "#guardrails" },
];

export function LandingNavbar({ isAuthenticated }: { isAuthenticated: boolean }) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const signInUrl = `${API_BASE_URL}/api/auth/github`;

  return (
    <header className="sticky top-0 z-50 w-full border-b border-[#E8E8E4] bg-[#FAFAF8]/90 backdrop-blur-md">
      <div className="mx-auto flex h-[64px] max-w-[1216px] items-center justify-between px-6">
        <Link to="/" className="flex items-center gap-2">
          <span className="flex h-6 w-6 items-center justify-center rounded-md bg-gradient-to-br from-[#6B7BFF] to-[#4F5BF0] text-white">
            <Terminal className="h-3.5 w-3.5" />
          </span>
          <span className="text-[15px] font-semibold tracking-[-0.01em] text-[#111111]">
            CI-Healer
          </span>
        </Link>

        <nav aria-label="Primary" className="hidden items-center gap-7 md:flex">
          {NAV_LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="text-[15px] text-[#555555] transition-colors hover:text-[#111111]"
            >
              {link.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          {isAuthenticated ? (
            <Link
              to="/dashboard"
              className="hidden h-[36px] items-center rounded-full border border-[#E8E8E4] bg-white px-4 text-[14px] font-medium text-[#111111] transition-colors hover:bg-[#F4F4F0] md:inline-flex"
            >
              Open Dashboard
            </Link>
          ) : (
            <a
              href={signInUrl}
              className="hidden h-[36px] items-center rounded-full border border-[#E8E8E4] bg-white px-4 text-[14px] font-medium text-[#111111] transition-colors hover:bg-[#F4F4F0] md:inline-flex"
            >
              Sign in with GitHub
            </a>
          )}

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#E8E8E4] bg-white text-[#111111] transition-colors hover:bg-[#F4F4F0] md:hidden"
            aria-label="Toggle navigation menu"
          >
            {mobileMenuOpen ? (
              <X className="h-4 w-4" />
            ) : (
              <Menu className="h-4 w-4" />
            )}
          </button>
        </div>
      </div>

      {mobileMenuOpen ? (
        <div className="border-t border-[#E8E8E4] bg-[#FAFAF8] px-6 py-4 md:hidden">
          <nav className="flex flex-col gap-3 rounded-xl border border-[#E8E8E4] bg-white p-4">
            {NAV_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={() => setMobileMenuOpen(false)}
                className="text-[15px] text-[#555555] hover:text-[#111111]"
              >
                {link.label}
              </a>
            ))}
            {isAuthenticated ? (
              <Link
                to="/dashboard"
                onClick={() => setMobileMenuOpen(false)}
                className="mt-1 inline-flex h-[36px] items-center justify-center rounded-full border border-[#E8E8E4] bg-white px-4 text-[14px] font-medium text-[#111111] hover:bg-[#F4F4F0]"
              >
                Open Dashboard
              </Link>
            ) : (
              <a
                href={signInUrl}
                className="mt-1 inline-flex h-[36px] items-center justify-center rounded-full border border-[#E8E8E4] bg-white px-4 text-[14px] font-medium text-[#111111] hover:bg-[#F4F4F0]"
              >
                Sign in with GitHub
              </a>
            )}
          </nav>
        </div>
      ) : null}
    </header>
  );
}
