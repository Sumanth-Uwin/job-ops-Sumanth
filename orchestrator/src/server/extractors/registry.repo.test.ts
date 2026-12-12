import { readdirSync, statSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  EXTRACTOR_SOURCE_IDS,
  type ExtractorSourceId,
  PIPELINE_EXTRACTOR_SOURCE_IDS,
} from "@shared/extractors";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { discoverManifestPaths, loadManifestFromFile } from "./discovery";
import {
  __resetExtractorRegistryForTests,
  initializeExtractorRegistry,
} from "./registry";

// Integration check against the real extractors/ directory: catches extractors
// whose sources are missing from the shared catalog (silently skipped at
// runtime) and catalog pipeline sources that no extractor provides.

const EXTRACTORS_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../extractors",
);
const MANIFEST_CANDIDATES = ["manifest.ts", join("src", "manifest.ts")];

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function extractorDirsWithManifest(): string[] {
  return readdirSync(EXTRACTORS_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) =>
      MANIFEST_CANDIDATES.some((candidate) =>
        isFile(join(EXTRACTORS_ROOT, name, candidate)),
      ),
    )
    .sort();
}

describe("extractor registry against the repository extractors", () => {
  let previousStrict: string | undefined;

  beforeAll(() => {
    previousStrict = process.env.EXTRACTOR_REGISTRY_STRICT;
    // Strict mode turns any catalog mismatch into a hard failure.
    process.env.EXTRACTOR_REGISTRY_STRICT = "true";
    __resetExtractorRegistryForTests();
  });

  afterAll(() => {
    __resetExtractorRegistryForTests();
    if (previousStrict === undefined) {
      delete process.env.EXTRACTOR_REGISTRY_STRICT;
    } else {
      process.env.EXTRACTOR_REGISTRY_STRICT = previousStrict;
    }
  });

  it("discovers a manifest for every extractor directory that has one", async () => {
    const discovered = await discoverManifestPaths(EXTRACTORS_ROOT);
    const discoveredDirs = discovered
      .map((path) => path.slice(EXTRACTORS_ROOT.length + 1).split(sep)[0])
      .sort();

    expect(discoveredDirs).toEqual(extractorDirsWithManifest());
  });

  it("loads every manifest and declares only catalog sources", async () => {
    const paths = await discoverManifestPaths(EXTRACTORS_ROOT);
    expect(paths.length).toBeGreaterThan(0);

    for (const path of paths) {
      const manifest = await loadManifestFromFile(path);
      const unknown = manifest.providesSources.filter(
        (source) => !EXTRACTOR_SOURCE_IDS.includes(source as ExtractorSourceId),
      );
      expect(unknown, `${manifest.id} (${path})`).toEqual([]);
    }
  }, 60_000);

  it("registers every manifest and provides every pipeline catalog source", async () => {
    const registry = await initializeExtractorRegistry();
    const dirs = extractorDirsWithManifest();

    expect(registry.manifests.size).toBe(dirs.length);

    const missingProvider = PIPELINE_EXTRACTOR_SOURCE_IDS.filter(
      (source) => !registry.manifestBySource.has(source),
    );
    expect(missingProvider).toEqual([]);
    expect([...registry.availableSources].sort()).toEqual(
      [...PIPELINE_EXTRACTOR_SOURCE_IDS].sort(),
    );
  }, 60_000);
});
