import type { PipelineConfig } from "@shared/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getProgress, resetProgress } from "../progress";
import {
  DEFAULT_EXTRACTOR_TIMEOUT_MS,
  discoverJobsStep,
  resolveExtractorTimeoutMs,
} from "./discover-jobs";

vi.mock("@server/repositories/settings", () => ({
  getAllSettings: vi.fn(),
}));

vi.mock("@server/repositories/jobs", () => ({
  getAllJobUrls: vi.fn().mockResolvedValue([]),
}));

vi.mock("@server/extractors/registry", () => ({
  getExtractorRegistry: vi.fn(),
}));

const baseConfig: PipelineConfig = {
  topN: 10,
  minSuitabilityScore: 50,
  sources: ["indeed", "linkedin", "adzuna"],
  outputDir: "./tmp",
  enableCrawling: true,
  enableScoring: true,
  enableImporting: true,
  enableAutoTailoring: true,
};

describe("discoverJobsStep", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetProgress();
  });

  it("aggregates source errors for enabled sources", async () => {
    const settingsRepo = await import("@server/repositories/settings");
    const registryModule = await import("@server/extractors/registry");

    const jobspyManifest = {
      id: "jobspy",
      displayName: "JobSpy",
      providesSources: ["indeed", "linkedin", "glassdoor"],
      run: vi.fn().mockResolvedValue({
        success: true,
        jobs: [
          {
            source: "linkedin",
            title: "Engineer",
            employer: "ACME",
            jobUrl: "https://example.com/job",
          },
        ],
      }),
    };
    const adzunaManifest2 = {
      id: "adzuna",
      displayName: "Adzuna",
      providesSources: ["adzuna"],
      run: vi.fn().mockResolvedValue({
        success: false,
        jobs: [],
        error: "login failed",
      }),
    };

    vi.mocked(settingsRepo.getAllSettings).mockResolvedValue({
      searchTerms: JSON.stringify(["engineer"]),
    } as any);

    vi.mocked(registryModule.getExtractorRegistry).mockResolvedValue({
      manifests: new Map([
        ["jobspy", jobspyManifest as any],
        ["adzuna", adzunaManifest2 as any],
      ]),
      manifestBySource: new Map([
        ["indeed", jobspyManifest as any],
        ["linkedin", jobspyManifest as any],
        ["glassdoor", jobspyManifest as any],
        ["adzuna", adzunaManifest2 as any],
      ]),
      availableSources: ["indeed", "linkedin", "glassdoor", "adzuna"],
    } as any);

    const result = await discoverJobsStep({ mergedConfig: baseConfig });

    expect(result.discoveredJobs).toHaveLength(1);
    expect(result.sourceErrors).toEqual([
      "Adzuna: login failed (sources: adzuna)",
    ]);
    expect(jobspyManifest.run).toHaveBeenCalledWith(
      expect.objectContaining({ selectedSources: ["indeed", "linkedin"] }),
    );
  });

  it("throws when all enabled sources fail", async () => {
    const settingsRepo = await import("@server/repositories/settings");
    const registryModule = await import("@server/extractors/registry");

    const adzunaManifest = {
      id: "adzuna",
      displayName: "Adzuna",
      providesSources: ["adzuna"],
      run: vi.fn().mockResolvedValue({
        success: false,
        jobs: [],
        error: "boom",
      }),
    };

    vi.mocked(settingsRepo.getAllSettings).mockResolvedValue({
      searchTerms: JSON.stringify(["engineer"]),
    } as any);

    vi.mocked(registryModule.getExtractorRegistry).mockResolvedValue({
      manifests: new Map([["adzuna", adzunaManifest as any]]),
      manifestBySource: new Map([["adzuna", adzunaManifest as any]]),
      availableSources: ["adzuna"],
    } as any);

    await expect(
      discoverJobsStep({
        mergedConfig: {
          ...baseConfig,
          sources: ["adzuna"],
        },
      }),
    ).rejects.toThrow(
      "All sources failed: Adzuna: boom (sources: adzuna)",
    );
  });

  it("throws when all requested sources are incompatible for country", async () => {
    const settingsRepo = await import("@server/repositories/settings");
    const registryModule = await import("@server/extractors/registry");

    vi.mocked(settingsRepo.getAllSettings).mockResolvedValue({
      searchTerms: JSON.stringify(["engineer"]),
      jobspyCountryIndeed: "japan",
    } as any);

    vi.mocked(registryModule.getExtractorRegistry).mockResolvedValue({
      manifests: new Map(),
      manifestBySource: new Map(),
      availableSources: [],
    } as any);

    await expect(
      discoverJobsStep({
        mergedConfig: {
          ...baseConfig,
          sources: ["glassdoor"],
        },
      }),
    ).rejects.toThrow(
      "No compatible sources for selected country: Japan",
    );
  });

  it("marks a hung extractor as failed after the timeout and keeps the others", async () => {
    const settingsRepo = await import("@server/repositories/settings");
    const registryModule = await import("@server/extractors/registry");

    let hungShouldCancel: (() => boolean) | undefined;
    const hungManifest = {
      id: "hung",
      displayName: "Hung",
      providesSources: ["indeed"],
      run: vi.fn((ctx: { shouldCancel?: () => boolean }) => {
        hungShouldCancel = ctx.shouldCancel;
        return new Promise(() => {});
      }),
    };
    const okManifest = {
      id: "adzuna",
      displayName: "Adzuna",
      providesSources: ["adzuna"],
      run: vi.fn().mockResolvedValue({
        success: true,
        jobs: [
          {
            source: "adzuna",
            title: "Engineer",
            employer: "ACME",
            jobUrl: "https://example.com/ok",
          },
        ],
      }),
    };

    vi.mocked(settingsRepo.getAllSettings).mockResolvedValue({
      searchTerms: JSON.stringify(["engineer"]),
    } as any);
    vi.mocked(registryModule.getExtractorRegistry).mockResolvedValue({
      manifests: new Map([
        ["hung", hungManifest as any],
        ["adzuna", okManifest as any],
      ]),
      manifestBySource: new Map([
        ["indeed", hungManifest as any],
        ["adzuna", okManifest as any],
      ]),
      availableSources: ["indeed", "adzuna"],
    } as any);

    const result = await discoverJobsStep({
      mergedConfig: { ...baseConfig, sources: ["indeed", "adzuna"] },
      extractorTimeoutMs: 50,
    });

    expect(result.discoveredJobs).toHaveLength(1);
    expect(result.sourceErrors).toEqual([
      expect.stringMatching(/^Hung: timed out/),
    ]);
    // The abandoned extractor is told to stop cooperatively.
    expect(hungShouldCancel?.()).toBe(true);
  });

  it("stops waiting for a hung extractor when the run is cancelled", async () => {
    const settingsRepo = await import("@server/repositories/settings");
    const registryModule = await import("@server/extractors/registry");

    const hungManifest = {
      id: "hung",
      displayName: "Hung",
      providesSources: ["adzuna"],
      run: vi.fn(() => new Promise(() => {})),
    };
    vi.mocked(settingsRepo.getAllSettings).mockResolvedValue({
      searchTerms: JSON.stringify(["engineer"]),
    } as any);
    vi.mocked(registryModule.getExtractorRegistry).mockResolvedValue({
      manifests: new Map([["hung", hungManifest as any]]),
      manifestBySource: new Map([["adzuna", hungManifest as any]]),
      availableSources: ["adzuna"],
    } as any);

    let cancelled = false;
    setTimeout(() => {
      cancelled = true;
    }, 20);
    const started = Date.now();
    const result = await discoverJobsStep({
      mergedConfig: { ...baseConfig, sources: ["adzuna"] },
      shouldCancel: () => cancelled,
      extractorTimeoutMs: 60_000,
    });

    expect(Date.now() - started).toBeLessThan(5_000);
    expect(result.discoveredJobs).toEqual([]);
  });

  it("reads the extractor timeout from the environment", () => {
    expect(resolveExtractorTimeoutMs({})).toBe(DEFAULT_EXTRACTOR_TIMEOUT_MS);
    expect(
      resolveExtractorTimeoutMs({ PIPELINE_EXTRACTOR_TIMEOUT_MINUTES: "5" }),
    ).toBe(5 * 60 * 1000);
    expect(
      resolveExtractorTimeoutMs({ PIPELINE_EXTRACTOR_TIMEOUT_MINUTES: "-1" }),
    ).toBe(DEFAULT_EXTRACTOR_TIMEOUT_MS);
  });

  it("does not throw when no sources are requested", async () => {
    const settingsRepo = await import("@server/repositories/settings");
    const registryModule = await import("@server/extractors/registry");

    vi.mocked(settingsRepo.getAllSettings).mockResolvedValue({
      searchTerms: JSON.stringify(["engineer"]),
      jobspyCountryIndeed: "united states",
    } as any);

    vi.mocked(registryModule.getExtractorRegistry).mockResolvedValue({
      manifests: new Map(),
      manifestBySource: new Map(),
      availableSources: [],
    } as any);

    const result = await discoverJobsStep({
      mergedConfig: {
        ...baseConfig,
        sources: [],
      },
    });

    expect(result.discoveredJobs).toEqual([]);
    expect(result.sourceErrors).toEqual([]);
  });

  it("drops discovered jobs when employer matches blocked company keywords", async () => {
    const settingsRepo = await import("@server/repositories/settings");
    const registryModule = await import("@server/extractors/registry");

    const jobspyManifest = {
      id: "jobspy",
      displayName: "JobSpy",
      providesSources: ["indeed", "linkedin", "glassdoor"],
      run: vi.fn().mockResolvedValue({
        success: true,
        jobs: [
          {
            source: "linkedin",
            title: "Engineer",
            employer: "Acme Staffing",
            jobUrl: "https://example.com/job-1",
          },
          {
            source: "linkedin",
            title: "Engineer II",
            employer: "Contoso",
            jobUrl: "https://example.com/job-2",
          },
        ],
      }),
    };

    vi.mocked(settingsRepo.getAllSettings).mockResolvedValue({
      searchTerms: JSON.stringify(["engineer"]),
      blockedCompanyKeywords: JSON.stringify(["recruit", "staffing"]),
    } as any);

    vi.mocked(registryModule.getExtractorRegistry).mockResolvedValue({
      manifests: new Map([["jobspy", jobspyManifest as any]]),
      manifestBySource: new Map([
        ["indeed", jobspyManifest as any],
        ["linkedin", jobspyManifest as any],
        ["glassdoor", jobspyManifest as any],
      ]),
      availableSources: ["indeed", "linkedin", "glassdoor"],
    } as any);

    const result = await discoverJobsStep({
      mergedConfig: {
        ...baseConfig,
        sources: ["linkedin"],
      },
    });

    expect(result.discoveredJobs).toHaveLength(1);
    expect(result.discoveredJobs[0]?.employer).toBe("Contoso");
  });

  it("applies shared city filtering for sources without native city filtering", async () => {
    const settingsRepo = await import("@server/repositories/settings");
    const registryModule = await import("@server/extractors/registry");

    const adzunaManifest = {
      id: "adzuna",
      displayName: "Adzuna",
      providesSources: ["adzuna"],
      run: vi.fn().mockResolvedValue({
        success: true,
        jobs: [
          {
            source: "adzuna",
            title: "Engineer - Leeds",
            employer: "ACME",
            location: "Leeds, England, UK",
            jobUrl: "https://example.com/adz-1",
          },
          {
            source: "adzuna",
            title: "Engineer - London",
            employer: "ACME",
            location: "London, England, UK",
            jobUrl: "https://example.com/adz-2",
          },
        ],
      }),
    };
    const hiringcafeManifest = {
      id: "hiringcafe",
      displayName: "HiringCafe",
      providesSources: ["hiringcafe"],
      run: vi.fn().mockResolvedValue({
        success: true,
        jobs: [
          {
            source: "hiringcafe",
            title: "Developer - Leeds",
            employer: "Contoso",
            location: "Leeds, England, UK",
            jobUrl: "https://example.com/hc-1",
          },
        ],
      }),
    };

    vi.mocked(settingsRepo.getAllSettings).mockResolvedValue({
      searchTerms: JSON.stringify(["engineer"]),
      searchCities: "Leeds",
      jobspyCountryIndeed: "united kingdom",
    } as any);

    vi.mocked(registryModule.getExtractorRegistry).mockResolvedValue({
      manifests: new Map([
        ["adzuna", adzunaManifest as any],
        ["hiringcafe", hiringcafeManifest as any],
      ]),
      manifestBySource: new Map([
        ["adzuna", adzunaManifest as any],
        ["hiringcafe", hiringcafeManifest as any],
      ]),
      availableSources: ["adzuna", "hiringcafe"],
    } as any);

    const result = await discoverJobsStep({
      mergedConfig: {
        ...baseConfig,
        sources: ["adzuna", "hiringcafe"],
      },
    });

    expect(result.discoveredJobs).toHaveLength(2);
    expect(
      result.discoveredJobs.every((job) => job.location?.includes("Leeds")),
    ).toBe(true);
  });

  it("drops discovered jobs whose locations clearly point to another country", async () => {
    const settingsRepo = await import("@server/repositories/settings");
    const registryModule = await import("@server/extractors/registry");

    const jobspyManifest = {
      id: "jobspy",
      displayName: "JobSpy",
      providesSources: ["indeed", "linkedin", "glassdoor"],
      run: vi.fn().mockResolvedValue({
        success: true,
        jobs: [
          {
            source: "linkedin",
            title: "Engineer - Canada",
            employer: "Maple",
            location: "Toronto, ON, Canada",
            jobUrl: "https://example.com/ca-1",
          },
          {
            source: "linkedin",
            title: "Engineer - UK",
            employer: "Brit",
            location: "London, UK",
            jobUrl: "https://example.com/uk-1",
          },
          {
            source: "linkedin",
            title: "Engineer - US",
            employer: "Stars",
            location: "Remote (US)",
            jobUrl: "https://example.com/us-1",
          },
          {
            source: "linkedin",
            title: "Engineer - Remote",
            employer: "Anywhere",
            location: "Remote",
            jobUrl: "https://example.com/remote-1",
          },
        ],
      }),
    };

    vi.mocked(settingsRepo.getAllSettings).mockResolvedValue({
      searchTerms: JSON.stringify(["engineer"]),
      jobspyCountryIndeed: "canada",
    } as any);

    vi.mocked(registryModule.getExtractorRegistry).mockResolvedValue({
      manifests: new Map([["jobspy", jobspyManifest as any]]),
      manifestBySource: new Map([
        ["indeed", jobspyManifest as any],
        ["linkedin", jobspyManifest as any],
        ["glassdoor", jobspyManifest as any],
      ]),
      availableSources: ["indeed", "linkedin", "glassdoor"],
    } as any);

    const result = await discoverJobsStep({
      mergedConfig: {
        ...baseConfig,
        sources: ["linkedin"],
      },
    });

    expect(result.discoveredJobs).toHaveLength(2);
    expect(result.discoveredJobs.map((job) => job.jobUrl)).toEqual([
      "https://example.com/ca-1",
      "https://example.com/remote-1",
    ]);
  });

  it("tracks source completion counters across source transitions", async () => {
    const settingsRepo = await import("@server/repositories/settings");
    const jobsRepo = await import("@server/repositories/jobs");
    const registryModule = await import("@server/extractors/registry");

    const jobspyManifest = {
      id: "jobspy",
      displayName: "JobSpy",
      providesSources: ["indeed", "linkedin", "glassdoor"],
      run: vi.fn().mockResolvedValue({ success: true, jobs: [] }),
    };
    const adzunaManifest = {
      id: "adzuna",
      displayName: "Adzuna",
      providesSources: ["adzuna"],
      run: vi.fn().mockResolvedValue({ success: true, jobs: [] }),
    };
    const hiringcafeManifest = {
      id: "hiringcafe",
      displayName: "HiringCafe",
      providesSources: ["hiringcafe"],
      run: vi.fn().mockResolvedValue({ success: true, jobs: [] }),
    };

    vi.mocked(settingsRepo.getAllSettings).mockResolvedValue({
      searchTerms: JSON.stringify(["engineer"]),
    } as any);
    vi.mocked(jobsRepo.getAllJobUrls).mockResolvedValue([
      "https://example.com/existing",
    ]);

    vi.mocked(registryModule.getExtractorRegistry).mockResolvedValue({
      manifests: new Map([
        ["jobspy", jobspyManifest as any],
        ["adzuna", adzunaManifest as any],
        ["hiringcafe", hiringcafeManifest as any],
      ]),
      manifestBySource: new Map([
        ["indeed", jobspyManifest as any],
        ["linkedin", jobspyManifest as any],
        ["glassdoor", jobspyManifest as any],
        ["adzuna", adzunaManifest as any],
        ["hiringcafe", hiringcafeManifest as any],
      ]),
      availableSources: [
        "indeed",
        "linkedin",
        "glassdoor",
        "adzuna",
        "hiringcafe",
      ],
    } as any);

    await discoverJobsStep({
      mergedConfig: {
        ...baseConfig,
        sources: ["linkedin", "adzuna", "hiringcafe"],
      },
    });

    const progress = getProgress();
    expect(progress.crawlingSourcesTotal).toBe(3);
    expect(progress.crawlingSourcesCompleted).toBe(3);
    expect(adzunaManifest.run).toHaveBeenCalledWith(
      expect.objectContaining({
        getExistingJobUrls: expect.any(Function),
      }),
    );

    const [{ getExistingJobUrls }] = adzunaManifest.run.mock.calls[0] as [
      { getExistingJobUrls: () => Promise<string[]> },
    ];
    await expect(getExistingJobUrls()).resolves.toEqual([
      "https://example.com/existing",
    ]);
  });
});
