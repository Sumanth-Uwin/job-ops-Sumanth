import type {
  DatePostedFilter,
  ExperiencePriority,
  JobSource,
  RemoteTypeFilter,
} from "@shared/types.js";
import {
  EXPERIENCE_PRIORITY_VALUES,
  isExperiencePriority,
} from "@shared/types.js";
import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import type {
  JobSort,
  SalaryFilter,
  SalaryFilterMode,
  SponsorFilter,
} from "./constants";
import { DEFAULT_SORT } from "./constants";

const allowedSponsorFilters: SponsorFilter[] = [
  "all",
  "confirmed",
  "potential",
  "not_found",
  "unknown",
];
const allowedSalaryModes: SalaryFilterMode[] = [
  "at_least",
  "at_most",
  "between",
];
const allowedSortKeys: JobSort["key"][] = [
  "datePosted",
  "discoveredAt",
  "score",
  "salary",
  "title",
  "employer",
];
const allowedSortDirections: JobSort["direction"][] = ["asc", "desc"];
const allowedRemoteTypes: RemoteTypeFilter[] = ["remote", "hybrid", "onsite"];
const allowedDatePosted: DatePostedFilter[] = ["24h", "3d", "7d", "30d"];

/** Parses a comma list into valid, de-duplicated priorities in canonical order. */
export const parseExperienceParam = (
  raw: string | null,
): ExperiencePriority[] => {
  if (!raw) return [];
  const requested = new Set(
    raw
      .split(",")
      .map((value) => value.trim())
      .filter(isExperiencePriority),
  );
  return EXPERIENCE_PRIORITY_VALUES.filter((value) => requested.has(value));
};

export const useOrchestratorFilters = () => {
  const [searchParams, setSearchParams] = useSearchParams();

  const sourceFilter =
    (searchParams.get("source") as JobSource | "all") || "all";
  const setSourceFilter = useCallback(
    (source: JobSource | "all") => {
      setSearchParams(
        (prev) => {
          if (source !== "all") prev.set("source", source);
          else prev.delete("source");
          return prev;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const sponsorFilter = useMemo((): SponsorFilter => {
    const raw = searchParams.get("sponsor") ?? "all";
    return allowedSponsorFilters.includes(raw as SponsorFilter)
      ? (raw as SponsorFilter)
      : "all";
  }, [searchParams]);

  const setSponsorFilter = useCallback(
    (value: SponsorFilter) => {
      setSearchParams(
        (prev) => {
          if (value === "all") prev.delete("sponsor");
          else prev.set("sponsor", value);
          return prev;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const salaryFilter = useMemo((): SalaryFilter => {
    const modeRaw = searchParams.get("salaryMode") ?? "at_least";
    const mode = allowedSalaryModes.includes(modeRaw as SalaryFilterMode)
      ? (modeRaw as SalaryFilterMode)
      : "at_least";

    const minRaw =
      searchParams.get("salaryMin") ?? searchParams.get("minSalary");
    const minParsed = minRaw == null ? Number.NaN : Number.parseInt(minRaw, 10);
    const min = Number.isFinite(minParsed) && minParsed > 0 ? minParsed : null;

    const maxRaw = searchParams.get("salaryMax");
    const maxParsed = maxRaw == null ? Number.NaN : Number.parseInt(maxRaw, 10);
    const max = Number.isFinite(maxParsed) && maxParsed > 0 ? maxParsed : null;

    return { mode, min, max };
  }, [searchParams]);

  const setSalaryFilter = useCallback(
    (value: SalaryFilter) => {
      setSearchParams(
        (prev) => {
          if (value.mode === "at_least") prev.delete("salaryMode");
          else prev.set("salaryMode", value.mode);

          if (value.min == null || value.min <= 0) prev.delete("salaryMin");
          else prev.set("salaryMin", String(value.min));

          if (value.max == null || value.max <= 0) prev.delete("salaryMax");
          else prev.set("salaryMax", String(value.max));

          prev.delete("minSalary");
          return prev;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const sort = useMemo((): JobSort => {
    const sortValue = searchParams.get("sort");
    if (!sortValue) return DEFAULT_SORT;

    const [key, direction] = sortValue.split("-");
    if (
      !allowedSortKeys.includes(key as JobSort["key"]) ||
      !allowedSortDirections.includes(direction as JobSort["direction"])
    ) {
      return DEFAULT_SORT;
    }

    return {
      key: key as JobSort["key"],
      direction: direction as JobSort["direction"],
    };
  }, [searchParams]);

  const setSort = useCallback(
    (newSort: JobSort) => {
      setSearchParams(
        (prev) => {
          if (
            newSort.key === DEFAULT_SORT.key &&
            newSort.direction === DEFAULT_SORT.direction
          ) {
            prev.delete("sort");
          } else {
            prev.set("sort", `${newSort.key}-${newSort.direction}`);
          }
          return prev;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const searchQuery = searchParams.get("q") ?? "";
  const setSearchQuery = useCallback(
    (value: string) => {
      setSearchParams(
        (prev) => {
          if (value) prev.set("q", value);
          else prev.delete("q");
          return prev;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const locationFilter = searchParams.get("location") ?? "";
  const setLocationFilter = useCallback(
    (value: string) => {
      setSearchParams(
        (prev) => {
          if (value) prev.set("location", value);
          else prev.delete("location");
          return prev;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const remoteTypeFilter = useMemo((): RemoteTypeFilter | "all" => {
    const raw = searchParams.get("remoteType") ?? "all";
    return allowedRemoteTypes.includes(raw as RemoteTypeFilter)
      ? (raw as RemoteTypeFilter)
      : "all";
  }, [searchParams]);

  const setRemoteTypeFilter = useCallback(
    (value: RemoteTypeFilter | "all") => {
      setSearchParams(
        (prev) => {
          if (value === "all") prev.delete("remoteType");
          else prev.set("remoteType", value);
          return prev;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const datePostedFilter = useMemo((): DatePostedFilter | "all" => {
    const raw = searchParams.get("datePosted") ?? "all";
    return allowedDatePosted.includes(raw as DatePostedFilter)
      ? (raw as DatePostedFilter)
      : "all";
  }, [searchParams]);

  const setDatePostedFilter = useCallback(
    (value: DatePostedFilter | "all") => {
      setSearchParams(
        (prev) => {
          if (value === "all") prev.delete("datePosted");
          else prev.set("datePosted", value);
          return prev;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const experienceFilter = useMemo(
    () => parseExperienceParam(searchParams.get("experience")),
    [searchParams],
  );

  const setExperienceFilter = useCallback(
    (values: ExperiencePriority[]) => {
      const next = parseExperienceParam(values.join(","));
      setSearchParams(
        (prev) => {
          if (next.length > 0) prev.set("experience", next.join(","));
          else prev.delete("experience");
          return prev;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  // Defaults to true; only an explicit "false" excludes unknown experience.
  const includeUnknownExperience =
    searchParams.get("includeUnknownExperience") !== "false";

  const setIncludeUnknownExperience = useCallback(
    (value: boolean) => {
      setSearchParams(
        (prev) => {
          if (value) prev.delete("includeUnknownExperience");
          else prev.set("includeUnknownExperience", "false");
          return prev;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  // Saved search id from the URL. "all" means no saved search filter.
  const savedSearchFilter = searchParams.get("savedSearch") || "all";

  const setSavedSearchFilter = useCallback(
    (value: string) => {
      setSearchParams(
        (prev) => {
          if (value === "all") prev.delete("savedSearch");
          else prev.set("savedSearch", value);
          return prev;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const resetFilters = useCallback(() => {
    setSearchParams(
      (prev) => {
        prev.delete("savedSearch");
        prev.delete("source");
        prev.delete("sponsor");
        prev.delete("salaryMode");
        prev.delete("salaryMin");
        prev.delete("salaryMax");
        prev.delete("minSalary");
        prev.delete("sort");
        prev.delete("q");
        prev.delete("location");
        prev.delete("remoteType");
        prev.delete("datePosted");
        prev.delete("experience");
        prev.delete("includeUnknownExperience");
        return prev;
      },
      { replace: true },
    );
  }, [setSearchParams]);

  return {
    searchParams,
    searchQuery,
    setSearchQuery,
    sourceFilter,
    setSourceFilter,
    sponsorFilter,
    setSponsorFilter,
    salaryFilter,
    setSalaryFilter,
    locationFilter,
    setLocationFilter,
    remoteTypeFilter,
    setRemoteTypeFilter,
    datePostedFilter,
    setDatePostedFilter,
    experienceFilter,
    setExperienceFilter,
    includeUnknownExperience,
    setIncludeUnknownExperience,
    savedSearchFilter,
    setSavedSearchFilter,
    sort,
    setSort,
    resetFilters,
  };
};
