import { describe, expect, it, vi } from "vitest";
import { createRunBudget, readFirecrawlEnv } from "../src/budget";
import { parseExtraction, parseHttpUrl } from "../src/client";
import {
  FIRECRAWL_USD_PER_CREDIT,
  JSON_EXTRACT_CREDITS,
  MARKDOWN_SCRAPE_CREDITS,
} from "../src/costs";
import { hashMarkdown, runFirecrawlCareers } from "../src/run";

// Test-only placeholder. It is not a real key and is never sent anywhere.
const FAKE_KEY = "fc-test-placeholder";
const CAREERS_URL = "https://careers.example.com/jobs";
const MARKDOWN = "# Open roles\n\n- Backend Engineer, Toronto";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const scrapeOk = (markdown: string) =>
  json({ success: true, data: { markdown } });

const extractOk = (jobs: unknown[]) =>
  json({ success: true, data: { json: { jobs } } });

// Returns the queued responses in order and records each request.
function queueFetch(...responses: Response[]) {
  const queue = [...responses];
  const fetchImpl = vi.fn(async (_url: unknown, _init?: RequestInit) => {
    const next = queue.shift();
    if (!next) throw new Error("unexpected extra fetch call");
    return next;
  });
  return fetchImpl;
}

const bodyOf = (call: unknown[]) =>
  JSON.parse(String((call[1] as RequestInit).body)) as Record<string, unknown>;

const baseInput = {
  careerUrl: CAREERS_URL,
  companyName: "Example Co",
  previousHash: null as string | null,
  apiKey: FAKE_KEY,
};

describe("hashMarkdown", () => {
  it("returns the SHA-256 hex digest of the markdown", () => {
    expect(hashMarkdown("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});

describe("hash gate", () => {
  it("skips JSON extraction when the markdown hash is unchanged", async () => {
    const fetchImpl = queueFetch(scrapeOk(MARKDOWN));
    const result = await runFirecrawlCareers({
      ...baseInput,
      previousHash: hashMarkdown(MARKDOWN),
      budget: createRunBudget(1),
      fetchImpl,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      success: true,
      jobs: [],
      contentHash: hashMarkdown(MARKDOWN),
      extracted: false,
    });
  });

  it("runs extraction when the hash differs and maps the jobs", async () => {
    const fetchImpl = queueFetch(
      scrapeOk(MARKDOWN),
      extractOk([
        {
          title: "Backend Engineer",
          location: "Toronto, ON",
          url: "/jobs/42",
          postedDate: "2026-05-30T10:00:00Z",
        },
      ]),
    );
    const budget = createRunBudget(1);
    const result = await runFirecrawlCareers({
      ...baseInput,
      previousHash: "stale-hash",
      budget,
      fetchImpl,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const extractionBody = bodyOf(fetchImpl.mock.calls[1]);
    expect(extractionBody.formats).toEqual([
      expect.objectContaining({ type: "json" }),
    ]);
    expect(extractionBody.maxAge).toBe(0);
    expect(result).toEqual({
      success: true,
      jobs: [
        {
          source: "firecrawl",
          title: "Backend Engineer",
          employer: "Example Co",
          jobUrl: "https://careers.example.com/jobs/42",
          applicationLink: "https://careers.example.com/jobs/42",
          location: "Toronto, ON",
          datePosted: "2026-05-30",
        },
      ],
      contentHash: hashMarkdown(MARKDOWN),
      extracted: true,
    });
  });

  it("runs extraction on the first read when no hash is stored", async () => {
    const fetchImpl = queueFetch(scrapeOk(MARKDOWN), extractOk([]));
    const result = await runFirecrawlCareers({
      ...baseInput,
      budget: createRunBudget(1),
      fetchImpl,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(result.extracted).toBe(true);
    expect(result.contentHash).toBe(hashMarkdown(MARKDOWN));
  });

  it("leaves the hash unset when extraction fails, so the next run retries", async () => {
    const fetchImpl = queueFetch(scrapeOk(MARKDOWN), json({}, 500));
    const result = await runFirecrawlCareers({
      ...baseInput,
      previousHash: "old",
      budget: createRunBudget(1),
      fetchImpl,
    });
    expect(result.success).toBe(false);
    expect(result.contentHash).toBeUndefined();
  });
});

describe("budget cut-off", () => {
  it("makes no call when even the markdown scrape does not fit", async () => {
    const fetchImpl = queueFetch();
    const result = await runFirecrawlCareers({
      ...baseInput,
      budget: createRunBudget(FIRECRAWL_USD_PER_CREDIT / 2),
      fetchImpl,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/budget reached/);
  });

  it("scrapes but defers extraction when only the markdown fits", async () => {
    const fetchImpl = queueFetch(scrapeOk(MARKDOWN));
    const budget = createRunBudget(
      FIRECRAWL_USD_PER_CREDIT * (MARKDOWN_SCRAPE_CREDITS + 1),
    );
    const result = await runFirecrawlCareers({
      ...baseInput,
      previousHash: null,
      budget,
      fetchImpl,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/extraction deferred/);
    // No hash is stored, so the extraction runs on the next attempt.
    expect(result.contentHash).toBeUndefined();
  });

  it("stops a second page in the same run once the shared budget is spent", async () => {
    const perRun = FIRECRAWL_USD_PER_CREDIT * (1 + JSON_EXTRACT_CREDITS);
    // Enough for one full page, but not for another markdown scrape.
    const budget = createRunBudget(perRun + FIRECRAWL_USD_PER_CREDIT / 2);

    const first = await runFirecrawlCareers({
      ...baseInput,
      budget,
      fetchImpl: queueFetch(scrapeOk(MARKDOWN), extractOk([])),
    });
    expect(first.success).toBe(true);

    const secondFetch = queueFetch();
    const second = await runFirecrawlCareers({
      ...baseInput,
      careerUrl: "https://other.example.com/careers",
      budget,
      fetchImpl: secondFetch,
    });
    expect(secondFetch).not.toHaveBeenCalled();
    expect(second.error).toMatch(/budget reached/);
    expect(budget.spentUsd).toBeCloseTo(perRun, 10);
  });
});

describe("response validation", () => {
  const run = (fetchImpl: typeof fetch, careerUrl = CAREERS_URL) =>
    runFirecrawlCareers({
      ...baseInput,
      careerUrl,
      previousHash: null,
      budget: createRunBudget(1),
      fetchImpl,
    });

  it("rejects a non-JSON response", async () => {
    const result = await run(
      queueFetch(new Response("<html>oops</html>", { status: 200 })),
    );
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/non-JSON/);
  });

  it("rejects a body without the expected envelope", async () => {
    const result = await run(queueFetch(json({ hello: "world" })));
    expect(result.error).toMatch(/unexpected response shape/);
  });

  it("reports Firecrawl's own failure without using the payload", async () => {
    const result = await run(
      queueFetch(json({ success: false, error: "site refused" })),
    );
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/could not scrape the page: site refused/);
  });

  it("rejects an empty markdown body", async () => {
    const result = await run(queueFetch(scrapeOk("   ")));
    expect(result.error).toMatch(/no markdown/);
  });

  it("reports the HTTP status and not the key on a rejected token", async () => {
    const result = await run(queueFetch(json({ error: "bad" }, 401)));
    expect(result.error).toBe("Firecrawl returned HTTP 401");
    expect(result.error).not.toContain(FAKE_KEY);
  });

  it("rejects an invalid careers URL without calling the API", async () => {
    const fetchImpl = queueFetch();
    const result = await run(fetchImpl, "javascript:alert(1)");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.error).toMatch(/not a valid http/);
  });

  it("makes no call when no key is configured", async () => {
    const fetchImpl = queueFetch();
    const result = await runFirecrawlCareers({
      ...baseInput,
      apiKey: undefined,
      budget: createRunBudget(1),
      fetchImpl,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.error).toMatch(/not configured/);
  });
});

describe("parseExtraction", () => {
  it("returns null when jobs is missing or not an array", () => {
    expect(parseExtraction(null, CAREERS_URL)).toBeNull();
    expect(parseExtraction({}, CAREERS_URL)).toBeNull();
    expect(parseExtraction({ jobs: "x" }, CAREERS_URL)).toBeNull();
  });

  it("drops rows with a missing title, a non-http URL, or a bad shape", () => {
    const parsed = parseExtraction(
      {
        jobs: [
          { title: "", url: "/a" },
          { title: "Ok", url: "javascript:alert(1)" },
          { title: "Ok", url: "https://user:pw@evil.example/x" },
          { title: "Good", url: "/jobs/7", postedDate: "not a date" },
          "not an object",
        ],
      },
      CAREERS_URL,
    );
    expect(parsed?.jobs).toEqual([
      {
        title: "Good",
        location: undefined,
        url: "https://careers.example.com/jobs/7",
        postedDate: undefined,
      },
    ]);
    expect(parsed?.dropped).toBe(4);
  });

  it("caps the number of rows kept per page", () => {
    const rows = Array.from({ length: 205 }, (_, i) => ({
      title: `Role ${i}`,
      url: `/jobs/${i}`,
    }));
    const parsed = parseExtraction({ jobs: rows }, CAREERS_URL);
    expect(parsed?.jobs).toHaveLength(200);
    expect(parsed?.dropped).toBe(5);
  });
});

describe("parseHttpUrl", () => {
  it("accepts http and https, rejects other schemes and credentials", () => {
    expect(parseHttpUrl("https://a.example/x")?.hostname).toBe("a.example");
    expect(parseHttpUrl("http://a.example")).not.toBeNull();
    expect(parseHttpUrl("ftp://a.example")).toBeNull();
    expect(parseHttpUrl("https://u:p@a.example")).toBeNull();
    expect(parseHttpUrl("   ")).toBeNull();
  });
});

describe("readFirecrawlEnv", () => {
  it("reads only Firecrawl_API, trimmed", () => {
    expect(readFirecrawlEnv({ Firecrawl_API: `  ${FAKE_KEY} ` }).apiKey).toBe(
      FAKE_KEY,
    );
    expect(
      readFirecrawlEnv({ FIRECRAWL_API: FAKE_KEY }).apiKey,
    ).toBeUndefined();
    expect(readFirecrawlEnv({}).apiKey).toBeUndefined();
  });

  it("defaults the run budget and rejects bad values", () => {
    expect(readFirecrawlEnv({}).runBudgetUsd).toBe(0.5);
    expect(
      readFirecrawlEnv({ FIRECRAWL_RUN_BUDGET_USD: "2.5" }).runBudgetUsd,
    ).toBe(2.5);
    expect(
      readFirecrawlEnv({ FIRECRAWL_RUN_BUDGET_USD: "lots" }).runBudgetUsd,
    ).toBe(0.5);
    expect(
      readFirecrawlEnv({ FIRECRAWL_RUN_BUDGET_USD: "-1" }).runBudgetUsd,
    ).toBe(0.5);
  });
});
