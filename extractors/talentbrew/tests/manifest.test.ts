import { beforeEach, describe, expect, it, vi } from "vitest";

// The reader is replaced so no network request is made.
const mockRunTalentBrew = vi.fn();
vi.mock("../src/run", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/run")>()),
  runTalentBrew: mockRunTalentBrew,
}));

const { manifest } = await import("../manifest");

describe("talentbrew manifest", () => {
  beforeEach(() => {
    mockRunTalentBrew.mockReset();
  });

  it("reads each company from the talentbrewWatchlist setting", async () => {
    mockRunTalentBrew.mockResolvedValue({ success: true, jobs: [] });

    const result = await manifest.run({
      source: "talentbrew",
      selectedSources: ["talentbrew"],
      settings: {
        talentbrewWatchlist: JSON.stringify([
          { companyName: "Acme", careerUrl: "https://careers.acme.com/" },
        ]),
      },
      searchTerms: ["developer"],
    } as unknown as Parameters<typeof manifest.run>[0]);

    expect(mockRunTalentBrew).toHaveBeenCalledTimes(1);
    expect(mockRunTalentBrew.mock.calls[0][0]).toMatchObject({
      companyName: "Acme",
      careerUrl: "https://careers.acme.com/",
    });
    expect(result.targetOutcomes).toEqual([
      expect.objectContaining({
        company: "Acme",
        platform: "talentbrew",
        status: "empty",
      }),
    ]);
  });

  it("returns no jobs when the setting is missing", async () => {
    const result = await manifest.run({
      source: "talentbrew",
      selectedSources: ["talentbrew"],
      settings: {},
      searchTerms: [],
    } as unknown as Parameters<typeof manifest.run>[0]);

    expect(mockRunTalentBrew).not.toHaveBeenCalled();
    expect(result).toMatchObject({ success: true, jobs: [] });
  });
});
