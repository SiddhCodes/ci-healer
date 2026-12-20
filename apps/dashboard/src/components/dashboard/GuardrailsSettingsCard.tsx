import {
  FailureCategoryEnum,
  type FailureCategory,
  type InstallationDto,
} from "@ci-healer/shared";
import { Loader2, Plus, X } from "lucide-react";
import { useState } from "react";
import { useUpdateInstallationSettingsMutation } from "../../store/settingsApi";
import { formatCategoryLabel } from "../ui/Badge";
import { Button } from "../ui/Button";

export function GuardrailsSettingsCard({
  installation,
}: {
  installation: InstallationDto;
}) {
  const [autoDraftPr, setAutoDraftPr] = useState(
    installation.settings.autoDraftPr,
  );
  const [protectedPaths, setProtectedPaths] = useState<string[]>(
    installation.settings.protectedPaths,
  );
  const [allowedCategories, setAllowedCategories] = useState<FailureCategory[]>(
    () =>
      (installation.settings.allowedCategories ?? []).filter(
        (cat): cat is FailureCategory =>
          FailureCategoryEnum.options.includes(cat as FailureCategory),
      ),
  );
  const [newPath, setNewPath] = useState("");
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const [updateSettings, { isLoading, error }] =
    useUpdateInstallationSettingsMutation();

  const handleAddPath = () => {
    const trimmed = newPath.trim();
    if (!trimmed || protectedPaths.includes(trimmed)) return;
    setProtectedPaths([...protectedPaths, trimmed]);
    setNewPath("");
  };

  const toggleCategory = (category: FailureCategory) => {
    setAllowedCategories((prev) =>
      prev.includes(category)
        ? prev.filter((item) => item !== category)
        : [...prev, category],
    );
  };

  const handleSave = async () => {
    setSavedNotice(null);
    try {
      await updateSettings({
        installationId: installation.installationId,
        settings: {
          autoDraftPr,
          protectedPaths,
          allowedCategories,
        },
      }).unwrap();
      setSavedNotice("Saved");
    } catch {
      // Error feedback renders via RTK Query's `error` state below.
    }
  };

  return (
    <div className="rounded-[8px] border border-[#ebebeb] bg-[#ffffff] p-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ebebeb] pb-3">
        <div>
          <h3 className="text-[14px] font-semibold text-[#171717]">
            @{installation.accountLogin}
          </h3>
          <p className="text-[12px] text-[#666666] tabular-nums">
            Installation #{installation.installationId} ·{" "}
            {installation.repositories.length} connected repositories
          </p>
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] font-medium text-[#171717]">
          <input
            type="checkbox"
            checked={autoDraftPr}
            onChange={(e) => setAutoDraftPr(e.target.checked)}
            className="h-4 w-4 rounded border-[#ebebeb] text-[#171717] focus:ring-[#0070f3]"
          />
          Auto Draft PRs
        </label>
      </div>

      <div className="mt-4">
        <label className="block text-[12px] font-medium text-[#666666]">
          Protected Paths (Never Modified by Draft PRs)
        </label>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {protectedPaths.map((path) => (
            <span
              key={path}
              className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#ebebeb] bg-[#fafafa] px-2 py-1 font-mono text-[12px] text-[#171717]"
            >
              {path}
              <button
                type="button"
                onClick={() =>
                  setProtectedPaths(protectedPaths.filter((p) => p !== path))
                }
                className="text-[#8f8f8f] hover:text-[#b91c1c]"
                aria-label={`Remove ${path}`}
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>

        <div className="mt-3 flex gap-2">
          <input
            type="text"
            value={newPath}
            onChange={(e) => setNewPath(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleAddPath();
              }
            }}
            placeholder="Add glob (e.g., .github/**, infra/**)"
            className="h-[36px] flex-1 rounded-[6px] border border-[#ebebeb] bg-[#ffffff] px-3 font-mono text-[12px] text-[#171717] placeholder:text-[#8f8f8f] focus:border-[#c9c9c9] focus:outline-none"
          />
          <Button
            variant="secondary"
            onClick={handleAddPath}
            className="h-[36px]"
          >
            <Plus className="h-3.5 w-3.5" />
            Add
          </Button>
        </div>
      </div>

      <div className="mt-4">
        <label className="block text-[12px] font-medium text-[#666666]">
          Allowed Auto-Fix Failure Categories
        </label>
        <p className="mt-0.5 text-[11px] text-[#8f8f8f]">
          Leave on &quot;All categories&quot; to permit Draft PRs for any
          auto-fixable failure, or restrict to selected categories.
        </p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <button
            type="button"
            aria-pressed={allowedCategories.length === 0}
            onClick={() => setAllowedCategories([])}
            className={`inline-flex h-7 items-center rounded-[6px] border px-2.5 text-[12px] font-medium transition ${
              allowedCategories.length === 0
                ? "border-[#171717] bg-[#171717] text-white"
                : "border-[#ebebeb] bg-[#ffffff] text-[#666666] hover:bg-[#f2f2f2] hover:text-[#171717]"
            }`}
          >
            All categories
          </button>
          {FailureCategoryEnum.options.map((category) => {
            const active = allowedCategories.includes(category);
            return (
              <button
                key={category}
                type="button"
                aria-pressed={active}
                onClick={() => toggleCategory(category)}
                className={`inline-flex h-7 items-center rounded-[6px] border px-2.5 text-[12px] font-medium transition ${
                  active
                    ? "border-[#171717] bg-[#171717] text-white"
                    : "border-[#ebebeb] bg-[#ffffff] text-[#666666] hover:bg-[#f2f2f2] hover:text-[#171717]"
                }`}
              >
                {formatCategoryLabel(category)}
              </button>
            );
          })}
        </div>
      </div>

      {error ? (
        <p className="mt-3 text-[12px] text-[#b91c1c]">
          Failed to save settings. Check your permissions and try again.
        </p>
      ) : null}

      <div className="mt-4 flex items-center justify-end gap-3 border-t border-[#ebebeb] pt-3">
        {savedNotice ? (
          <span className="text-[12px] font-medium text-[#0070f3]">
            {savedNotice}
          </span>
        ) : null}
        <Button
          variant="primary"
          onClick={() => void handleSave()}
          disabled={isLoading}
        >
          {isLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
          Save Guardrails
        </Button>
      </div>
    </div>
  );
}
