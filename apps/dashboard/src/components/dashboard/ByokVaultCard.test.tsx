import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ByokVaultCard } from "./ByokVaultCard";

const mockSaveByokKey = vi.fn();
const mockRemoveByokKey = vi.fn();

vi.mock("../../store/authApi", () => ({
  useSaveByokKeyMutation: () => [mockSaveByokKey, { isLoading: false }],
  useRemoveByokKeyMutation: () => [mockRemoveByokKey, { isLoading: false }],
}));

describe("ByokVaultCard", () => {
  beforeEach(() => {
    mockSaveByokKey.mockReset();
    mockRemoveByokKey.mockReset();
  });

  it("displays API error message when removing a BYOK key rejects", async () => {
    mockRemoveByokKey.mockReturnValue({
      unwrap: vi.fn().mockRejectedValue({
        data: { error: "Unable to remove key right now" },
      }),
    });

    render(<ByokVaultCard hasCustomKey />);

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));

    await waitFor(() => {
      expect(
        screen.getByText("Unable to remove key right now"),
      ).toBeInTheDocument();
    });
    expect(
      screen.queryByText("Custom Gemini API key removed."),
    ).not.toBeInTheDocument();
  });

  it("displays fallback error message when removing a BYOK key fails without response error", async () => {
    mockRemoveByokKey.mockReturnValue({
      unwrap: vi.fn().mockRejectedValue(new Error("Network error")),
    });

    render(<ByokVaultCard hasCustomKey />);

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));

    await waitFor(() => {
      expect(
        screen.getByText("Failed to remove Gemini API key."),
      ).toBeInTheDocument();
    });
  });
});
