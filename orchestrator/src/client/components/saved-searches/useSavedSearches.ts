import { useQuery } from "@tanstack/react-query";
import { getSavedSearches } from "@/client/api/client";

export const SAVED_SEARCHES_QUERY_KEY = ["saved-searches"] as const;

/** All saved searches, for the saved search filter and management page. */
export function useSavedSearches() {
  return useQuery({
    queryKey: SAVED_SEARCHES_QUERY_KEY,
    queryFn: async () => (await getSavedSearches()).searches,
  });
}
