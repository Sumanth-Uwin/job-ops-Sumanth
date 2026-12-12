/**
 * Lazy, once-per-process reconciliation of pipeline runs orphaned by a crash
 * or restart (rows still "running" that started before this process).
 * Called from runPipeline() and the pipeline status/runs routes, so no
 * startup hook is needed.
 */

import { logger } from "@infra/logger";
import * as pipelineRepo from "../repositories/pipeline";

const PROCESS_STARTED_AT = new Date().toISOString();
let orphanReconcile: Promise<void> | null = null;

/**
 * Mark runs orphaned by a previous process as failed. Safe to call many
 * times; the DB update runs once per process (retried if it failed). Never
 * rejects: a failure is logged and must not block a run or status query.
 */
export function ensureOrphanedRunsReconciled(): Promise<void> {
  if (!orphanReconcile) {
    // Promise.resolve().then() turns a synchronous throw into a rejection.
    orphanReconcile = Promise.resolve()
      .then(() => pipelineRepo.reconcileOrphanedRuns(PROCESS_STARTED_AT))
      .then((count) => {
        if (count > 0) {
          logger.warn("Marked orphaned pipeline runs as failed", { count });
        }
      })
      .catch((error) => {
        orphanReconcile = null;
        logger.error("Failed to reconcile orphaned pipeline runs", { error });
      });
  }
  return orphanReconcile;
}
