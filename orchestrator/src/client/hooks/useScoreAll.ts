import * as api from "@client/api";
import type { ScoreAllMode, ScoreAllStatus } from "@shared/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { queryKeys } from "@/client/lib/queryKeys";

/** How often score-all status is polled while a run is active. */
export const SCORE_ALL_POLL_MS = 2000;

const errorMessage = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

/** Toast summarising a finished (or cancelled) score-all run. */
function notifyScoreAllFinished(status: ScoreAllStatus): void {
  const counts = `Scored ${status.scored}/${status.total}, failed ${status.failed}`;
  const description = status.lastError ?? undefined;

  if (status.cancelled) {
    toast.message(`Score all cancelled. ${counts}`, { description });
  } else if (status.failed > 0 || status.lastError) {
    toast.error(`Score all finished with errors. ${counts}`, { description });
  } else {
    toast.success(`Score all finished. ${counts}`);
  }
}

/** Dry run: how many unscored jobs exist and whether AI scoring is usable. */
export function useScoreAllDryRun(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.scoreAll.dryRun(),
    queryFn: () => api.scoreAllJobs({ dryRun: true }),
    enabled,
    staleTime: 0,
    gcTime: 0,
  });
}

/**
 * Status, start and cancel for the bulk "score all" run. Polls status only
 * while a run is active; on finish, toasts a summary and refreshes job data.
 */
export function useScoreAll() {
  const queryClient = useQueryClient();
  const wasRunningRef = useRef(false);

  const statusQuery = useQuery({
    queryKey: queryKeys.scoreAll.status(),
    queryFn: api.getScoreAllStatus,
    refetchInterval: (query) =>
      query.state.data?.running ? SCORE_ALL_POLL_MS : false,
  });
  const status = statusQuery.data ?? null;
  const { dataUpdatedAt } = statusQuery;

  useEffect(() => {
    if (!status || dataUpdatedAt === 0) return;
    if (status.running) {
      wasRunningRef.current = true;
      return;
    }
    if (!wasRunningRef.current) return;
    wasRunningRef.current = false;
    notifyScoreAllFinished(status);
    void queryClient.invalidateQueries({ queryKey: queryKeys.jobs.all });
  }, [status, dataUpdatedAt, queryClient]);

  const refetchStatus = () =>
    queryClient.invalidateQueries({ queryKey: queryKeys.scoreAll.status() });

  const startMutation = useMutation({
    mutationFn: (mode: ScoreAllMode) => api.scoreAllJobs({ mode }),
    onSuccess: async (result) => {
      wasRunningRef.current = true;
      toast.message(`Scoring ${result.total} jobs`);
      await refetchStatus();
    },
    onError: (error) => {
      toast.error(errorMessage(error, "Failed to start score all"));
    },
  });

  const cancelMutation = useMutation({
    mutationFn: () => api.cancelScoreAll(),
    onSuccess: async () => {
      toast.message("Cancelling score all…");
      await refetchStatus();
    },
    onError: (error) => {
      toast.error(errorMessage(error, "Failed to cancel score all"));
    },
  });

  return {
    status,
    isRunning: status?.running ?? false,
    start: startMutation.mutateAsync,
    isStarting: startMutation.isPending,
    cancel: () => cancelMutation.mutate(),
    isCancelling: cancelMutation.isPending,
  };
}
