import { beforeEach, describe, expect, it, vi } from "vitest";

// The reader is replaced so no network request is made.
const mockRunAvature = vi.fn();
vi.mock("../src/run", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/run")>()),
  runAvature: mockRunAvature,
}));

const { manifest } = await import("../manifest");

describe("avature manifest", () => {
  beforeEach(() => {
    mockRunAvature.mockReset();
  });

  it("reads each company from the avatureWatchlist setting", async () => {
    mockRunAvature.mockResolvedValue({ success: true, jobs: [] });

    const result = await manifest.run({
      source: "avature",
      selectedSources: ["avature"],
      settings: {
        avatureWatchlist: JSON.stringify([
          { companyName: "Acme", careerUrl: "https://careers.acme.com/" },
        ]),
      },
      searchTerms: ["developer"],
    } as unknown as Parameters<typeof manifest.run>[0]);

    expect(mockRunAvature).toHaveBeenCalledTimes(1);
    expect(mockRunAvature.mock.calls[0][0]).toMatchObject({
      companyName: "Acme",
      careerUrl: "https://careers.acme.com/",
    });
    expect(result.targetOutcomes).toEqual([
      expect.objectContaining({
        company: "Acme",
        platform: "avature",
        status: "empty",
      }),
    ]);
  });

  it("returns no jobs when the setting is missing", async () => {
    const result = await manifest.run({
      source: "avature",
      selectedSources: ["avature"],
      settings: {},
      searchTerms: [],
    } as unknown as Parameters<typeof manifest.run>[0]);

    expect(mockRunAvature).not.toHaveBeenCalled();
    expect(result).toMatchObject({ success: true, jobs: [] });
  });
});
