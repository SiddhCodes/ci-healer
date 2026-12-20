import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { QuotaCard } from "./QuotaCard";

describe("QuotaCard", () => {
  it("renders free tier quota, reset date, and add API key CTA", () => {
    render(
      <MemoryRouter>
        <QuotaCard
          plan="free"
          hasCustomKey={false}
          quotaUsed={5}
          quotaLimit={20}
          quotaResetAt="2027-01-01T00:00:00.000Z"
          repoCount={2}
          totalAnalyzed={10}
          totalPrsOpened={4}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("Free · Add API Key")).toBeInTheDocument();
    expect(screen.getByText("5 / 20")).toBeInTheDocument();
    expect(screen.getByText("Resets Jan 1 (UTC)")).toBeInTheDocument();
    expect(screen.queryByText("BYOK Unlimited")).not.toBeInTheDocument();
  });

  it("shows exhausted free quota warning when limit is reached", () => {
    render(
      <MemoryRouter>
        <QuotaCard
          plan="free"
          hasCustomKey={false}
          quotaUsed={20}
          quotaLimit={20}
          repoCount={1}
          totalAnalyzed={20}
          totalPrsOpened={8}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("20 / 20")).toBeInTheDocument();
    expect(screen.getByText(/Free monthly quota reached/i)).toBeInTheDocument();
  });

  it("renders unlimited quota when own Gemini API key (BYOK) is active", () => {
    render(
      <MemoryRouter>
        <QuotaCard
          plan="byok"
          hasCustomKey
          quotaUsed={37}
          quotaLimit={null}
          repoCount={3}
          totalAnalyzed={37}
          totalPrsOpened={15}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("BYOK Active")).toBeInTheDocument();
    expect(screen.getByText("37 / ∞")).toBeInTheDocument();
    expect(
      screen.getByText("Unlimited runs via your Gemini API key"),
    ).toBeInTheDocument();
  });
});
