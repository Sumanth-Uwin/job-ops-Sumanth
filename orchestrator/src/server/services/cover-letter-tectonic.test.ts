import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@server/repositories/settings", () => ({
  getSetting: vi.fn(async () => null),
}));

import {
  resolveCoverLetterTectonicBinary,
  resolveCoverLetterTemplateZip,
} from "./cover-letter-tectonic";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "job-ops-cover-letter-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe("cover letter tectonic configuration", () => {
  it("uses TECTONIC_PATH when set", () => {
    expect(
      resolveCoverLetterTectonicBinary({ TECTONIC_PATH: "/usr/bin/tectonic" }),
    ).toBe("/usr/bin/tectonic");
  });

  it("does not hardcode a machine-specific tectonic path", () => {
    const resolved = resolveCoverLetterTectonicBinary({ PATH: "" });
    // Without env/PATH the legacy location is only used if it exists.
    expect(resolved === "tectonic" || resolved.endsWith("tectonic.exe")).toBe(
      true,
    );
  });

  it("uses COVER_LETTER_TEMPLATE_ZIP when set", () => {
    expect(
      resolveCoverLetterTemplateZip({
        COVER_LETTER_TEMPLATE_ZIP: "/templates/letter.zip",
      }),
    ).toBe("/templates/letter.zip");
  });

  it("discovers a cover letter zip in the legacy directory by pattern", async () => {
    const dir = await makeTempDir();
    await writeFile(join(dir, "resume.zip"), "", "utf8");
    await writeFile(join(dir, "My_Cover_letter_Template.zip"), "", "utf8");

    expect(resolveCoverLetterTemplateZip({}, dir)).toBe(
      join(dir, "My_Cover_letter_Template.zip"),
    );
  });

  it("returns null when no template is configured or discoverable", async () => {
    const dir = await makeTempDir();
    expect(resolveCoverLetterTemplateZip({}, dir)).toBeNull();
  });
});
