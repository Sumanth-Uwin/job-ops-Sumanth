/**
 * Single source of experience priorities for every scoring path (pipeline
 * runs and score-all). Explicit priorities win; otherwise the priorities of
 * the most recent pipeline run in this process are reused, so score-all
 * scores jobs the same way the last automatic run did.
 */

import type { ExperiencePriority } from "@shared/types";

let lastUsedPriorities: ExperiencePriority[] | undefined;

/** Resolve the priorities to score with, remembering explicit ones. */
export function resolveExperiencePriorities(
  explicit?: ExperiencePriority[] | null,
): ExperiencePriority[] | undefined {
  if (explicit && explicit.length > 0) {
    lastUsedPriorities = [...explicit];
    return [...explicit];
  }
  return lastUsedPriorities ? [...lastUsedPriorities] : undefined;
}

/** Test helper. */
export function resetExperiencePrioritiesForTests(): void {
  lastUsedPriorities = undefined;
}
