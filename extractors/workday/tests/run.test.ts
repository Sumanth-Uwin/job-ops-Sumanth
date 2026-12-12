import { describe, expect, it } from "vitest";
import { findCanadaFacet, runWorkday } from "../src/run";

const CAREER_URL =
  "https://salesforce.wd12.myworkdayjobs.com/en-US/External_Career_Site";

// No real pauses or backoff in tests.
const fast = { minIntervalMs: 0, sleep: async () => {} };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function posting(index: number, overrides: Record<string, unknown> = {}) {
  return {
    title: `Software Engineer ${index}`,
    externalPath: `/job/India---Hyderabad/Software-Engineer-${index}_JR${index}`,
    locationsText: "Toronto, Ontario, Canada",
    postedOn: "Posted Today",
    bulletFields: [`JR${index}`],
    ...overrides,
  };
}

describe("runWorkday", () => {
  it("builds the public job URL from the site path, without the tenant segment", async () => {
    const fetchImpl = async () =>
      jsonResponse({ total: 1, jobPostings: [posting(1)] });

    const result = await runWorkday({
      careerUrl: CAREER_URL,
      companyName: "Salesforce",
      fetchImpl: fetchImpl as typeof fetch,
      ...fast,
    });

    expect(result.success).toBe(true);
    expect(result.jobs[0]?.jobUrl).toBe(
      "https://salesforce.wd12.myworkdayjobs.com/External_Career_Site/job/India---Hyderabad/Software-Engineer-1_JR1",
    );
    expect(result.jobs[0]?.applicationLink).toBe(result.jobs[0]?.jobUrl);
  });

  it("keeps only postings located in Canada", async () => {
    const fetchImpl = async () =>
      jsonResponse({
        total: 3,
        jobPostings: [
          posting(1, { locationsText: "Toronto, Ontario, Canada" }),
          posting(2, { locationsText: "Hyderabad, India" }),
          posting(3, { locationsText: "2 Locations" }),
        ],
      });

    const result = await runWorkday({
      careerUrl: CAREER_URL,
      companyName: "Salesforce",
      fetchImpl: fetchImpl as typeof fetch,
      ...fast,
    });

    expect(result.jobs.map((job) => job.location)).toEqual([
      "Toronto, Ontario, Canada",
    ]);
  });

  it("reads location from locationsText", async () => {
    const fetchImpl = async () =>
      jsonResponse({ total: 1, jobPostings: [posting(1)] });

    const result = await runWorkday({
      careerUrl: CAREER_URL,
      companyName: "Salesforce",
      fetchImpl: fetchImpl as typeof fetch,
      ...fast,
    });

    expect(result.jobs[0]?.location).toBe("Toronto, Ontario, Canada");
  });

  it("converts postedOn into a calendar date", async () => {
    const fetchImpl = async () =>
      jsonResponse({
        total: 2,
        jobPostings: [
          posting(1, { postedOn: "Posted Today" }),
          posting(2, { postedOn: "Posted 3 Days Ago" }),
        ],
      });

    const result = await runWorkday({
      careerUrl: CAREER_URL,
      companyName: "Salesforce",
      fetchImpl: fetchImpl as typeof fetch,
      ...fast,
    });

    const today = new Date();
    const threeDaysAgo = new Date(today);
    threeDaysAgo.setDate(today.getDate() - 3);
    const iso = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

    expect(result.jobs[0]?.datePosted).toBe(iso(today));
    expect(result.jobs[1]?.datePosted).toBe(iso(threeDaysAgo));
  });

  it("pages through results until a short page and dedupes repeats", async () => {
    const calls: number[] = [];
    const fetchImpl = async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        offset: number;
        limit: number;
      };
      // The first call is a one-row facet probe; count only result pages.
      if (body.limit !== 1) calls.push(body.offset);
      if (body.offset === 0) {
        const page = Array.from({ length: 20 }, (_, i) => posting(i + 1));
        return jsonResponse({ total: 22, jobPostings: page });
      }
      // Second page repeats job 1 and adds job 21.
      return jsonResponse({
        total: 22,
        jobPostings: [posting(1), posting(21)],
      });
    };

    const result = await runWorkday({
      careerUrl: CAREER_URL,
      companyName: "Salesforce",
      fetchImpl: fetchImpl as typeof fetch,
      ...fast,
    });

    expect(calls).toEqual([0, 20]);
    expect(result.jobs).toHaveLength(21);
  });

  it("marks a 429 response as blocked rather than a generic error", async () => {
    const result = await runWorkday({
      careerUrl: CAREER_URL,
      companyName: "Salesforce",
      fetchImpl: (async () =>
        new Response("challenge", { status: 429 })) as typeof fetch,
      ...fast,
    });

    expect(result.success).toBe(false);
    expect(result.failure).toBe("blocked");
  });

  it("returns a failure for a URL that is not a Workday career site", async () => {
    const result = await runWorkday({
      careerUrl: "https://example.com/careers",
      companyName: "Example",
      fetchImpl: (async () => jsonResponse({})) as typeof fetch,
    });

    expect(result.success).toBe(false);
    expect(result.jobs).toHaveLength(0);
  });
});

const ACME_URL = "https://acme.wd3.myworkdayjobs.com/en-US/External";
const ACME_API =
  "https://acme.wd3.myworkdayjobs.com/wday/cxs/acme/External/jobs";

const facets = [
  {
    facetParameter: "locationMainGroup",
    values: [
      {
        facetParameter: "locationCountry",
        values: [
          { descriptor: "United States of America", id: "us-id", count: 40 },
          { descriptor: "Canada", id: "ca-id", count: 12 },
        ],
      },
    ],
  },
];

describe("findCanadaFacet", () => {
  it("finds Canada inside a nested country facet", () => {
    expect(findCanadaFacet(facets)).toEqual({
      facetParameter: "locationCountry",
      id: "ca-id",
    });
  });

  it("returns null when no Canada value exists", () => {
    expect(
      findCanadaFacet([
        {
          facetParameter: "locations",
          values: [{ descriptor: "Austin", id: "a" }],
        },
      ]),
    ).toBeNull();
  });
});

describe("runWorkday with the Canada facet and retries", () => {
  it("applies the Canada facet and keeps multi-location rows", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      expect(url).toBe(ACME_API);
      const body = JSON.parse(String(init?.body));
      bodies.push(body);
      if (body.limit === 1)
        return jsonResponse({ facets, jobPostings: [], total: 52 });
      return jsonResponse({
        jobPostings: [
          {
            title: "Salesforce Developer",
            externalPath: "/job/1",
            locationsText: "Toronto, ON",
          },
          {
            title: "Business Analyst",
            externalPath: "/job/2",
            locationsText: "3 Locations",
          },
        ],
      });
    }) as typeof fetch;

    const result = await runWorkday({
      careerUrl: ACME_URL,
      companyName: "Acme",
      fetchImpl,
      ...fast,
    });

    expect(result.success).toBe(true);
    expect(result.jobs.map((j) => j.title)).toEqual([
      "Salesforce Developer",
      "Business Analyst",
    ]);
    expect(bodies[1]?.appliedFacets).toEqual({ locationCountry: ["ca-id"] });
  });

  it("retries a 429 and succeeds", async () => {
    let calls = 0;
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      calls += 1;
      if (calls === 1) return jsonResponse({}, 429);
      const body = JSON.parse(String(init?.body));
      if (body.limit === 1) return jsonResponse({ facets });
      return jsonResponse({ jobPostings: [] });
    }) as typeof fetch;

    const result = await runWorkday({
      careerUrl: ACME_URL,
      companyName: "Acme",
      fetchImpl,
      ...fast,
    });

    expect(result.success).toBe(true);
    expect(calls).toBe(3);
  });

  it("reports blocked after retries run out", async () => {
    const fetchImpl = (async () => jsonResponse({}, 429)) as typeof fetch;

    const result = await runWorkday({
      careerUrl: ACME_URL,
      companyName: "Acme",
      fetchImpl,
      ...fast,
      maxRetries: 2,
    });

    expect(result.success).toBe(false);
    expect(result.failure).toBe("blocked");
  });

  it("keeps jobs collected before a 429 mid-run", async () => {
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      if (body.limit === 1) return jsonResponse({ facets });
      if (body.offset === 0) {
        return jsonResponse({
          jobPostings: Array.from({ length: 20 }, (_, i) => ({
            title: `Developer ${i + 1}`,
            externalPath: `/job/${i + 1}`,
            locationsText: "Toronto, ON",
          })),
        });
      }
      return jsonResponse({}, 429);
    }) as typeof fetch;

    const result = await runWorkday({
      careerUrl: ACME_URL,
      companyName: "Acme",
      fetchImpl,
      ...fast,
      maxRetries: 1,
    });

    expect(result.success).toBe(false);
    expect(result.failure).toBe("blocked");
    expect(result.jobs).toHaveLength(20);
  });

  it("filters by location text when Workday has no Canada facet", async () => {
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      if (body.limit === 1) return jsonResponse({ facets: [] });
      return jsonResponse({
        jobPostings: [
          {
            title: "Developer",
            externalPath: "/job/1",
            locationsText: "Ottawa, ON",
          },
          {
            title: "Developer",
            externalPath: "/job/2",
            locationsText: "Austin, TX",
          },
          {
            title: "Developer",
            externalPath: "/job/3",
            locationsText: "2 Locations",
          },
        ],
      });
    }) as typeof fetch;

    const result = await runWorkday({
      careerUrl: ACME_URL,
      companyName: "Acme",
      fetchImpl,
      ...fast,
    });

    expect(result.jobs.map((j) => j.sourceJobId)).toEqual(["job/1"]);
  });
});
