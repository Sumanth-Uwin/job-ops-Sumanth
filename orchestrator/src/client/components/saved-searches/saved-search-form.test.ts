import type { SavedSearch } from "@shared/types";
import { describe, expect, it } from "vitest";
import {
  describeSavedSearch,
  EMPTY_SAVED_SEARCH_FORM,
  formValuesToInput,
  PROVINCE_OPTIONS,
  searchToFormValues,
  splitTerms,
  validateSavedSearchForm,
} from "./saved-search-form";

const search: SavedSearch = {
  id: "s1",
  name: "Ontario software",
  provinces: ["ON"],
  cities: ["Waterloo"],
  remoteOk: true,
  categories: ["Software"],
  keywords: ["typescript"],
  excludeWords: ["intern"],
  enabled: true,
  createdAt: "2026-12-05T00:00:00.000Z",
  updatedAt: "2026-12-05T00:00:00.000Z",
};

describe("splitTerms", () => {
  it("splits on commas, trims, and drops blanks", () => {
    expect(splitTerms(" Toronto, ,Waterloo ,")).toEqual([
      "Toronto",
      "Waterloo",
    ]);
    expect(splitTerms("")).toEqual([]);
  });
});

describe("formValuesToInput", () => {
  it("turns comma-separated fields into arrays", () => {
    const input = formValuesToInput({
      ...EMPTY_SAVED_SEARCH_FORM,
      name: "  Mine ",
      provinces: ["BC"],
      cities: "Vancouver, Burnaby",
      keywords: "react",
    });

    expect(input).toMatchObject({
      name: "Mine",
      provinces: ["BC"],
      cities: ["Vancouver", "Burnaby"],
      keywords: ["react"],
      categories: [],
      excludeWords: [],
      remoteOk: false,
      enabled: true,
    });
  });
});

describe("searchToFormValues", () => {
  it("round-trips a saved search through the form", () => {
    const values = searchToFormValues(search);
    expect(values.cities).toBe("Waterloo");
    expect(formValuesToInput(values)).toEqual({
      name: search.name,
      provinces: search.provinces,
      cities: search.cities,
      remoteOk: search.remoteOk,
      categories: search.categories,
      keywords: search.keywords,
      excludeWords: search.excludeWords,
      enabled: search.enabled,
    });
  });
});

describe("validateSavedSearchForm", () => {
  it("requires a name", () => {
    expect(
      validateSavedSearchForm({
        ...searchToFormValues(search),
        name: "   ",
      }),
    ).toMatch(/name/i);
  });

  it("requires at least one place, remote option, category, or keyword", () => {
    expect(
      validateSavedSearchForm({ ...EMPTY_SAVED_SEARCH_FORM, name: "Empty" }),
    ).toMatch(/pick/i);
    expect(
      validateSavedSearchForm({
        ...EMPTY_SAVED_SEARCH_FORM,
        name: "Remote",
        remoteOk: true,
      }),
    ).toBeNull();
  });

  it("accepts a complete form", () => {
    expect(validateSavedSearchForm(searchToFormValues(search))).toBeNull();
  });
});

describe("describeSavedSearch", () => {
  it("summarises the criteria in one line", () => {
    expect(describeSavedSearch(search)).toBe(
      "ON · Waterloo · remote too · categories: Software · keywords: typescript · excluding: intern",
    );
  });

  it("says remote only when no place is set", () => {
    expect(
      describeSavedSearch({ ...search, provinces: [], cities: [] }),
    ).toContain("remote only");
  });
});

describe("PROVINCE_OPTIONS", () => {
  it("lists the Canadian provinces and territories by code", () => {
    expect(PROVINCE_OPTIONS).toHaveLength(13);
    expect(PROVINCE_OPTIONS).toContainEqual({ code: "ON", name: "Ontario" });
  });
});
