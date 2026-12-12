import { describe, expect, it } from "vitest";
import {
  type MatchableJob,
  matchesSavedSearch,
  matchSavedSearches,
  type SavedSearchCriteria,
} from "./saved-search-matcher";

const none: SavedSearchCriteria = {
  provinces: [],
  cities: [],
  remoteOk: false,
  categories: [],
  keywords: [],
  excludeWords: [],
};

function job(overrides: Partial<MatchableJob> = {}): MatchableJob {
  return {
    title: "Software Engineer",
    location: "Toronto, ON",
    jobDescription: "Build TypeScript services.",
    jobFunction: "Software Engineering",
    isRemote: false,
    ...overrides,
  };
}

describe("matchesSavedSearch", () => {
  it("matches any job when no criteria are set", () => {
    expect(matchesSavedSearch(job(), none)).toBe(true);
  });

  it("matches a job whose location names one of the provinces", () => {
    const search = { ...none, provinces: ["ON"] };
    expect(matchesSavedSearch(job({ location: "Toronto, ON" }), search)).toBe(
      true,
    );
    expect(matchesSavedSearch(job({ location: "Vancouver, BC" }), search)).toBe(
      false,
    );
  });

  it("matches a full province name in the location text", () => {
    const search = { ...none, provinces: ["ON"] };
    expect(
      matchesSavedSearch(job({ location: "Ontario, Canada" }), search),
    ).toBe(true);
  });

  it("does not read the word 'on' in on-site as Ontario", () => {
    const search = { ...none, provinces: ["ON"] };
    expect(
      matchesSavedSearch(job({ location: "London, on-site" }), search),
    ).toBe(false);
  });

  it("matches cities as whole words, ignoring case", () => {
    const search = { ...none, cities: ["montreal"] };
    expect(matchesSavedSearch(job({ location: "Montreal, QC" }), search)).toBe(
      true,
    );
    expect(
      matchesSavedSearch(job({ location: "Montrealish Ventures" }), search),
    ).toBe(false);
  });

  it("with places set and remoteOk, accepts remote jobs outside them", () => {
    const search = { ...none, provinces: ["ON"], remoteOk: true };
    const remote = job({ location: "Anywhere", isRemote: true });
    expect(matchesSavedSearch(remote, search)).toBe(true);
    expect(matchesSavedSearch(job({ location: "Calgary, AB" }), search)).toBe(
      false,
    );
  });

  it("with places set and remoteOk false, rejects remote jobs outside them", () => {
    const search = { ...none, provinces: ["ON"] };
    expect(
      matchesSavedSearch(job({ location: "Remote", isRemote: true }), search),
    ).toBe(false);
  });

  it("with no places and remoteOk, accepts only remote jobs", () => {
    const search = { ...none, remoteOk: true };
    expect(
      matchesSavedSearch(
        job({ location: "Remote - Canada", isRemote: null }),
        search,
      ),
    ).toBe(true);
    expect(matchesSavedSearch(job({ location: "Ottawa, ON" }), search)).toBe(
      false,
    );
  });

  it("requires a category in the job function or title", () => {
    const search = { ...none, categories: ["engineering"] };
    expect(matchesSavedSearch(job(), search)).toBe(true);
    expect(
      matchesSavedSearch(
        job({ title: "Accountant", jobFunction: "Finance" }),
        search,
      ),
    ).toBe(false);
  });

  it("requires a keyword in the title or description", () => {
    const search = { ...none, keywords: ["typescript", "golang"] };
    expect(matchesSavedSearch(job(), search)).toBe(true);
    expect(
      matchesSavedSearch(job({ jobDescription: "Java and SQL" }), search),
    ).toBe(false);
  });

  it("rejects a job containing any excluded word", () => {
    const search = {
      ...none,
      keywords: ["engineer"],
      excludeWords: ["intern"],
    };
    expect(matchesSavedSearch(job(), search)).toBe(true);
    expect(
      matchesSavedSearch(job({ title: "Software Engineer Intern" }), search),
    ).toBe(false);
  });

  it("requires every set criterion to pass", () => {
    const search = {
      ...none,
      provinces: ["ON"],
      categories: ["software"],
      keywords: ["typescript"],
    };
    expect(matchesSavedSearch(job(), search)).toBe(true);
    expect(
      matchesSavedSearch(job({ jobDescription: "Python only" }), search),
    ).toBe(false);
  });

  it("handles missing location and description", () => {
    expect(
      matchesSavedSearch(job({ location: null, jobDescription: null }), {
        ...none,
        provinces: ["ON"],
      }),
    ).toBe(false);
  });
});

describe("matchSavedSearches", () => {
  it("returns the ids of matching searches in input order", () => {
    const searches = [
      { ...none, id: "ontario", provinces: ["ON"] },
      { ...none, id: "bc", provinces: ["BC"] },
      { ...none, id: "any", keywords: ["typescript"] },
    ];
    expect(matchSavedSearches(job(), searches)).toEqual(["ontario", "any"]);
  });
});
