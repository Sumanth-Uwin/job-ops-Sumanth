import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  absoluteBofaJobUrl,
  buildBofaSearchUrl,
  normalizeBofaJob,
  parseBofaDate,
  parseBofaPage,
  runBofa,
} from "../src/run";

const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const readFixture = (name: string) =>
  readFileSync(join(FIXTURE_DIR, name), "utf8");

const LIVE_ROWS10 = readFixture("jobs-by-country-canada-rows10.json");
const LIVE_PAST_END = readFixture("jobs-by-country-canada-past-end.json");

const job = (id: string, overrides: Record<string, unknown> = {}) => ({
  postingTitle: `Analyst ${id}`,
  jobRequisitionId: id,
  jcrURL: `/en-us/job-detail/${id}/analyst-${id}-toronto-canada`,
  postedDate: "11/24/2026",
  city: "Toronto",
  state: "",
  country: "Canada",
  locationString: "CA - Toronto - 181 BAY ST (101803)",
  ...overrides,
});

const pageBody = (jobs: unknown[], totalMatches: number) =>
  JSON.stringify({ jobsList: jobs, totalMatches });

// Fake servlet that serves `total` Canada jobs with start/rows paging.
function fakeServlet(total: number) {
  const urls: URL[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    urls.push(url);
    const start = Number(url.searchParams.get("start"));
    const rows = Number(url.searchParams.get("rows"));
    const jobs = Array.from(
      { length: Math.max(0, Math.min(rows, total - start)) },
      (_, i) => job(`J${start + i + 1}`),
    );
    return new Response(pageBody(jobs, total), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
  return { fetchImpl, urls };
}

const noSleep = async () => undefined;

describe("buildBofaSearchUrl", () => {
  it("sends search, country, start and rows", () => {
    const url = new URL(buildBofaSearchUrl({ start: 20, rows: 50 }));
    expect(url.origin + url.pathname).toBe(
      "https://careers.bankofamerica.com/services/jobssearchservlet",
    );
    expect(url.searchParams.get("search")).toBe("jobsByCountry");
    expect(url.searchParams.get("country")).toBe("Canada");
    expect(url.searchParams.get("start")).toBe("20");
    expect(url.searchParams.get("rows")).toBe("50");
  });
});

describe("parseBofaDate", () => {
  it("converts MM/DD/YYYY to YYYY-MM-DD", () => {
    expect(parseBofaDate("12/02/2026")).toBe("2026-12-02");
  });

  it("returns undefined for other shapes or impossible dates", () => {
    expect(parseBofaDate("2026-12-02")).toBeUndefined();
    expect(parseBofaDate("13/01/2026")).toBeUndefined();
    expect(parseBofaDate("")).toBeUndefined();
    expect(parseBofaDate(undefined)).toBeUndefined();
  });
});

describe("absoluteBofaJobUrl", () => {
  it("joins a relative jcrURL to the careers base", () => {
    expect(
      absoluteBofaJobUrl("/en-us/job-detail/26044486/global-financial-crimes-specialist-toronto-canada"),
    ).toBe(
      "https://careers.bankofamerica.com/en-us/job-detail/26044486/global-financial-crimes-specialist-toronto-canada",
    );
  });

  it("keeps an absolute URL on the careers host", () => {
    expect(
      absoluteBofaJobUrl("https://careers.bankofamerica.com/en-us/job-detail/1/x"),
    ).toBe("https://careers.bankofamerica.com/en-us/job-detail/1/x");
  });

  it("rejects other hosts, other schemes and empty values", () => {
    expect(absoluteBofaJobUrl("https://evil.example.com/x")).toBeUndefined();
    expect(absoluteBofaJobUrl("http://careers.bankofamerica.com/x")).toBeUndefined();
    expect(absoluteBofaJobUrl("javascript:alert(1)")).toBeUndefined();
    expect(absoluteBofaJobUrl("   ")).toBeUndefined();
    expect(absoluteBofaJobUrl(null)).toBeUndefined();
  });
});

describe("normalizeBofaJob", () => {
  it("maps a live row to CreateJobInput", () => {
    const parsed = parseBofaPage(LIVE_ROWS10);
    expect(parsed.totalMatches).toBe(3);
    const result = normalizeBofaJob(parsed.jobsList[0]);
    expect(result).toEqual({
      source: "bofa",
      sourceJobId: "26044486",
      title: "Global Financial Crimes Specialist",
      employer: "Bank of America",
      jobUrl:
        "https://careers.bankofamerica.com/en-us/job-detail/26044486/global-financial-crimes-specialist-toronto-canada",
      applicationLink:
        "https://careers.bankofamerica.com/en-us/job-detail/26044486/global-financial-crimes-specialist-toronto-canada",
      location: "CA - Toronto - 181 BAY ST (101803)",
      datePosted: "2026-12-02",
    });
  });

  it("falls back to city, state and country when locationString is missing", () => {
    const result = normalizeBofaJob(
      job("1", { locationString: undefined, state: "ON" }),
    );
    expect(result?.location).toBe("Toronto, ON, Canada");
  });

  it("skips rows without a title or a usable URL", () => {
    expect(normalizeBofaJob(job("1", { postingTitle: "  " }))).toBeNull();
    expect(normalizeBofaJob(job("1", { jcrURL: "" }))).toBeNull();
    expect(normalizeBofaJob(job("1", { jcrURL: "https://other.example/x" }))).toBeNull();
  });

  it("skips rows outside Canada by default", () => {
    expect(normalizeBofaJob(job("1", { country: "United States" }))).toBeNull();
    expect(normalizeBofaJob(job("1", { country: undefined }))).toBeNull();
  });

  it("keeps all countries when the filter is null", () => {
    expect(
      normalizeBofaJob(job("1", { country: "United States" }), null),
    ).not.toBeNull();
  });
});

describe("parseBofaPage", () => {
  it("reads the past-end response, where jobsList is null, as no jobs", () => {
    expect(parseBofaPage(LIVE_PAST_END)).toEqual({
      totalMatches: 3,
      jobsList: [],
    });
  });

  it("throws on a non-JSON body", () => {
    expect(() => parseBofaPage("<html>Access denied</html>")).toThrow(
      /non-JSON/,
    );
  });

  it("throws when totalMatches is missing", () => {
    expect(() => parseBofaPage(JSON.stringify({ jobsList: [] }))).toThrow(
      /shape/,
    );
  });
});

describe("runBofa", () => {
  it("parses the live fixture in one request when rows covers the total", async () => {
    const urls: string[] = [];
    const fetchImpl = (async (input: string | URL | Request) => {
      urls.push(String(input));
      return new Response(LIVE_ROWS10, { status: 200 });
    }) as unknown as typeof fetch;

    const result = await runBofa({ fetchImpl, sleep: noSleep, maxJobs: 50 });

    expect(result.success).toBe(true);
    expect(result.jobs.map((j) => j.sourceJobId)).toEqual([
      "26044486",
      "26042339",
      "26042738",
    ]);
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain("start=0");
    expect(urls[0]).toContain("rows=50");
  });

  it("pages with start += rows until start reaches totalMatches", async () => {
    const { fetchImpl, urls } = fakeServlet(5);
    const sleeps: number[] = [];

    const result = await runBofa({
      fetchImpl,
      rows: 2,
      maxJobs: 100,
      delayMs: 1000,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });

    expect(result.jobs).toHaveLength(5);
    expect(urls.map((u) => u.searchParams.get("start"))).toEqual(["0", "2", "4"]);
    // One second between requests, none before the first.
    expect(sleeps).toEqual([1000, 1000]);
  });

  it("stops at the maxJobs cap", async () => {
    const { fetchImpl, urls } = fakeServlet(5);
    const result = await runBofa({ fetchImpl, rows: 2, maxJobs: 2, sleep: noSleep });
    expect(result.jobs).toHaveLength(2);
    expect(urls).toHaveLength(1);
  });

  it("stops on an empty page even when totalMatches says more remain", async () => {
    const urls: string[] = [];
    const fetchImpl = (async (input: string | URL | Request) => {
      urls.push(String(input));
      return new Response(
        urls.length === 1 ? pageBody([job("A")], 10) : pageBody([], 10),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const result = await runBofa({ fetchImpl, rows: 1, maxJobs: 100, sleep: noSleep });
    expect(result.jobs).toHaveLength(1);
    expect(urls).toHaveLength(2);
  });

  it("stops when the server ignores start and repeats the same rows", async () => {
    const urls: string[] = [];
    const fetchImpl = (async (input: string | URL | Request) => {
      urls.push(String(input));
      return new Response(pageBody([job("A"), job("B")], 100), { status: 200 });
    }) as unknown as typeof fetch;

    const result = await runBofa({ fetchImpl, rows: 2, maxJobs: 100, sleep: noSleep });
    expect(result.jobs).toHaveLength(2);
    expect(urls).toHaveLength(2);
  });

  it("keeps only Canada rows when the server ignores the country filter", async () => {
    const fetchImpl = (async () =>
      new Response(
        pageBody(
          [
            job("CA1"),
            job("US1", { country: "United States", jcrURL: "/en-us/job-detail/US1/x" }),
            job("CA2"),
          ],
          3,
        ),
        { status: 200 },
      )) as unknown as typeof fetch;

    const result = await runBofa({ fetchImpl, sleep: noSleep });
    expect(result.jobs.map((j) => j.sourceJobId)).toEqual(["CA1", "CA2"]);
  });

  it("reports blocked on 403 and never retries", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response("denied", { status: 403 });
    }) as unknown as typeof fetch;

    const result = await runBofa({ fetchImpl, sleep: noSleep });
    expect(result).toMatchObject({ success: false, failure: "blocked" });
    expect(calls).toBe(1);
  });

  it("reports blocked on 429", async () => {
    const fetchImpl = (async () =>
      new Response("slow down", { status: 429 })) as unknown as typeof fetch;
    const result = await runBofa({ fetchImpl, sleep: noSleep });
    expect(result).toMatchObject({ success: false, failure: "blocked" });
  });

  it("reports error on a 500", async () => {
    const fetchImpl = (async () =>
      new Response("oops", { status: 500 })) as unknown as typeof fetch;
    const result = await runBofa({ fetchImpl, sleep: noSleep });
    expect(result).toMatchObject({ success: false, failure: "error" });
  });

  it("reports error on a non-JSON 200 response", async () => {
    const fetchImpl = (async () =>
      new Response("<html>Please verify you are human</html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      })) as unknown as typeof fetch;
    const result = await runBofa({ fetchImpl, sleep: noSleep });
    expect(result.success).toBe(false);
    expect(result.failure).toBe("error");
    expect(result.error).toMatch(/non-JSON/);
  });

  it("returns jobs gathered so far when cancelled", async () => {
    const { fetchImpl, urls } = fakeServlet(10);
    let checks = 0;
    const result = await runBofa({
      fetchImpl,
      rows: 2,
      maxJobs: 100,
      sleep: noSleep,
      // Allow the first page, then cancel before the second request.
      shouldCancel: () => {
        checks += 1;
        return checks > 1;
      },
    });
    expect(result.success).toBe(true);
    expect(urls).toHaveLength(1);
    expect(result.jobs).toHaveLength(2);
  });
});
