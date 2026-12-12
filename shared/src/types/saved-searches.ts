import { CANADIAN_PROVINCES } from "../location/canada";

export const SAVED_SEARCH_PROVINCE_CODES = Object.keys(
  CANADIAN_PROVINCES,
) as string[];

export interface SavedSearch {
  id: string;
  name: string;
  // Canadian province codes, e.g. "ON". See location/canada.ts.
  provinces: string[];
  cities: string[];
  // With no provinces or cities, true means remote jobs only.
  // With places set, true also accepts remote jobs outside them.
  remoteOk: boolean;
  categories: string[];
  keywords: string[];
  excludeWords: string[];
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SavedSearchInput {
  name: string;
  provinces: string[];
  cities: string[];
  remoteOk: boolean;
  categories: string[];
  keywords: string[];
  excludeWords: string[];
  enabled: boolean;
}

export type SavedSearchUpdateInput = Partial<SavedSearchInput>;
