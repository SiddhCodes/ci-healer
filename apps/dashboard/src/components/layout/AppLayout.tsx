import { Terminal } from "lucide-react";
import { useMemo, useState } from "react";
import {
  Link,
  Outlet,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router";
import { useGetMeQuery, useLogoutMutation } from "../../store/authApi";
import { API_BASE_URL } from "../../store/baseApi";
import { useGetInstallationsQuery } from "../../store/installationsApi";
import { useGetRunsQuery } from "../../store/runsApi";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";

export interface AppOutletContext {
  selectedRepo: string;
  setSelectedRepo: (repo: string) => void;
  hasActiveRuns: boolean;
}

export function AppLayout() {
  const { data: me, isLoading: isMeLoading, isError: isMeError } =
    useGetMeQuery();
  const { data: instData } = useGetInstallationsQuery(undefined, { skip: !me });
  const { data: runsPreview } = useGetRunsQuery(
    { page: 1, limit: 20 },
    { skip: !me },
  );
  const [logout, { isLoading: isLoggingOut }] = useLogoutMutation();

  const [selectedRepo, setSelectedRepo] = useState<string>("all");
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const location = useLocation();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const activeTab = searchParams.get("tab");

  const hasActiveRuns = useMemo(
    () =>
      (runsPreview?.runs ?? []).some(
        (run) => run.status === "queued" || run.status === "processing",
      ),
    [runsPreview],
  );

  const installedRepos = useMemo(() => {
    const installations = instData?.installations ?? me?.installations ?? [];
    const names = new Set<string>();
    for (const inst of installations) {
      for (const repo of inst.repositories) {
        names.add(repo.fullName);
      }
    }
    return [...names].sort();
  }, [instData, me]);

  const handleLogout = async () => {
    try {
      await logout().unwrap();
    } catch {
      // Navigate back to landing even if the session was already invalidated.
    } finally {
      navigate("/");
    }
  };

  if (isMeLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#ffffff] text-[14px] text-[#666666]">
        Loading workspace...
      </div>
    );
  }

  if (isMeError || !me) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#fafafa] px-6">
        <div className="w-full max-w-md rounded-[8px] border border-[#ebebeb] bg-[#ffffff] p-8 text-center">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-[8px] bg-[#171717] text-white">
            <Terminal className="h-5 w-5" />
          </div>
          <h1 className="mt-4 text-[20px] font-semibold tracking-[-0.02em] text-[#171717]">
            Sign in to CI-Healer
          </h1>
          <p className="mt-2 text-[14px] leading-[21px] text-[#666666]">
            Connect your GitHub account to inspect failed workflow diagnoses,
            configure repository guardrails, and manage BYOK keys.
          </p>
          <div className="mt-6 flex flex-col gap-2.5">
            <a
              href={`${API_BASE_URL}/api/auth/github`}
              className="inline-flex h-9 items-center justify-center rounded-[6px] bg-[#171717] px-4 text-[14px] font-medium text-white transition hover:bg-[#333333]"
            >
              Sign in with GitHub
            </a>
            <Link
              to="/"
              className="inline-flex h-9 items-center justify-center rounded-[6px] border border-[#ebebeb] bg-[#ffffff] px-4 text-[14px] font-medium text-[#171717] transition hover:bg-[#f2f2f2]"
            >
              Back to Home
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const pageTitle = location.pathname.startsWith("/settings")
    ? "Settings"
    : activeTab === "runs"
      ? "Diagnosis Runs"
      : "Overview";

  return (
    <div className="flex min-h-screen bg-[#ffffff] text-[#171717]">
      {/* Desktop Left Sidebar (256px) */}
      <aside className="hidden h-screen w-[256px] shrink-0 border-r border-[#ebebeb] bg-[#ffffff] lg:sticky lg:top-0 lg:flex lg:flex-col">
        <Sidebar
          user={me.user}
          pathname={location.pathname}
          activeTab={activeTab}
          hasActiveRuns={hasActiveRuns}
          isLoggingOut={isLoggingOut}
          onLogout={handleLogout}
        />
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileSidebarOpen ? (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/30"
            onClick={() => setMobileSidebarOpen(false)}
          />
          <aside className="relative z-10 h-full w-[256px] border-r border-[#ebebeb] bg-[#ffffff]">
            <Sidebar
              user={me.user}
              pathname={location.pathname}
              activeTab={activeTab}
              hasActiveRuns={hasActiveRuns}
              isLoggingOut={isLoggingOut}
              onLogout={handleLogout}
              onNavigate={() => setMobileSidebarOpen(false)}
            />
          </aside>
        </div>
      ) : null}

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col bg-[#fafafa]">
        <Topbar
          installedRepos={installedRepos}
          selectedRepo={selectedRepo}
          pageTitle={pageTitle}
          onSelectRepo={(repo) => {
            setSelectedRepo(repo);
            if (!location.pathname.startsWith("/dashboard")) {
              navigate("/dashboard");
            }
          }}
          onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
        />

        <main className="flex-1">
          <Outlet
            context={
              {
                selectedRepo,
                setSelectedRepo,
                hasActiveRuns,
              } satisfies AppOutletContext
            }
          />
        </main>
      </div>
    </div>
  );
}
