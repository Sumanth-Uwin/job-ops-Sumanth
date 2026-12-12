import { existsSync, statSync } from "node:fs";
import { delimiter, isAbsolute, join, resolve } from "node:path";

const TECTONIC_COMMAND = "tectonic";

export interface ResolveTectonicBinaryOptions {
  /**
   * Last-resort locations checked (in order) only when no env override is set
   * and `tectonic` is not on PATH. Only paths that exist are returned.
   */
  fallbacks?: readonly string[];
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * Returns the absolute path of `command` if it is found on PATH, else null.
 * On Windows, PATHEXT extensions (e.g. .EXE) are tried as well.
 */
export function findOnPath(
  command: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const rawPath = env.PATH ?? env.Path ?? "";
  if (!rawPath) return null;

  const extensions =
    platform === "win32"
      ? ["", ...(env.PATHEXT ?? ".EXE;.CMD;.BAT;.COM").split(";")]
      : [""];
  const pathDelimiter = platform === "win32" ? ";" : delimiter;

  for (const dir of rawPath.split(pathDelimiter)) {
    const trimmed = dir.trim().replace(/^"(.*)"$/, "$1");
    if (!trimmed) continue;
    for (const ext of extensions) {
      const candidate = join(trimmed, `${command}${ext.toLowerCase()}`);
      if (isFile(candidate)) return candidate;
    }
  }
  return null;
}

/**
 * Resolve the Tectonic executable:
 * 1. `TECTONIC_PATH` env (or legacy `TECTONIC_BIN`)
 * 2. `tectonic` on PATH
 * 3. the first existing `fallbacks` entry
 * 4. plain `tectonic` (spawn fails with ENOENT, surfaced as a helpful error)
 */
export function resolveTectonicBinary(
  options: ResolveTectonicBinaryOptions = {},
): string {
  const env = options.env ?? process.env;
  const fromEnv = env.TECTONIC_PATH?.trim() || env.TECTONIC_BIN?.trim();
  if (fromEnv) return fromEnv;

  const onPath = findOnPath(TECTONIC_COMMAND, env, options.platform);
  if (onPath) return onPath;

  for (const fallback of options.fallbacks ?? []) {
    const candidate = isAbsolute(fallback) ? fallback : resolve(fallback);
    if (existsSync(candidate)) return candidate;
  }

  return TECTONIC_COMMAND;
}
