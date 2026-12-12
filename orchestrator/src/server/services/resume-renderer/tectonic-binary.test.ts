import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { findOnPath, resolveTectonicBinary } from "./tectonic-binary";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "job-ops-tectonic-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe("resolveTectonicBinary", () => {
  it("prefers TECTONIC_PATH over everything else", () => {
    expect(
      resolveTectonicBinary({
        env: { TECTONIC_PATH: "/opt/tectonic", TECTONIC_BIN: "/other" },
        fallbacks: [process.execPath],
      }),
    ).toBe("/opt/tectonic");
  });

  it("still honours the legacy TECTONIC_BIN override", () => {
    expect(resolveTectonicBinary({ env: { TECTONIC_BIN: "/legacy" } })).toBe(
      "/legacy",
    );
  });

  it("uses tectonic found on PATH before fallbacks", async () => {
    const binDir = await makeTempDir();
    const binary = join(binDir, "tectonic");
    await writeFile(binary, "", "utf8");

    expect(
      resolveTectonicBinary({
        env: { PATH: binDir },
        platform: "linux",
        fallbacks: [process.execPath],
      }),
    ).toBe(binary);
  });

  it("finds tectonic.exe on a Windows PATH via PATHEXT", async () => {
    const binDir = await makeTempDir();
    const binary = join(binDir, "tectonic.exe");
    await writeFile(binary, "", "utf8");

    expect(
      findOnPath("tectonic", { PATH: binDir, PATHEXT: ".EXE" }, "win32"),
    ).toBe(binary);
  });

  it("falls back to the first existing fallback when not on PATH", async () => {
    const dir = await makeTempDir();
    await mkdir(join(dir, "empty-bin"));
    const fallback = join(dir, "tectonic.exe");
    await writeFile(fallback, "", "utf8");

    expect(
      resolveTectonicBinary({
        env: { PATH: join(dir, "empty-bin") },
        platform: "linux",
        fallbacks: [join(dir, "missing.exe"), fallback],
      }),
    ).toBe(fallback);
  });

  it("returns plain `tectonic` when nothing is found", () => {
    expect(
      resolveTectonicBinary({
        env: { PATH: "" },
        fallbacks: ["/definitely/missing/tectonic.exe"],
      }),
    ).toBe("tectonic");
  });
});
