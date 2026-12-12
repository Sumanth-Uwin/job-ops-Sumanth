import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { DEFAULT_SORT } from "./constants";
import {
  parseExperienceParam,
  useOrchestratorFilters,
} from "./useOrchestratorFilters";

const createWrapper = (initialEntry: string) => {
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[initialEntry]}>{children}</MemoryRouter>
  );
  Wrapper.displayName = "RouterWrapper";
  return Wrapper;
};

describe("useOrchestratorFilters", () => {
  it("parses a valid sort query param", () => {
    const { result } = renderHook(() => useOrchestratorFilters(), {
      wrapper: createWrapper("/ready?sort=title-asc"),
    });

    expect(result.current.sort).toEqual({
      key: "title",
      direction: "asc",
    });
  });

  it("falls back to default sort for invalid sort query params", () => {
    const cases = [
      "/ready?sort=title",
      "/ready?sort=invalid-asc",
      "/ready?sort=title-sideways",
    ];

    for (const entry of cases) {
      const { result } = renderHook(() => useOrchestratorFilters(), {
        wrapper: createWrapper(entry),
      });
      expect(result.current.sort).toEqual(DEFAULT_SORT);
    }
  });

  describe("experience filter", () => {
    const renderWithLocation = (entry: string) =>
      renderHook(
        () => ({ filters: useOrchestratorFilters(), location: useLocation() }),
        { wrapper: createWrapper(entry) },
      );

    it("parses a comma list, ignoring invalid and duplicate values", () => {
      expect(
        parseExperienceParam("5_plus_years,bogus,entry_level,entry_level,"),
      ).toEqual(["entry_level", "5_plus_years"]);
      expect(parseExperienceParam(null)).toEqual([]);
      expect(parseExperienceParam("unknown")).toEqual([]);

      const { result } = renderWithLocation(
        "/ready?experience=1_2_years,nope,8_plus_years",
      );
      expect(result.current.filters.experienceFilter).toEqual([
        "1_2_years",
        "8_plus_years",
      ]);
    });

    it("defaults to no experience filter and including unknown", () => {
      const { result } = renderWithLocation("/ready");
      expect(result.current.filters.experienceFilter).toEqual([]);
      expect(result.current.filters.includeUnknownExperience).toBe(true);
    });

    it("parses includeUnknownExperience=false", () => {
      const { result } = renderWithLocation(
        "/ready?experience=entry_level&includeUnknownExperience=false",
      );
      expect(result.current.filters.includeUnknownExperience).toBe(false);
    });

    it("serializes experience and omits defaults from the URL", () => {
      const { result } = renderWithLocation("/ready");

      act(() =>
        result.current.filters.setExperienceFilter([
          "5_plus_years",
          "entry_level",
        ]),
      );
      expect(result.current.location.search).toBe(
        `?experience=${encodeURIComponent("entry_level,5_plus_years")}`,
      );

      act(() => result.current.filters.setIncludeUnknownExperience(false));
      expect(result.current.location.search).toContain(
        "includeUnknownExperience=false",
      );

      act(() => result.current.filters.setIncludeUnknownExperience(true));
      expect(result.current.location.search).not.toContain(
        "includeUnknownExperience",
      );

      act(() => result.current.filters.setExperienceFilter([]));
      expect(result.current.location.search).toBe("");
    });

    it("clears experience params on reset", () => {
      const { result } = renderWithLocation(
        "/ready?experience=entry_level&includeUnknownExperience=false&q=x",
      );

      act(() => result.current.filters.resetFilters());
      expect(result.current.location.search).toBe("");
      expect(result.current.filters.experienceFilter).toEqual([]);
      expect(result.current.filters.includeUnknownExperience).toBe(true);
    });
  });
});
