import { describe, expect, it } from "vitest";
import {
  type DigestEntry,
  renderDigestMarkdown,
  sortDigestEntries,
  sqliteTimestamp,
} from "./daily-digest";

function entry(overrides: Partial<DigestEntry>): DigestEntry {
  return {
    id: "1",
    title: "Full Stack Developer",
    employer: "Acme",
    location: "Toronto, ON",
    source: "greenhouse",
    jobUrl: "https://boards.greenhouse.io/acme/1",
    applicationLink: "https://boards.greenhouse.io/acme/1/apply",
    datePosted: null,
    discoveredAt: "2026-12-05 09:00:00",
    suitabilityScore: null,
    isRemote: false,
    ...overrides,
  };
}

describe("sqliteTimestamp", () => {
  it("formats a date as SQLite UTC text", () => {
    expect(sqliteTimestamp(new Date("2026-12-05T09:30:15.000Z"))).toBe(
      "2026-12-05 09:30:15",
    );
  });
});

describe("sortDigestEntries", () => {
  it("ranks by score, puts unscored last, then newest first", () => {
    const sorted = sortDigestEntries([
      entry({
        id: "a",
        suitabilityScore: null,
        discoveredAt: "2026-12-05 10:00:00",
      }),
      entry({
        id: "b",
        suitabilityScore: 70,
        discoveredAt: "2026-12-04 10:00:00",
      }),
      entry({
        id: "c",
        suitabilityScore: 90,
        discoveredAt: "2026-12-03 10:00:00",
      }),
      entry({
        id: "d",
        suitabilityScore: null,
        discoveredAt: "2026-12-05 11:00:00",
      }),
    ]);
    expect(sorted.map((e) => e.id)).toEqual(["c", "b", "d", "a"]);
  });
});

describe("renderDigestMarkdown", () => {
  it("lists each job with apply and posting links", () => {
    const md = renderDigestMarkdown(
      [entry({ suitabilityScore: 82.4, isRemote: true })],
      { generatedAt: "2026-12-05T10:00:00.000Z", hours: 24 },
    );
    expect(md).toContain("# Job digest");
    expect(md).toContain("discovered in the last 24 hours: 1.");
    expect(md).toContain("## 1. Full Stack Developer");
    expect(md).toContain("Acme | Toronto, ON | remote | greenhouse | score 82");
    expect(md).toContain("Apply: https://boards.greenhouse.io/acme/1/apply");
    expect(md).toContain("Posting: https://boards.greenhouse.io/acme/1");
  });

  it("falls back to the posting URL when there is no apply link", () => {
    const md = renderDigestMarkdown([entry({ applicationLink: null })], {
      generatedAt: "2026-12-05T10:00:00.000Z",
      hours: 24,
    });
    expect(md).toContain("Apply: https://boards.greenhouse.io/acme/1\n");
  });

  it("says so when there are no new jobs", () => {
    const md = renderDigestMarkdown([], {
      generatedAt: "2026-12-05T10:00:00.000Z",
      hours: 24,
    });
    expect(md).toContain("No new jobs in this window.");
  });
});
