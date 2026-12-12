import type { JobSource } from "@shared/types.js";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FilterTab, JobSort, SponsorFilter } from "./constants";
import { OrchestratorFilters } from "./OrchestratorFilters";

const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
});

afterAll(() => {
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: originalScrollIntoView,
  });
});

const renderFilters = (
  overrides?: Partial<ComponentProps<typeof OrchestratorFilters>>,
) => {
  const props = {
    activeTab: "ready" as FilterTab,
    onTabChange: vi.fn(),
    counts: {
      ready: 2,
      discovered: 1,
      applied: 3,
      all: 6,
    },
    onOpenCommandBar: vi.fn(),
    searchQuery: "",
    onSearchQueryChange: vi.fn(),
    sourceFilter: "all" as const,
    onSourceFilterChange: vi.fn(),
    sponsorFilter: "all" as SponsorFilter,
    onSponsorFilterChange: vi.fn(),
    salaryFilter: {
      mode: "at_least" as const,
      min: null,
      max: null,
    },
    onSalaryFilterChange: vi.fn(),
    locationFilter: "",
    onLocationFilterChange: vi.fn(),
    remoteTypeFilter: "all" as const,
    onRemoteTypeFilterChange: vi.fn(),
    datePostedFilter: "all" as const,
    onDatePostedFilterChange: vi.fn(),
    sourcesWithJobs: ["gradcracker", "linkedin", "manual"] as JobSource[],
    sort: { key: "score", direction: "desc" } as JobSort,
    onSortChange: vi.fn(),
    onResetFilters: vi.fn(),
    filteredCount: 5,
    ...overrides,
  };

  return {
    props,
    ...render(<OrchestratorFilters {...props} />),
  };
};

describe("OrchestratorFilters", () => {
  it("notifies when tabs and command search shortcut are used", () => {
    const { props } = renderFilters();

    fireEvent.mouseDown(screen.getByRole("tab", { name: /applied/i }));
    expect(props.onTabChange).toHaveBeenCalledWith("applied");

    fireEvent.click(screen.getByRole("button", { name: /search jobs/i }));
    expect(props.onOpenCommandBar).toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /newest posted/i }));
    expect(props.onSortChange).toHaveBeenCalledWith({
      key: "datePosted",
      direction: "desc",
    });
  });

  it("toggles newest posted back to the default sort on second click", () => {
    const { props } = renderFilters({
      sort: { key: "datePosted", direction: "desc" },
    });

    fireEvent.click(screen.getByRole("button", { name: /newest posted/i }));
    expect(props.onSortChange).toHaveBeenCalledWith({
      key: "score",
      direction: "desc",
    });
  });

  it("updates source, sponsor, salary range, and sort from the drawer", async () => {
    const { props } = renderFilters();

    fireEvent.click(screen.getByRole("button", { name: /^filters/i }));

    fireEvent.click(await screen.findByRole("button", { name: /linkedin/i }));
    expect(props.onSourceFilterChange).toHaveBeenCalledWith("linkedin");

    fireEvent.click(screen.getByRole("button", { name: "Potential sponsor" }));
    expect(props.onSponsorFilterChange).toHaveBeenCalledWith("potential");

    fireEvent.change(screen.getByLabelText("Minimum"), {
      target: { value: "65000" },
    });
    expect(props.onSalaryFilterChange).toHaveBeenCalledWith({
      mode: "at_least",
      min: 65000,
      max: null,
    });

    fireEvent.click(
      screen.getByRole("combobox", { name: "Salary range specifier" }),
    );
    fireEvent.click(await screen.findByText("between"));
    expect(props.onSalaryFilterChange).toHaveBeenCalledWith({
      mode: "between",
      min: null,
      max: null,
    });

    fireEvent.click(screen.getByRole("combobox", { name: "Sort field" }));
    fireEvent.click(await screen.findByText("Posted"));
    expect(props.onSortChange).toHaveBeenCalledWith({
      key: "datePosted",
      direction: "desc",
    });

    fireEvent.click(screen.getByRole("combobox", { name: "Sort field" }));
    fireEvent.click(await screen.findByText("Title"));
    expect(props.onSortChange).toHaveBeenCalledWith({
      key: "title",
      direction: "asc",
    });

    fireEvent.click(screen.getByRole("combobox", { name: "Sort field" }));
    fireEvent.click(await screen.findByText("Company"));
    expect(props.onSortChange).toHaveBeenCalledWith({
      key: "employer",
      direction: "asc",
    });

    fireEvent.click(screen.getByRole("combobox", { name: "Sort order" }));
    fireEvent.click(await screen.findByText("smallest first"));
    expect(props.onSortChange).toHaveBeenCalledWith({
      key: "score",
      direction: "asc",
    });
  });

  it("resets filters and only shows sources present in jobs", async () => {
    const { props } = renderFilters({
      sourcesWithJobs: ["indeed", "manual"],
    });

    fireEvent.click(screen.getByRole("button", { name: /^filters/i }));

    expect(
      screen.queryByRole("button", { name: "LinkedIn" }),
    ).not.toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: "Indeed" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Manual" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(props.onResetFilters).toHaveBeenCalled();
  });

  describe("experience filter", () => {
    const experienceHandlers = () => ({
      onExperienceFilterChange: vi.fn(),
      onIncludeUnknownExperienceChange: vi.fn(),
    });

    it("toggles experience chips on and off", async () => {
      const handlers = experienceHandlers();
      const { rerender, props } = renderFilters(handlers);

      fireEvent.click(screen.getByRole("button", { name: /^filters/i }));
      fireEvent.click(
        await screen.findByRole("button", { name: "Entry level" }),
      );
      expect(handlers.onExperienceFilterChange).toHaveBeenCalledWith([
        "entry_level",
      ]);

      rerender(
        <OrchestratorFilters
          {...props}
          experienceFilter={["entry_level", "5_plus_years"]}
        />,
      );
      const selected = screen.getByRole("button", { name: "Entry level" });
      expect(selected).toHaveAttribute("aria-pressed", "true");
      fireEvent.click(selected);
      expect(handlers.onExperienceFilterChange).toHaveBeenLastCalledWith([
        "5_plus_years",
      ]);
    });

    it("shows the unknown switch only when a chip is selected", async () => {
      const handlers = experienceHandlers();
      const { rerender, props } = renderFilters(handlers);

      fireEvent.click(screen.getByRole("button", { name: /^filters/i }));
      await screen.findByRole("button", { name: "Entry level" });
      expect(
        screen.queryByLabelText("Include jobs with unknown experience"),
      ).not.toBeInTheDocument();
      expect(
        screen.getByText(/don't state a detectable experience level/i),
      ).toBeInTheDocument();

      rerender(
        <OrchestratorFilters {...props} experienceFilter={["1_2_years"]} />,
      );
      const toggle = screen.getByRole("switch", {
        name: "Include jobs with unknown experience",
      });
      expect(toggle).toHaveAttribute("aria-checked", "true");
      fireEvent.click(toggle);
      expect(handlers.onIncludeUnknownExperienceChange).toHaveBeenCalledWith(
        false,
      );
    });

    it("hides the experience card without handlers", async () => {
      renderFilters();
      fireEvent.click(screen.getByRole("button", { name: /^filters/i }));
      await screen.findByRole("button", { name: "Reset" });
      expect(screen.queryByText("Experience")).not.toBeInTheDocument();
    });

    it("counts experience selection and excluded unknown in the badge", () => {
      const filtersButton = () =>
        screen.getByRole("button", { name: /^filters/i });

      const { rerender, props } = renderFilters(experienceHandlers());
      expect(filtersButton()).toHaveTextContent(/^Filters$/);

      // Excluding unknown without a selection has no effect, so isn't counted.
      rerender(
        <OrchestratorFilters {...props} includeUnknownExperience={false} />,
      );
      expect(filtersButton()).toHaveTextContent(/^Filters$/);

      rerender(
        <OrchestratorFilters
          {...props}
          experienceFilter={["entry_level", "1_2_years"]}
        />,
      );
      expect(filtersButton()).toHaveTextContent(/^Filters1$/);

      rerender(
        <OrchestratorFilters
          {...props}
          experienceFilter={["entry_level"]}
          includeUnknownExperience={false}
        />,
      );
      expect(filtersButton()).toHaveTextContent(/^Filters2$/);
    });
  });
});
