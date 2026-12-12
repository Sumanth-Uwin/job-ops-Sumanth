import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  buildSearchUrl,
  extractJobId,
  normalizeSuccessFactorsRow,
  parseDisplayDate,
  parseSearchPage,
  parseSuccessFactorsEntries,
  parseTotal,
  runSuccessFactors,
} from "../src/run";

const SITE = "https://jobs.scotiabank.com";
const PAGE_1_URL = `${SITE}/search/?q=&locationsearch=Canada&startrow=0`;

const fixture = (name: string) =>
  readFileSync(join(import.meta.dirname, "fixtures", name), "utf8");

// Builds a results page with the same row structure as the live site
// (desktop row plus mobile duplicate link), so paging tests can control counts.
function pageHtml(total: number, startRow: number, count: number): string {
  const rows = Array.from({ length: count }, (_, i) => {
    const id = String(1000 + startRow + i);
    const href = `/job/Toronto-Engineer-${id}-ON/${id}/`;
    return `<tr class="data-row">
      <td class="colTitle"><span class="jobTitle hidden-phone"><a href="${href}" class="jobTitle-link">Engineer ${id}</a></span>
        <div class="visible-phone"><span class="jobTitle visible-phone"><a class="jobTitle-link" href="${href}">Engineer ${id}</a></span></div></td>
      <td class="colDate hidden-phone"><span class="jobDate">Nov 27, 2026</span></td>
      <td class="colLocation hidden-phone"><span class="jobLocation">Toronto, ON, CA</span></td>
    </tr>`;
  }).join("");
  const first = count > 0 ? startRow + 1 : 0;
  return `<html><body><table id="searchresults" aria-label="Search results for Canada. Results ${first} to ${startRow + count} of ${total}"><tbody>${rows}</tbody></table></body></html>`;
}

interface FakeSiteOptions {
  total: number;
  // Serve an empty page from this startrow onward.
  emptyFrom?: number;
  // Serve only this many rows at a given startrow.
  shortPage?: { startRow: number; count: number };
  status?: number;
  body?: string;
}

function fakeSite(options: FakeSiteOptions) {
  const urls: string[] = [];
  const headers: Array<Record<string, string>> = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    urls.push(url);
    headers.push(init?.headers as Record<string, string>);
    if (options.status) {
      return new Response("denied", { status: options.status });
    }
    if (options.body !== undefined) {
      return new Response(options.body, { status: 200 });
    }
    const startRow = Number(new URL(url).searchParams.get("startrow") ?? 0);
    if (options.emptyFrom !== undefined && startRow >= options.emptyFrom) {
      return new Response(pageHtml(options.total, startRow, 0), { status: 200 });
    }
    let count = Math.max(0, Math.min(25, options.total - startRow));
    if (options.shortPage && options.shortPage.startRow === startRow) {
      count = options.shortPage.count;
    }
    return new Response(pageHtml(options.total, startRow, count), {
      status: 200,
    });
  }) as unknown as typeof fetch;
  return { fetchImpl, urls, headers };
}

const noSleep = () => Promise.resolve();

describe("parseSearchPage on the live Scotiabank page 1 fixture", () => {
  const html = fixture("search-canada-page1.html");
  const page = parseSearchPage(html, PAGE_1_URL);

  it("reads only the desktop rows (25 of 50 links)", () => {
    expect(page.rows).toHaveLength(25);
    const ids = new Set(page.rows.map((row) => row.jobId));
    expect(ids.size).toBe(25);
  });

  it("parses the first row fields", () => {
    expect(page.rows[0]).toEqual({
      jobId: "595859317",
      title: "Mortgage Specialist - Edmonton & North Alberta",
      jobUrl: `${SITE}/job/Edmonton-Mortgage-Specialist-Edmonton-&-North-Alberta-AB/595859317/`,
      location: "Edmonton, AB, CA",
      postedDate: "2026-11-27",
    });
  });

  it("keeps every job URL on the Scotiabank host with a job ID", () => {
    // Some postings sit under a brand segment, such as /Tangerine/job/...
    for (const row of page.rows) {
      expect(row.jobUrl).toMatch(
        /^https:\/\/jobs\.scotiabank\.com\/(?:[^/]+\/)?job\/[^/]+\/\d+\/$/,
      );
    }
  });

  it("detects the total from the results text", () => {
    expect(page.total).toBe(912);
  });
});

describe("parseSearchPage on live page 2 (startrow=25)", () => {
  it("returns the next 25 distinct jobs with the same total", () => {
    const page1 = parseSearchPage(fixture("search-canada-page1.html"), PAGE_1_URL);
    const page2 = parseSearchPage(
      fixture("search-canada-page2.html"),
      `${SITE}/search/?q=&locationsearch=Canada&startrow=25`,
    );
    expect(page2.rows).toHaveLength(25);
    expect(page2.total).toBe(912);
    const firstIds = new Set(page1.rows.map((row) => row.jobId));
    expect(page2.rows.some((row) => firstIds.has(row.jobId))).toBe(false);
  });
});

describe("parsing helpers", () => {
  it("reads the total from the 'Results a to b of N' text", () => {
    expect(parseTotal("Results 26 to 50 of 912")).toBe(912);
    expect(parseTotal("Results 1 – 25 of 1,204")).toBe(1204);
    expect(parseTotal("nothing here")).toBeNull();
  });

  it("converts display dates to YYYY-MM-DD", () => {
    expect(parseDisplayDate("Nov 27, 2026")).toBe("2026-11-27");
    expect(parseDisplayDate(" Dec 5, 2026 ")).toBe("2026-12-05");
    expect(parseDisplayDate("yesterday")).toBeUndefined();
    expect(parseDisplayDate(undefined)).toBeUndefined();
  });

  it("takes the job ID from the job link", () => {
    expect(
      extractJobId("/job/Toronto-Principal-Engineer-ON/608463317/"),
    ).toBe("608463317");
    expect(extractJobId("/search/?q=x")).toBeUndefined();
  });

  it("normalizes a row to CreateJobInput", () => {
    const page = parseSearchPage(fixture("search-canada-page1.html"), PAGE_1_URL);
    const job = normalizeSuccessFactorsRow(page.rows[0], "Scotiabank");
    expect(job).toEqual({
      source: "successfactors",
      sourceJobId: "595859317",
      title: "Mortgage Specialist - Edmonton & North Alberta",
      employer: "Scotiabank",
      jobUrl: page.rows[0].jobUrl,
      applicationLink: page.rows[0].jobUrl,
      location: "Edmonton, AB, CA",
      datePosted: "2026-11-27",
    });
    expect(job.jobDescription).toBeUndefined();
  });
});

describe("buildSearchUrl", () => {
  it("filters to Canada and pages with startrow", () => {
    expect(
      buildSearchUrl({ origin: SITE, startRow: 25, locationSearch: "Canada" }),
    ).toBe(`${SITE}/search/?q=&locationsearch=Canada&startrow=25`);
  });

  it("omits the location filter when disabled", () => {
    expect(
      buildSearchUrl({ origin: SITE, startRow: 0, locationSearch: null }),
    ).toBe(`${SITE}/search/?q=&startrow=0`);
  });
});

describe("parseSearchPage errors", () => {
  it("throws an error for HTML that is not a results page", () => {
    expect(() =>
      parseSearchPage("<html><body><p>oops</p></body></html>", PAGE_1_URL),
    ).toThrow(/no results table/);
  });

  it("treats a challenge page as blocked", () => {
    try {
      parseSearchPage("<html><body>Access Denied</body></html>", PAGE_1_URL);
      expect.fail("expected a throw");
    } catch (error) {
      expect((error as { failure?: string }).failure).toBe("blocked");
    }
  });
});

describe("runSuccessFactors paging", () => {
  it("stops once the reported total is reached", async () => {
    const site = fakeSite({ total: 60 });
    const sleep = vi.fn(noSleep);
    const result = await runSuccessFactors({
      careerUrl: SITE,
      companyName: "Scotiabank",
      fetchImpl: site.fetchImpl,
      sleep,
    });
    expect(result.success).toBe(true);
    expect(result.jobs).toHaveLength(60);
    expect(site.urls.map((u) => new URL(u).searchParams.get("startrow"))).toEqual(
      ["0", "25", "50"],
    );
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(1000);
  });

  it("stops on an empty page even if the total says more", async () => {
    const site = fakeSite({ total: 912, emptyFrom: 50 });
    const result = await runSuccessFactors({
      careerUrl: SITE,
      companyName: "Scotiabank",
      fetchImpl: site.fetchImpl,
      sleep: noSleep,
    });
    expect(result.jobs).toHaveLength(50);
    expect(site.urls).toHaveLength(3);
  });

  it("stops on a short page", async () => {
    const site = fakeSite({
      total: 912,
      shortPage: { startRow: 25, count: 10 },
    });
    const result = await runSuccessFactors({
      careerUrl: SITE,
      companyName: "Scotiabank",
      fetchImpl: site.fetchImpl,
      sleep: noSleep,
    });
    expect(result.jobs).toHaveLength(35);
    expect(site.urls).toHaveLength(2);
  });

  it("stops at maxJobs", async () => {
    const site = fakeSite({ total: 912 });
    const result = await runSuccessFactors({
      careerUrl: SITE,
      companyName: "Scotiabank",
      maxJobs: 30,
      fetchImpl: site.fetchImpl,
      sleep: noSleep,
    });
    expect(result.jobs).toHaveLength(30);
    expect(site.urls).toHaveLength(2);
  });

  it("filters every request to Canada", async () => {
    const site = fakeSite({ total: 25 });
    await runSuccessFactors({
      careerUrl: SITE,
      companyName: "Scotiabank",
      fetchImpl: site.fetchImpl,
      sleep: noSleep,
    });
    expect(site.urls.every((u) => u.includes("locationsearch=Canada"))).toBe(
      true,
    );
  });

  it("sends a normal browser User-Agent", async () => {
    const site = fakeSite({ total: 5 });
    await runSuccessFactors({
      careerUrl: SITE,
      companyName: "Scotiabank",
      fetchImpl: site.fetchImpl,
      sleep: noSleep,
    });
    expect(site.headers[0]["user-agent"]).toMatch(/^Mozilla\/5\.0/);
  });
});

describe("runSuccessFactors failures", () => {
  it("reports 403 as blocked and makes no further requests", async () => {
    const site = fakeSite({ total: 912, status: 403 });
    const result = await runSuccessFactors({
      careerUrl: SITE,
      companyName: "Scotiabank",
      fetchImpl: site.fetchImpl,
      sleep: noSleep,
    });
    expect(result).toMatchObject({ success: false, failure: "blocked", jobs: [] });
    expect(site.urls).toHaveLength(1);
  });

  it("reports 429 as blocked", async () => {
    const site = fakeSite({ total: 912, status: 429 });
    const result = await runSuccessFactors({
      careerUrl: SITE,
      companyName: "Scotiabank",
      fetchImpl: site.fetchImpl,
      sleep: noSleep,
    });
    expect(result.failure).toBe("blocked");
  });

  it("reports a challenge page as blocked", async () => {
    const site = fakeSite({
      total: 912,
      body: "<html><body>Please complete the CAPTCHA</body></html>",
    });
    const result = await runSuccessFactors({
      careerUrl: SITE,
      companyName: "Scotiabank",
      fetchImpl: site.fetchImpl,
      sleep: noSleep,
    });
    expect(result).toMatchObject({ success: false, failure: "blocked" });
  });

  it("reports bad HTML as an error", async () => {
    const site = fakeSite({
      total: 912,
      body: "<html><body><p>oops</p></body></html>",
    });
    const result = await runSuccessFactors({
      careerUrl: SITE,
      companyName: "Scotiabank",
      fetchImpl: site.fetchImpl,
      sleep: noSleep,
    });
    expect(result).toMatchObject({ success: false, failure: "error" });
    expect(result.error).toMatch(/no results table/);
  });

  it("rejects a non-http career URL", async () => {
    const result = await runSuccessFactors({
      careerUrl: "ftp://jobs.scotiabank.com",
      companyName: "Scotiabank",
    });
    expect(result).toMatchObject({ success: false, failure: "error" });
  });
});

describe("parseSuccessFactorsEntries", () => {
  it("keeps only valid watchlist rows", () => {
    const raw = JSON.stringify([
      { companyName: "Scotiabank", careerUrl: SITE },
      { companyName: 42, careerUrl: SITE },
      "nope",
    ]);
    expect(parseSuccessFactorsEntries(raw)).toEqual([
      { companyName: "Scotiabank", careerUrl: SITE },
    ]);
  });

  it("returns an empty list for missing or bad JSON", () => {
    expect(parseSuccessFactorsEntries(undefined)).toEqual([]);
    expect(parseSuccessFactorsEntries("{not json")).toEqual([]);
    expect(parseSuccessFactorsEntries('{"a":1}')).toEqual([]);
  });
});
