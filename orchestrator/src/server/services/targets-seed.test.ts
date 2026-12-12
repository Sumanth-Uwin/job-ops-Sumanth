import { describe, expect, it } from "vitest";
import {
  boardTokenFromUrl,
  boardUrlFor,
  isIcimsBoardUrl,
  isWorkdayBoardUrl,
  loadSeedTargets,
  SEED_TARGETS_PATH,
  seedToWatchlistRow,
  toAtsTargets,
} from "./targets-seed";

describe("board addresses", () => {
  it("builds the public board address for each platform", () => {
    expect(boardUrlFor("ashby", "wealthsimple")).toBe(
      "https://jobs.ashbyhq.com/wealthsimple",
    );
    expect(boardUrlFor("lever", "plooto")).toBe("https://jobs.lever.co/plooto");
    expect(boardUrlFor("greenhouse", "tenstorrent")).toBe(
      "https://boards.greenhouse.io/tenstorrent",
    );
    expect(boardUrlFor("workday", "x")).toBeNull();
  });

  it("reads the token back out of a board address", () => {
    expect(boardTokenFromUrl("ashby", "https://jobs.ashbyhq.com/koho")).toBe(
      "koho",
    );
    expect(boardTokenFromUrl("lever", "https://jobs.lever.co/plooto/abc")).toBe(
      "plooto",
    );
    expect(
      boardTokenFromUrl("greenhouse", "https://boards.greenhouse.io/acme"),
    ).toBe("acme");
  });

  it("returns null when the address is not the platform's board", () => {
    expect(
      boardTokenFromUrl("ashby", "https://wealthsimple.com/careers"),
    ).toBeNull();
    expect(boardTokenFromUrl("lever", "not a url")).toBeNull();
  });
});

describe("job board detection", () => {
  it("detects Workday and iCIMS job-board hosts only", () => {
    expect(
      isWorkdayBoardUrl(
        "https://salesforce.wd12.myworkdayjobs.com/External_Career_Site",
      ),
    ).toBe(true);
    expect(isWorkdayBoardUrl("https://www.interac.ca/en/about/careers/")).toBe(
      false,
    );
    expect(isIcimsBoardUrl("https://employees-kinaxis.icims.com/jobs")).toBe(
      true,
    );
    expect(isIcimsBoardUrl("https://kinaxis.com/careers")).toBe(false);
  });
});

describe("seedToWatchlistRow", () => {
  it("stores a board platform under its board address", () => {
    expect(
      seedToWatchlistRow({
        company: "Wealthsimple",
        platform: "ashby",
        token: "wealthsimple",
        careersUrl: "https://www.wealthsimple.com/en-ca/careers",
      }),
    ).toEqual({
      atsType: "ashby",
      companyName: "Wealthsimple",
      careerUrl: "https://jobs.ashbyhq.com/wealthsimple",
    });
  });

  it("keeps the careers page for platforms without a token", () => {
    expect(
      seedToWatchlistRow({
        company: "Nuvei",
        platform: "custom",
        token: null,
        careersUrl: "https://nuvei.com/careers",
      }),
    ).toEqual({
      atsType: "custom",
      companyName: "Nuvei",
      careerUrl: "https://nuvei.com/careers",
    });
  });

  it("keeps Avature and TalentBrew rows under their own platform", () => {
    expect(
      seedToWatchlistRow({
        company: "National Bank",
        platform: "avature",
        token: null,
        careersUrl: "https://emplois.bnc.ca/en_CA/careers",
      })?.atsType,
    ).toBe("avature");
    expect(
      seedToWatchlistRow({
        company: "Acme",
        platform: "talentbrew",
        token: null,
        careersUrl: "https://jobs.acme.com/",
      })?.atsType,
    ).toBe("talentbrew");
  });

  it("stores a platform the watchlist does not know as unknown", () => {
    expect(
      seedToWatchlistRow({
        company: "Acme",
        platform: "smartrecruiters",
        token: null,
        careersUrl: "https://careers.smartrecruiters.com/Acme",
      })?.atsType,
    ).toBe("unknown");
  });

  it("skips a row with no usable address", () => {
    expect(
      seedToWatchlistRow({
        company: "Nowhere",
        platform: "custom",
        token: null,
        careersUrl: null,
      }),
    ).toBeNull();
  });
});

describe("toAtsTargets", () => {
  it("gives the ATS extractor a token for board platforms and a URL for the rest", () => {
    expect(
      toAtsTargets([
        {
          atsType: "ashby",
          companyName: "KOHO",
          careerUrl: "https://jobs.ashbyhq.com/koho",
        },
        {
          atsType: "custom",
          companyName: "Nuvei",
          careerUrl: "https://nuvei.com/careers",
        },
      ]),
    ).toEqual([
      { company: "KOHO", platform: "ashby", token: "koho", careersUrl: null },
      {
        company: "Nuvei",
        platform: "custom",
        token: null,
        careersUrl: "https://nuvei.com/careers",
      },
    ]);
  });
});

describe("seed file", () => {
  it("loads the company list that ships with the repo", () => {
    const targets = loadSeedTargets(SEED_TARGETS_PATH);
    expect(targets.length).toBeGreaterThan(100);
    expect(targets.some((t) => t.company === "Wealthsimple")).toBe(true);
  });
});
