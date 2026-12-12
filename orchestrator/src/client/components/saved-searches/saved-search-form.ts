import { CANADIAN_PROVINCES } from "@shared/location/canada";
import type { SavedSearch, SavedSearchInput } from "@shared/types";

export interface SavedSearchFormValues {
  name: string;
  provinces: string[];
  cities: string;
  remoteOk: boolean;
  categories: string;
  keywords: string;
  excludeWords: string;
  enabled: boolean;
}

export const PROVINCE_OPTIONS = Object.entries(CANADIAN_PROVINCES).map(
  ([code, name]) => ({ code, name }),
);

export const EMPTY_SAVED_SEARCH_FORM: SavedSearchFormValues = {
  name: "",
  provinces: [],
  cities: "",
  remoteOk: false,
  categories: "",
  keywords: "",
  excludeWords: "",
  enabled: true,
};

/** Splits a comma-separated field into trimmed, non-empty terms. */
export function splitTerms(text: string): string[] {
  return text
    .split(",")
    .map((term) => term.trim())
    .filter((term) => term.length > 0);
}

export function searchToFormValues(search: SavedSearch): SavedSearchFormValues {
  return {
    name: search.name,
    provinces: [...search.provinces],
    cities: search.cities.join(", "),
    remoteOk: search.remoteOk,
    categories: search.categories.join(", "),
    keywords: search.keywords.join(", "),
    excludeWords: search.excludeWords.join(", "),
    enabled: search.enabled,
  };
}

export function formValuesToInput(
  values: SavedSearchFormValues,
): SavedSearchInput {
  return {
    name: values.name.trim(),
    provinces: [...values.provinces],
    cities: splitTerms(values.cities),
    remoteOk: values.remoteOk,
    categories: splitTerms(values.categories),
    keywords: splitTerms(values.keywords),
    excludeWords: splitTerms(values.excludeWords),
    enabled: values.enabled,
  };
}

/** Returns the first problem with the form, or null when it can be saved. */
export function validateSavedSearchForm(
  values: SavedSearchFormValues,
): string | null {
  if (values.name.trim().length === 0) return "Give the search a name.";
  const input = formValuesToInput(values);
  const hasCriteria =
    input.provinces.length > 0 ||
    input.cities.length > 0 ||
    input.remoteOk ||
    input.categories.length > 0 ||
    input.keywords.length > 0;
  if (!hasCriteria) {
    return "Pick a province, a city, remote, a category, or a keyword.";
  }
  return null;
}

/** One-line summary of what a search matches, for the list view. */
export function describeSavedSearch(search: SavedSearch): string {
  const parts: string[] = [];
  if (search.provinces.length > 0) parts.push(search.provinces.join(", "));
  if (search.cities.length > 0) parts.push(search.cities.join(", "));
  if (search.remoteOk) {
    parts.push(
      search.provinces.length > 0 || search.cities.length > 0
        ? "remote too"
        : "remote only",
    );
  }
  if (search.categories.length > 0) {
    parts.push(`categories: ${search.categories.join(", ")}`);
  }
  if (search.keywords.length > 0) {
    parts.push(`keywords: ${search.keywords.join(", ")}`);
  }
  if (search.excludeWords.length > 0) {
    parts.push(`excluding: ${search.excludeWords.join(", ")}`);
  }
  return parts.join(" · ");
}
