import * as api from "@client/api";
import { renderWithQueryClient } from "@client/test/renderWithQueryClient";
import type { ScoreAllStatus } from "@shared/types";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryKeys } from "@/client/lib/queryKeys";
import { ScoreAllControl } from "./ScoreAllControl";

vi.mock("@client/api", () => ({
  scoreAllJobs: vi.fn(),
  getScoreAllStatus: vi.fn(),
  cancelScoreAll: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { message: vi.fn(), success: vi.fn(), error: vi.fn() },
}));

const idle: ScoreAllStatus = {
  running: false,
  mode: null,
  total: 0,
  scored: 0,
  failed: 0,
  skipped: 0,
  startedAt: null,
  finishedAt: null,
  lastError: null,
  cancelled: false,
};

const running = (over: Partial<ScoreAllStatus> = {}): ScoreAllStatus => ({
  ...idle,
  running: true,
  mode: "llm",
  total: 10,
  startedAt: "2026-12-07T00:00:00.000Z",
  ...over,
});

const mockDryRun = (apiKeyConfigured: boolean, willScore = 7) => {
  vi.mocked(api.scoreAllJobs).mockImplementation((async (input?: {
    dryRun?: boolean;
  }) =>
    input?.dryRun
      ? {
          eligibleCount: 12,
          willScore,
          mode: apiKeyConfigured ? "llm" : "heuristic",
          apiKeyConfigured,
        }
      : { started: true, total: willScore }) as typeof api.scoreAllJobs);
};

const renderControl = (isPipelineRunning = false) =>
  renderWithQueryClient(
    <ScoreAllControl isPipelineRunning={isPipelineRunning} />,
  );

const openDialog = async () => {
  await waitFor(() => expect(api.getScoreAllStatus).toHaveBeenCalled());
  fireEvent.click(screen.getByRole("button", { name: /score all/i }));
  return screen.findByText("12 unscored jobs; will score 7");
};

describe("ScoreAllControl", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getScoreAllStatus).mockResolvedValue(idle);
    vi.mocked(api.cancelScoreAll).mockResolvedValue({ cancelled: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("disables the button while the pipeline is running", async () => {
    renderControl(true);
    expect(screen.getByRole("button", { name: /score all/i })).toBeDisabled();
  });

  it("shows dry-run counts and defaults to AI when a key is configured", async () => {
    mockDryRun(true);
    renderControl();
    await openDialog();

    expect(api.scoreAllJobs).toHaveBeenCalledWith({ dryRun: true });
    const ai = screen.getByRole("radio", { name: /AI \(cheapest model/i });
    expect(ai).toBeEnabled();
    await waitFor(() => expect(ai).toHaveAttribute("aria-checked", "true"));
    expect(screen.queryByText(/No AI API key is configured/)).toBeNull();
  });

  it("defaults to heuristic and disables AI without an API key", async () => {
    mockDryRun(false);
    renderControl();
    await openDialog();

    expect(
      screen.getByRole("radio", { name: /AI \(cheapest/i }),
    ).toBeDisabled();
    expect(
      screen.getByRole("radio", { name: /Quick heuristic/i }),
    ).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText(/No AI API key is configured/)).toBeInTheDocument();
  });

  it("disables confirm when nothing will be scored", async () => {
    mockDryRun(true, 0);
    renderControl();
    fireEvent.click(screen.getByRole("button", { name: /score all/i }));
    await screen.findByText("12 unscored jobs; will score 0");
    expect(
      screen.getByRole("button", { name: /start scoring/i }),
    ).toBeDisabled();
  });

  it("confirm starts scoring with the selected mode", async () => {
    mockDryRun(true);
    renderControl();
    await openDialog();

    fireEvent.click(screen.getByRole("radio", { name: /Quick heuristic/i }));
    fireEvent.click(screen.getByRole("button", { name: /start scoring/i }));

    await waitFor(() =>
      expect(api.scoreAllJobs).toHaveBeenCalledWith({ mode: "heuristic" }),
    );
  });

  it("starts in llm mode by default when a key is configured", async () => {
    mockDryRun(true);
    renderControl();
    await openDialog();
    await waitFor(() =>
      expect(
        screen.getByRole("radio", { name: /AI \(cheapest/i }),
      ).toHaveAttribute("aria-checked", "true"),
    );
    fireEvent.click(screen.getByRole("button", { name: /start scoring/i }));
    await waitFor(() =>
      expect(api.scoreAllJobs).toHaveBeenCalledWith({ mode: "llm" }),
    );
  });

  it("shows a toast with the server message on 409", async () => {
    mockDryRun(true);
    vi.mocked(api.scoreAllJobs).mockImplementation((async (input?: {
      dryRun?: boolean;
    }) => {
      if (input?.dryRun) {
        return {
          eligibleCount: 12,
          willScore: 7,
          mode: "llm",
          apiKeyConfigured: true,
        };
      }
      throw Object.assign(new Error("Score all is already running"), {
        status: 409,
      });
    }) as typeof api.scoreAllJobs);
    renderControl();
    await openDialog();

    fireEvent.click(screen.getByRole("button", { name: /start scoring/i }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Score all is already running"),
    );
    // Dialog stays open so the user can retry or switch mode.
    expect(screen.getByText("12 unscored jobs; will score 7")).toBeVisible();
  });

  it("polls progress while running, then toasts and refreshes jobs on finish", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(api.getScoreAllStatus)
      .mockResolvedValueOnce(running({ scored: 2, failed: 1 }))
      .mockResolvedValueOnce(running({ scored: 6, failed: 1 }))
      .mockResolvedValue({
        ...running({ scored: 9, failed: 1 }),
        running: false,
        finishedAt: "2026-12-07T00:01:00.000Z",
        lastError: "rate limited",
      });

    const { queryClient } = renderControl();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Scoring 2/10 (failed 1)",
    );
    expect(
      screen.queryByRole("button", { name: /^score all$/i }),
    ).not.toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(await screen.findByText("Scoring 6/10 (failed 1)")).toBeVisible();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Score all finished with errors. Scored 9/10, failed 1",
        { description: "rate limited" },
      ),
    );
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.jobs.all });
    expect(screen.getByRole("button", { name: /score all/i })).toBeEnabled();

    // Polling stops once idle.
    const calls = vi.mocked(api.getScoreAllStatus).mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(api.getScoreAllStatus).toHaveBeenCalledTimes(calls);
  });

  it("cancel calls cancelScoreAll", async () => {
    vi.mocked(api.getScoreAllStatus).mockResolvedValue(running());
    renderControl();

    fireEvent.click(
      await screen.findByRole("button", { name: /cancel scoring/i }),
    );
    await waitFor(() => expect(api.cancelScoreAll).toHaveBeenCalledTimes(1));
  });
});
