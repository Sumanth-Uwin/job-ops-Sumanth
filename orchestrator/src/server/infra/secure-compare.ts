import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Constant-time string comparison.
 *
 * Both inputs are hashed with SHA-256 first so the comparison runs on
 * fixed-length buffers and does not leak the expected value's length.
 */
export function safeEqualStrings(actual: string, expected: string): boolean {
  const a = createHash("sha256").update(actual, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}
