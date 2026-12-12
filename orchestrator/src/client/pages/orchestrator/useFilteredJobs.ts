import type { JobListItem, JobSource, JobStatus } from "@shared/types";
import { useMemo } from "react";
import { type FilterTab, type JobSort, tabs } from "./constants";
import { compareJobs } from "./utils";

/**
 * Statuses fetched from the server for each feed tab, derived from `tabs` so
 * the fetch scope and the detail-panel visibility rule cannot drift apart. An
 * empty list means every status. All tabs also exclude closed jobs.
 */
export const TAB_FEED_STATUSES: Record<FilterTab, JobStatus[]> =
  Object.fromEntries(tabs.map((tab) => [tab.id, tab.statuses])) as Record<
    FilterTab,
    JobStatus[]
  >;

/**
 * Visible rows of the current feed page. Status, source, sponsor, salary and
 * the other feed filters are applied by the server (so paging and counts stay
 * correct); this only guards against rows that no longer belong to the tab
 * (e.g. an optimistic status change before the refetch) and re-applies the
 * sort with the client comparator.
 */
export const useFilteredJobs = (
  jobs: JobListItem[],
  activeTab: FilterTab,
  sourceFilter: JobSource | "all",
  sort: JobSort,
) =>
  useMemo(() => {
    const statuses = TAB_FEED_STATUSES[activeTab];
    const filtered = jobs.filter(
      (job) =>
        job.closedAt == null &&
        (statuses.length === 0 || statuses.includes(job.status)) &&
        (sourceFilter === "all" || job.source === sourceFilter),
    );
    return filtered.sort((a, b) => compareJobs(a, b, sort));
  }, [jobs, activeTab, sourceFilter, sort]);
