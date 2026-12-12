import type { WatchlistEntry } from "@shared/types";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createWatchlistEntry,
  deleteWatchlistEntry,
  getWatchlistEntries,
  updateWatchlistEntry,
} from "@/client/api/client";
import { CompaniesPage } from "./CompaniesPage";

vi.mock("@/client/api/client", () => ({
  getWatchlistEntries: vi.fn(),
  createWatchlistEntry: vi.fn(),
  updateWatchlistEntry: vi.fn(),
  deleteWatchlistEntry: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const entry = (overrides: Partial<WatchlistEntry>): WatchlistEntry => ({
  id: "id-1",
  atsType: "ashby",
  companyName: "Wealthsimple",
  careerUrl: "https://jobs.ashbyhq.com/wealthsimple",
  enabled: true,
  lastScrapedAt: null,
  lastJobCount: 0,
  lastError: null,
  createdAt: "2026-12-05T00:00:00.000Z",
  updatedAt: "2026-12-05T00:00:00.000Z",
  ...overrides,
});

const renderPage = () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return render(<CompaniesPage />, { wrapper });
};

describe("CompaniesPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getWatchlistEntries).mockResolvedValue({
      entries: [
        entry({}),
        entry({
          id: "id-2",
          atsType: "custom",
          companyName: "Nuvei",
          careerUrl: "https://nuvei.com/careers",
          enabled: false,
        }),
      ],
    });
  });

  it("lists the companies with their platform and enabled state", async () => {
    renderPage();

    expect(await screen.findByText("Wealthsimple")).toBeTruthy();
    expect(screen.getByText("Nuvei")).toBeTruthy();
    expect(
      screen.getByText(
        "2 companies, 1 enabled. Enabled companies are read on each pipeline run.",
      ),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("switch", { name: "Enable Nuvei" })
        .getAttribute("aria-checked"),
    ).toBe("false");
  });

  it("adds a company with the entered name and URL", async () => {
    vi.mocked(createWatchlistEntry).mockResolvedValue(entry({ id: "id-3" }));
    renderPage();
    await screen.findByText("Nuvei");

    fireEvent.change(screen.getByLabelText("Company"), {
      target: { value: "Acme" },
    });
    fireEvent.change(screen.getByLabelText("Careers or job board URL"), {
      target: { value: "https://acme.example/careers" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add company" }));

    await waitFor(() => {
      expect(createWatchlistEntry).toHaveBeenCalledWith({
        atsType: "custom",
        companyName: "Acme",
        careerUrl: "https://acme.example/careers",
      });
    });
  });

  it("asks for confirmation before deleting a company", async () => {
    vi.mocked(deleteWatchlistEntry).mockResolvedValue(undefined);
    renderPage();
    await screen.findByText("Nuvei");

    fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[1]);
    expect(await screen.findByText("Remove Nuvei?")).toBeTruthy();
    expect(deleteWatchlistEntry).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => {
      expect(deleteWatchlistEntry).toHaveBeenCalledWith("id-2");
    });
  });

  it("changes the enabled state through the update API", async () => {
    vi.mocked(updateWatchlistEntry).mockResolvedValue(
      entry({ enabled: false }),
    );
    renderPage();
    await screen.findByText("Wealthsimple");

    fireEvent.click(
      screen.getByRole("switch", { name: "Enable Wealthsimple" }),
    );
    await waitFor(() => {
      expect(updateWatchlistEntry).toHaveBeenCalledWith("id-1", {
        enabled: false,
      });
    });
  });
});
