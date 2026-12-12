import type { JobListItem } from "@shared/types.js";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  COMMAND_BAR_MIN_QUERY_LENGTH,
  COMMAND_BAR_SEARCH_DEBOUNCE_MS,
  type CommandBarSearchFn,
  extractLeadingAtToken,
  type StatusLock,
} from "./JobCommandBar.utils";

/**
 * Server-side term for the command bar, or null when no server search should
 * run: while an unapplied `@status` token is being typed, or when there is
 * neither a lock nor a query of at least COMMAND_BAR_MIN_QUERY_LENGTH chars.
 */
export const getCommandBarSearchTerm = (
  query: string,
  activeLock: StatusLock | null,
): string | null => {
  if (!activeLock && extractLeadingAtToken(query) !== null) return null;
  const term = query.trim();
  if (term.length >= COMMAND_BAR_MIN_QUERY_LENGTH) return term;
  if (activeLock && term.length === 0) return "";
  return null;
};

/**
 * Debounced server search for the command bar. Returns the loaded page's jobs
 * merged with server matches (server rows win on id clash, since they are
 * fresher), so typo-tolerant matching still works on the visible page while
 * substring matches come from every job in the database.
 */
export const useCommandBarSearch = ({
  jobs,
  query,
  activeLock,
  isOpen,
  searchJobs,
}: {
  jobs: JobListItem[];
  query: string;
  activeLock: StatusLock | null;
  isOpen: boolean;
  searchJobs?: CommandBarSearchFn;
}) => {
  const [remoteJobs, setRemoteJobs] = useState<JobListItem[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const requestSeqRef = useRef(0);
  const term = isOpen ? getCommandBarSearchTerm(query, activeLock) : null;

  useEffect(() => {
    const seq = ++requestSeqRef.current;
    if (!searchJobs || term === null) {
      setRemoteJobs([]);
      setIsSearching(false);
      return;
    }
    setIsSearching(true);
    const timer = setTimeout(() => {
      searchJobs({ query: term, lock: activeLock })
        .then((results) => {
          if (seq === requestSeqRef.current) setRemoteJobs(results);
        })
        .catch(() => {
          // Keep the local page results; the bar stays usable offline.
          if (seq === requestSeqRef.current) setRemoteJobs([]);
        })
        .finally(() => {
          if (seq === requestSeqRef.current) setIsSearching(false);
        });
    }, COMMAND_BAR_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [activeLock, searchJobs, term]);

  const candidateJobs = useMemo(() => {
    if (remoteJobs.length === 0) return jobs;
    const byId = new Map(jobs.map((job) => [job.id, job]));
    for (const job of remoteJobs) byId.set(job.id, job);
    return Array.from(byId.values());
  }, [jobs, remoteJobs]);

  return { candidateJobs, isSearching };
};
