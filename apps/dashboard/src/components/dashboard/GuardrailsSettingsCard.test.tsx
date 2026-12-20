import type { InstallationDto } from "@ci-healer/shared";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { GuardrailsSettingsCard } from "./GuardrailsSettingsCard";

const mockUpdateSettings = vi.fn();

vi.mock("../../store/settingsApi", () => ({
  useUpdateInstallationSettingsMutation: () => [
    mockUpdateSettings,
    { isLoading: false, error: undefined },
  ],
}));

const sampleInstallation: InstallationDto = {
  installationId: 98765,
  accountLogin: "acme",
  accountType: "Organization",
  ownerGithubId: "101",
  repositorySelection: "selected",
  repositories: [{ id: 1, fullName: "acme/ci-healer", private: true }],
  suspendedAt: null,
  settings: {
    autoDraftPr: true,
    protectedPaths: [".env*", "pnpm-lock.yaml"],
    allowedCategories: [],
  },
};

describe("GuardrailsSettingsCard", () => {
  it("toggles allowedCategories pills and submits updated settings payload", async () => {
    mockUpdateSettings.mockReturnValue({
      unwrap: vi.fn().mockResolvedValue({ installation: sampleInstallation }),
    });

    render(<GuardrailsSettingsCard installation={sampleInstallation} />);

    const allButton = screen.getByRole("button", { name: "All categories" });
    expect(allButton).toHaveAttribute("aria-pressed", "true");

    const typeErrorBtn = screen.getByRole("button", { name: "Type Error" });
    const lintErrorBtn = screen.getByRole("button", { name: "Lint Error" });

    fireEvent.click(typeErrorBtn);
    fireEvent.click(lintErrorBtn);

    expect(allButton).toHaveAttribute("aria-pressed", "false");
    expect(typeErrorBtn).toHaveAttribute("aria-pressed", "true");
    expect(lintErrorBtn).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: "Save Guardrails" }));

    await waitFor(() => {
      expect(mockUpdateSettings).toHaveBeenCalledWith({
        installationId: 98765,
        settings: {
          autoDraftPr: true,
          protectedPaths: [".env*", "pnpm-lock.yaml"],
          allowedCategories: ["type_error", "lint_error"],
        },
      });
    });
  });

  it("handles rejected save mutations gracefully without unhandled rejections", async () => {
    mockUpdateSettings.mockReturnValue({
      unwrap: vi.fn().mockRejectedValue({ data: { error: "Forbidden" } }),
    });

    render(<GuardrailsSettingsCard installation={sampleInstallation} />);

    fireEvent.click(screen.getByRole("button", { name: "Save Guardrails" }));

    await waitFor(() => {
      expect(mockUpdateSettings).toHaveBeenCalled();
    });
    expect(screen.queryByText("Saved")).not.toBeInTheDocument();
  });
});
