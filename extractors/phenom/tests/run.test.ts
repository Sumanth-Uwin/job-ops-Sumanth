import { describe, expect, it } from "vitest";
import {
  buildSearchBody,
  normalizePhenomJob,
  parsePhenomEntries,
  phenomSite,
  runPhenom,
} from "../src/run";

const RBC = "https://jobs.rbc.com/ca/en/search-results";

const job = (id: string, overrides: Record<string, unknown> = {}) => ({
  title: `Engineer ${id}`,
  jobId: id,
  location: "Toronto, Ontario, Canada",
  applyUrl: `https://rbc.wd3.myworkdayjobs.com/RBCGLOBAL1/job/x/${id}/apply`,
  postedDate: "2026-09-15T00:00:00.000+0000",
  descriptionTeaser: "Build things.",
  ...overrides,
});

// A fake endpoint that serves `total` jobs, `size` at a time.
function fakeEndpoint(total: number, options: { status?: number } = {}) {
  const bodies: Array<Record<string, unknown>> = [];
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    if (options.status) {
      return new Response("denied", { status: options.status });
    }
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    bodies.push(body);
    const from = body.from as number;
    const size = body.size as number;
    const jobs = Array.from(
      { length: Math.max(0, Math.min(size, total - from)) },
      (_, i) => job(`J${from + i + 1}`),
    );
    return new Response(
      JSON.stringify({ refineSearch: { totalHits: total, data: { jobs } } }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as unknown as typeof fetch;
  return { fetchImpl, bodies };
}

const noSleep = async () => undefined;

describe("phenomSite", () => {
  it("reads the country and language from the career URL", () => {
    expect(phenomSite(RBC)).toEqual({
      origin: "https://jobs.rbc.com",
      country: "ca",
      lang: "en",
    });
  });

  it("falls back to us and en when the URL has no locale", () => {
    expect(phenomSite("https://careers.example.com/search-results")).toEqual({
      origin: "https://careers.example.com",
      country: "us",
      lang: "en",
    });
  });

  it("rejects a value that is not a web URL", () => {
    expect(phenomSite("not a url")).toBeNull();
    expect(phenomSite("ftp://example.com/x")).toBeNull();
  });
});

describe("buildSearchBody", () => {
  it("adds the country filter and keywords when given", () => {
    const body = buildSearchBody({
      country: "ca",
      lang: "en",
      from: 50,
      size: 50,
      keywords: "software engineer",
      countryFilter: "Canada",
    });
    expect(body).toMatchObject({
      lang: "en_ca",
      ddoKey: "refineSearch",
      from: 50,
      size: 50,
      pageNumber: 1,
      keywords: "software engineer",
      selected_fields: { country: ["Canada"] },
    });
  });

  it("leaves out the filter and keywords when not given", () => {
    const body = buildSearchBody({ country: "us", lang: "en", from: 0, size: 50 });
    expect(body).not.toHaveProperty("selected_fields");
    expect(body).not.toHaveProperty("keywords");
  });
});

describe("normalizePhenomJob", () => {
  it("maps a documented job to our format", () => {
    expect(normalizePhenomJob(job("R-1"), "RBC")).toEqual({
      source: "phenom",
      sourceJobId: "R-1",
      title: "Engineer R-1",
      employer: "RBC",
      jobUrl: "https://rbc.wd3.myworkdayjobs.com/RBCGLOBAL1/job/x/R-1/apply",
      applicationLink: "https://rbc.wd3.myworkdayjobs.com/RBCGLOBAL1/job/x/R-1/apply",
      location: "Toronto, Ontario, Canada",
      datePosted: "2026-09-15",
      jobDescription: "Build things.",
    });
  });

  it("builds the location from parts when the location field is missing", () => {
    const mapped = normalizePhenomJob(
      job("R-2", { location: undefined, city: "Kanata", state: "Ontario", country: "Canada" }),
      "Cisco",
    );
    expect(mapped?.location).toBe("Kanata, Ontario, Canada");
  });

  it("skips jobs with no title, ID or apply link", () => {
    expect(normalizePhenomJob({ title: "x", jobId: "1" }, "A")).toBeNull();
    expect(normalizePhenomJob(job("1", { applyUrl: undefined }), "A")).toBeNull();
    expect(normalizePhenomJob(job("1", { title: "" }), "A")).toBeNull();
  });
});

describe("runPhenom", () => {
  it("pages through every result and filters to Canada", async () => {
    const { fetchImpl, bodies } = fakeEndpoint(120);
    const result = await runPhenom({
      careerUrl: RBC,
      companyName: "RBC",
      pageSize: 50,
      delayMs: 0,
      fetchImpl,
      sleep: noSleep,
    });
    expect(result.success).toBe(true);
    expect(result.jobs).toHaveLength(120);
    expect(bodies.map((b) => b.from)).toEqual([0, 50, 100]);
    expect(bodies.every((b) => JSON.stringify(b.selected_fields) === '{"country":["Canada"]}')).toBe(true);
  });

  it("runs one search per term and keeps each job once", async () => {
    const { fetchImpl, bodies } = fakeEndpoint(3);
    const result = await runPhenom({
      careerUrl: RBC,
      companyName: "RBC",
      searchTerms: ["developer", "engineer"],
      pageSize: 50,
      delayMs: 0,
      fetchImpl,
      sleep: noSleep,
    });
    expect(bodies.map((b) => b.keywords)).toEqual(["developer", "engineer"]);
    expect(result.jobs).toHaveLength(3);
  });

  it("stops at the job cap", async () => {
    const { fetchImpl } = fakeEndpoint(500);
    const result = await runPhenom({
      careerUrl: RBC,
      companyName: "RBC",
      maxJobs: 60,
      pageSize: 50,
      delayMs: 0,
      fetchImpl,
      sleep: noSleep,
    });
    expect(result.jobs).toHaveLength(60);
  });

  it("reports 403 and 429 as blocked, without retrying", async () => {
    for (const status of [403, 429]) {
      const { fetchImpl } = fakeEndpoint(10, { status });
      const result = await runPhenom({
        careerUrl: RBC,
        companyName: "RBC",
        delayMs: 0,
        fetchImpl,
        sleep: noSleep,
      });
      expect(result.success).toBe(false);
      expect(result.failure).toBe("blocked");
    }
  });

  it("reports a server error and an unexpected body as error", async () => {
    const serverError = await runPhenom({
      careerUrl: RBC,
      companyName: "RBC",
      delayMs: 0,
      fetchImpl: (async () => new Response("oops", { status: 500 })) as unknown as typeof fetch,
      sleep: noSleep,
    });
    expect(serverError.failure).toBe("error");

    const unexpected = await runPhenom({
      careerUrl: RBC,
      companyName: "RBC",
      delayMs: 0,
      fetchImpl: (async () =>
        new Response("{}", { status: 200 })) as unknown as typeof fetch,
      sleep: noSleep,
    });
    expect(unexpected.success).toBe(false);
    expect(unexpected.failure).toBe("error");
  });

  it("rejects an invalid career URL without calling the site", async () => {
    let called = false;
    const result = await runPhenom({
      careerUrl: "not a url",
      companyName: "X",
      fetchImpl: (async () => {
        called = true;
        return new Response("{}");
      }) as unknown as typeof fetch,
    });
    expect(result.success).toBe(false);
    expect(called).toBe(false);
  });
});

describe("parsePhenomEntries", () => {
  it("keeps valid rows and ignores bad input", () => {
    expect(parsePhenomEntries(undefined)).toEqual([]);
    expect(parsePhenomEntries("not json")).toEqual([]);
    expect(
      parsePhenomEntries(
        JSON.stringify([
          { companyName: "RBC", careerUrl: RBC },
          { companyName: 5 },
        ]),
      ),
    ).toEqual([{ companyName: "RBC", careerUrl: RBC }]);
  });
});
