import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildResultsUrl,
  normalizeTalentBrewRow,
  parseResultsFragment,
  parseTalentBrewDate,
  parseTalentBrewEntries,
  runTalentBrew,
} from "../src/run";

const CITI = "https://jobs.citi.com";
const CAREER_URL = `${CITI}/search-jobs`;

const fixture = (name: string) => {
  const raw = readFileSync(join(__dirname, "fixtures", name), "utf8");
  return JSON.parse(raw) as { results: string };
};

const page1 = fixture("synthetic-results-page1.json");
const page2 = fixture("synthetic-results-page2.json");
const empty = fixture("synthetic-results-empty.json");

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

// Serves fixture pages by CurrentPage. Records every requested URL.
function fakeFetch(pages: Record<number, { results: string }>) {
  const urls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input);
    urls.push(url);
    const current = Number(new URL(url).searchParams.get("CurrentPage"));
    return jsonResponse(pages[current] ?? empty);
  }) as unknown as typeof fetch;
  return { fetchImpl, urls };
}

const noSleep = async () => {};

describe("parseResultsFragment", () => {
  it("reads totals from section#search-results", () => {
    const parsed = parseResultsFragment(page1.results);
    expect(parsed.totalResults).toBe(3);
    expect(parsed.totalPages).toBe(2);
  });

  it("returns zero rows and totals for an empty page", () => {
    const parsed = parseResultsFragment(empty.results);
    expect(parsed.totalResults).toBe(0);
    expect(parsed.totalPages).toBe(0);
    expect(parsed.rows).toEqual([]);
  });

  it("parses each row's id, title, href, location and date", () => {
    const { rows } = parseResultsFragment(page1.results);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({
      jobId: "100001",
      title: "Analyst",
      href: "/job/toronto-analyst/100001",
      location: "Toronto, ON, Canada",
      datePosted: "2026-11-20",
    });
    expect(rows[1].title).toBe("Software Engineer & Data");
    expect(rows[1].datePosted).toBe("Dec 1, 2026");
  });

  it("returns no totals when the section is missing", () => {
    const parsed = parseResultsFragment("<div>no section</div>");
    expect(parsed.totalResults).toBeUndefined();
    expect(parsed.totalPages).toBeUndefined();
    expect(parsed.rows).toEqual([]);
  });
});

describe("parseTalentBrewDate", () => {
  it("handles ISO strings, month-name dates and junk", () => {
    expect(parseTalentBrewDate("2026-11-02T00:00:00Z")).toBe("2026-11-02");
    expect(parseTalentBrewDate("Dec 1, 2026")).toBe("2026-12-01");
    expect(parseTalentBrewDate("Posted recently")).toBeUndefined();
    expect(parseTalentBrewDate(undefined)).toBeUndefined();
  });
});

describe("normalizeTalentBrewRow", () => {
  it("maps a row to CreateJobInput with an absolute job URL", () => {
    const job = normalizeTalentBrewRow(
      {
        jobId: "100002",
        title: "Engineer",
        href: "/job/montreal-engineer-2/100002",
        location: "Montreal, QC, Canada",
        datePosted: "Dec 1, 2026",
      },
      "Citi",
      CITI,
    );
    expect(job).toEqual({
      source: "talentbrew",
      sourceJobId: "100002",
      title: "Engineer",
      employer: "Citi",
      jobUrl: `${CITI}/job/montreal-engineer-2/100002`,
      applicationLink: `${CITI}/job/montreal-engineer-2/100002`,
      location: "Montreal, QC, Canada",
      datePosted: "2026-12-01",
    });
  });

  it("skips rows without a title or link", () => {
    expect(
      normalizeTalentBrewRow({ jobId: "1", href: "/job/x/1" }, "Citi", CITI),
    ).toBeNull();
    expect(
      normalizeTalentBrewRow({ jobId: "1", title: "X" }, "Citi", CITI),
    ).toBeNull();
  });
});

describe("buildResultsUrl", () => {
  it("sends paging, Keywords and Location parameters", () => {
    const url = new URL(
      buildResultsUrl({
        origin: CITI,
        currentPage: 3,
        recordsPerPage: 50,
        keywords: "data analyst",
        location: "Canada",
      }),
    );
    expect(url.pathname).toBe("/search-jobs/results");
    expect(url.searchParams.get("CurrentPage")).toBe("3");
    expect(url.searchParams.get("RecordsPerPage")).toBe("50");
    expect(url.searchParams.get("Keywords")).toBe("data analyst");
    expect(url.searchParams.get("Location")).toBe("Canada");
  });
});

describe("parseTalentBrewEntries", () => {
  it("reads valid entries and drops malformed ones", () => {
    const raw = JSON.stringify([
      { companyName: "Citi", careerUrl: CAREER_URL },
      { companyName: 5 },
    ]);
    expect(parseTalentBrewEntries(raw)).toEqual([
      { companyName: "Citi", careerUrl: CAREER_URL },
    ]);
    expect(parseTalentBrewEntries("not json")).toEqual([]);
    expect(parseTalentBrewEntries(undefined)).toEqual([]);
  });
});

describe("runTalentBrew", () => {
  it("pages until the total pages are reached and stops", async () => {
    const { fetchImpl, urls } = fakeFetch({ 1: page1, 2: page2 });
    const result = await runTalentBrew({
      careerUrl: CAREER_URL,
      companyName: "Citi",
      pageSize: 2,
      delayMs: 0,
      fetchImpl,
      sleep: noSleep,
    });

    expect(result.success).toBe(true);
    expect(result.jobs.map((j) => j.sourceJobId)).toEqual([
      "100001",
      "100002",
      "100003",
    ]);
    expect(urls).toHaveLength(2);
  });

  it("stops at an empty page even when totals say more exist", async () => {
    const { fetchImpl, urls } = fakeFetch({ 1: page1 });
    const result = await runTalentBrew({
      careerUrl: CAREER_URL,
      companyName: "Citi",
      delayMs: 0,
      fetchImpl: fetchImpl as typeof fetch,
      sleep: noSleep,
    });
    expect(result.jobs).toHaveLength(2);
    expect(urls).toHaveLength(2);
  });

  it("stops at the maxJobs cap", async () => {
    const { fetchImpl } = fakeFetch({ 1: page1, 2: page2 });
    const result = await runTalentBrew({
      careerUrl: CAREER_URL,
      companyName: "Citi",
      maxJobs: 1,
      pageSize: 2,
      delayMs: 0,
      fetchImpl,
      sleep: noSleep,
    });
    expect(result.jobs).toHaveLength(1);
  });

  it("sends one request series per search term with Keywords set", async () => {
    const { fetchImpl, urls } = fakeFetch({ 1: page1, 2: page2 });
    await runTalentBrew({
      careerUrl: CAREER_URL,
      companyName: "Citi",
      searchTerms: ["analyst", "risk"],
      pageSize: 2,
      delayMs: 0,
      fetchImpl,
      sleep: noSleep,
    });
    const keywords = urls.map((u) => new URL(u).searchParams.get("Keywords"));
    expect(keywords).toContain("analyst");
    expect(keywords).toContain("risk");
    expect(new URL(urls[0]).searchParams.get("Location")).toBe("Canada");
  });

  it("passes an explicit location through", async () => {
    const { fetchImpl, urls } = fakeFetch({ 1: empty });
    await runTalentBrew({
      careerUrl: CAREER_URL,
      companyName: "Citi",
      location: "Ontario",
      delayMs: 0,
      fetchImpl,
      sleep: noSleep,
    });
    expect(new URL(urls[0]).searchParams.get("Location")).toBe("Ontario");
  });

  it("waits between requests", async () => {
    const { fetchImpl } = fakeFetch({ 1: page1, 2: page2 });
    const waits: number[] = [];
    await runTalentBrew({
      careerUrl: CAREER_URL,
      companyName: "Citi",
      pageSize: 2,
      delayMs: 1000,
      fetchImpl,
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    expect(waits).toEqual([1000]);
  });

  it("reports 403 as blocked and does not retry", async () => {
    const urls: string[] = [];
    const fetchImpl = (async (input: string | URL | Request) => {
      urls.push(String(input));
      return new Response("forbidden", { status: 403 });
    }) as unknown as typeof fetch;
    const result = await runTalentBrew({
      careerUrl: CAREER_URL,
      companyName: "Citi",
      delayMs: 0,
      fetchImpl,
      sleep: noSleep,
    });
    expect(result.success).toBe(false);
    expect(result.failure).toBe("blocked");
    expect(result.error).toContain("403");
    expect(urls).toHaveLength(1);
  });

  it("reports a response without a results fragment as an error", async () => {
    const fetchImpl = (async () =>
      jsonResponse({ hasJobs: true })) as unknown as typeof fetch;
    const result = await runTalentBrew({
      careerUrl: CAREER_URL,
      companyName: "Citi",
      delayMs: 0,
      fetchImpl,
      sleep: noSleep,
    });
    expect(result.success).toBe(false);
    expect(result.failure).toBe("error");
  });

  it("reports a network failure as an error", async () => {
    const fetchImpl = (async () => {
      throw new Error("socket hang up");
    }) as unknown as typeof fetch;
    const result = await runTalentBrew({
      careerUrl: CAREER_URL,
      companyName: "Citi",
      delayMs: 0,
      fetchImpl,
      sleep: noSleep,
    });
    expect(result.success).toBe(false);
    expect(result.failure).toBe("error");
    expect(result.error).toBe("socket hang up");
  });

  it("rejects an invalid career URL", async () => {
    const result = await runTalentBrew({
      careerUrl: "ftp://example.com/search-jobs",
      companyName: "Citi",
    });
    expect(result.success).toBe(false);
    expect(result.failure).toBe("error");
  });
});
