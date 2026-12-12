import * as api from "@client/api";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ScrapeScheduleCard } from "./ScrapeScheduleCard";

vi.mock("@client/api", () => ({
  getScrapeSchedule: vi.fn(),
  updateScrapeSchedule: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

describe("ScrapeScheduleCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows the saved state and saves a change when toggled", async () => {
    vi.mocked(api.getScrapeSchedule).mockResolvedValue({
      enabled: false,
      intervalHours: 12,
      nextRunAt: null,
    });
    vi.mocked(api.updateScrapeSchedule).mockResolvedValue({
      enabled: true,
      intervalHours: 12,
      nextRunAt: "2026-12-07T00:00:00.000Z",
    });

    render((<ScrapeScheduleCard />) as React.ReactElement);

    const toggle = await screen.findByRole("switch", {
      name: /turn company scrape schedule on or off/i,
    });
    await waitFor(() => expect(toggle).not.toBeDisabled());
    expect(toggle).not.toBeChecked();

    fireEvent.click(toggle);

    await waitFor(() =>
      expect(api.updateScrapeSchedule).toHaveBeenCalledWith({ enabled: true }),
    );
    await waitFor(() => expect(toggle).toBeChecked());
    expect(screen.getByText("On")).toBeInTheDocument();
  });

  it("keeps the previous state when saving fails", async () => {
    vi.mocked(api.getScrapeSchedule).mockResolvedValue({
      enabled: true,
      intervalHours: 12,
      nextRunAt: null,
    });
    vi.mocked(api.updateScrapeSchedule).mockRejectedValue(
      new Error("Demo blocked"),
    );

    render((<ScrapeScheduleCard />) as React.ReactElement);

    const toggle = await screen.findByRole("switch", {
      name: /turn company scrape schedule on or off/i,
    });
    await waitFor(() => expect(toggle).toBeChecked());

    fireEvent.click(toggle);

    await waitFor(() =>
      expect(api.updateScrapeSchedule).toHaveBeenCalledWith({ enabled: false }),
    );
    await waitFor(() => expect(toggle).not.toBeDisabled());
    expect(toggle).toBeChecked();
  });
});
