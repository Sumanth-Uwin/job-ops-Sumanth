/**
 * In-process pipeline lock. Kept in its own tiny module so other runners
 * (e.g. score-all) can check it without importing the whole orchestrator.
 */

export const PIPELINE_ALREADY_RUNNING_MESSAGE = "Pipeline is already running";
export const SCORE_ALL_BUSY_MESSAGE =
  "Score all is in progress. Wait for it to finish or cancel it first.";

let pipelineLockHeld = false;

/** Take the lock. Returns false when a run already holds it. */
export function tryAcquirePipelineLock(): boolean {
  if (pipelineLockHeld) return false;
  pipelineLockHeld = true;
  return true;
}

export function releasePipelineLock(): void {
  pipelineLockHeld = false;
}

export function isPipelineLockHeld(): boolean {
  return pipelineLockHeld;
}
