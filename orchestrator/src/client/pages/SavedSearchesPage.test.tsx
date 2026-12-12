import type { SavedSearch } from "@shared/types";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createSavedSearch,
  deleteSavedSearch,
  getSavedSearches,
  updateSavedSearch,
} from "@/client/api/client";
import { SavedSearchesPage } from "./SavedSearchesPage";

vi.mock("@/client/api/client", () => ({
  getSavedSearches: vi.fn(),
  createSavedSearch: vi.fn(),
  updateSavedSearch: vi.fn(),
  deleteSavedSearch: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const search = (overrides: Partial<SavedSearch> = {}): SavedSearch => ({
  id: "s1",
  name: "Toronto software",
  provinces: ["ON"],
  cities: [],
  remoteOk: false,
  categories: ["Software"],
  keywords: [],
  excludeWords: [],
  enabled: true,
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
  return render(<SavedSearchesPage />, { wrapper });
};

describe("SavedSearchesPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getSavedSearches).mockResolvedValue({
      searches: [search()],
    });
    vi.mocked(createSavedSearch).mockResolvedValue(search({ id: "new" }));
    vi.mocked(updateSavedSearch).mockResolvedValue(search());
    vi.mocked(deleteSavedSearch).mockResolvedValue(undefined);
  });

  it("lists saved searches with their criteria", async () => {
    renderPage();

    expect(await screen.findByText("Toronto software")).toBeTruthy();
    expect(screen.getByText(/ON · categories: Software/)).toBeTruthy();
  });

  it("creates a search from the form and sends comma-separated terms as arrays", async () => {
    renderPage();
    await screen.findByText("Toronto software");

    fireEvent.click(screen.getByRole("button", { name: "New saved search" }));
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Waterloo data" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "Ontario" }));
    fireEvent.change(screen.getByLabelText("Cities"), {
      target: { value: "Waterloo, Kitchener" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save search" }));

    await waitFor(() => expect(createSavedSearch).toHaveBeenCalledTimes(1));
    expect(vi.mocked(createSavedSearch).mock.calls[0][0]).toMatchObject({
      name: "Waterloo data",
      provinces: ["ON"],
      cities: ["Waterloo", "Kitchener"],
      enabled: true,
    });
  });

  it("does not call the API when the form has no criteria", async () => {
    renderPage();
    await screen.findByText("Toronto software");

    fireEvent.click(screen.getByRole("button", { name: "New saved search" }));
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Empty" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save search" }));

    expect((await screen.findByRole("alert")).textContent).toMatch(/pick/i);
    expect(createSavedSearch).not.toHaveBeenCalled();
  });

  it("toggles a search's enabled state", async () => {
    renderPage();
    await screen.findByText("Toronto software");

    fireEvent.click(
      screen.getByRole("switch", { name: "Enable Toronto software" }),
    );

    await waitFor(() =>
      expect(updateSavedSearch).toHaveBeenCalledWith("s1", { enabled: false }),
    );
  });

  it("deletes a search after confirmation", async () => {
    renderPage();
    await screen.findByText("Toronto software");

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(deleteSavedSearch).toHaveBeenCalledWith("s1"));
  });
});
