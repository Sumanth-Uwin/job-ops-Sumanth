import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  avatureSite,
  decodeEntities,
  feedUrl,
  isoDateFromPubDate,
  jobPathFromLink,
  normalizeAvatureItem,
  parseAvatureEntries,
  parseRssItems,
  parseSearchRows,
  runAvature,
  searchListUrl,
} from "../src/run";

const fixtureDir = join(import.meta.dirname, "fixtures");
const fixture = (name: string) => readFileSync(join(fixtureDir, name), "utf8");

const BNC = "https://emplois.bnc.ca/en_CA/careers";
const BASE = "https://emplois.bnc.ca/en_CA/careers";

// Builds one HTML list row shaped like the live search list.
const htmlRow = (id: number, title = `Role ${id}`, location = "Montreal") =>
  `<tr><th scope="row"><a class="link fw--500" data-map="job-detail-link" href="https://emplois.bnc.ca/en_CA/careers/JobDetail/Role-${id}/${id}" title="${title}">${title}</a></th><td>${location}</td></tr>`;

const htmlPage = (from: number, count: number) =>
  `<table><thead><tr><th>Name</th></tr></thead><tbody>${Array.from(
    { length: count },
    (_, i) => htmlRow(from + i),
  ).join("")}</tbody></table>`;

// A fake feed that always returns the same 20 items, like the live feed.
const rssOf = (ids: number[]) =>
  `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>careers</title>${ids
    .map(
      (id) =>
        `<item><title><![CDATA[Job ${id}]]></title><guid isPermaLink="true">https://emplois.bnc.ca/careers/JobDetail/Job-${id}/${id}</guid><link>https://emplois.bnc.ca/careers/JobDetail/Job-${id}/${id}</link><pubDate>Tue, 28 Apr 2026 00:00:00 +0000</pubDate></item>`,
    )
    .join("")}</channel></rss>`;

type Route = (url: string) => Response;

// Records every request and answers with the route for its URL.
function fakeFetch(route: Route) {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    return route(url);
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

const xml = (body: string) =>
  new Response(body, {
    status: 200,
    headers: { "content-type": "text/xml;charset=UTF-8" },
  });

const html = (body: string) =>
  new Response(body, {
    status: 200,
    headers: { "content-type": "text/html" },
  });

const noSleep = async () => {};

describe("parseRssItems (live feed fixture)", () => {
  const items = parseRssItems(fixture("rss-page-0.xml"));

  it("reads all 20 items from the live feed", () => {
    expect(items).toHaveLength(20);
  });

  it("reads the first item's title (CDATA, accents kept) and jobId", () => {
    expect(items[0]).toMatchObject({
      jobId: "19536",
      title: "Programme d'embauches CB dédié aux personnes autochtones",
      jobPath:
        "Quebec-Canada-Programme-d-embauches-CB-d-di-aux-personnes-autochtones/19536",
      pubDate: "Wed, 09 Jul 2025 00:00:00 +0000",
    });
  });

  it("gives every item a numeric, unique jobId", () => {
    const ids = items.map((item) => item.jobId);
    expect(ids.every((id) => /^\d+$/.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(20);
  });

  it("reads the title and pubDate of a feed item", () => {
    expect(items.find((item) => item.jobId === "35889")).toMatchObject({
      title: "P7V38 - Conseiller principal",
      pubDate: "Tue, 28 Apr 2026 00:00:00 +0000",
    });
  });

  it("skips an item without a title or a usable link", () => {
    const xmlBody = `<rss><channel>
      <item><title>No link</title></item>
      <item><title>Bad link</title><link>https://emplois.bnc.ca/careers/Search</link></item>
      <item><title>Good</title><link>https://emplois.bnc.ca/careers/JobDetail/Good/777</link></item>
    </channel></rss>`;
    expect(parseRssItems(xmlBody)).toEqual([
      { jobId: "777", jobPath: "Good/777", title: "Good", pubDate: undefined },
    ]);
  });

  it("falls back to guid when link is missing", () => {
    const xmlBody = `<rss><channel><item><title>T</title><guid>https://x.test/careers/JobDetail/T/12</guid></item></channel></rss>`;
    expect(parseRssItems(xmlBody)[0]?.jobId).toBe("12");
  });
});

describe("jobPathFromLink", () => {
  it("extracts the numeric jobId from detail links", () => {
    expect(
      jobPathFromLink(
        "https://emplois.bnc.ca/careers/JobDetail/P7V38-Conseiller-principal/35889",
      ),
    ).toEqual({ jobId: "35889", jobPath: "P7V38-Conseiller-principal/35889" });
    expect(
      jobPathFromLink(
        "https://emplois.bnc.ca/en_CA/careers/JobDetail/G6S05-DIRECTEUR/37285?x=1",
      ),
    ).toEqual({ jobId: "37285", jobPath: "G6S05-DIRECTEUR/37285" });
  });

  it("returns null when there is no numeric jobId", () => {
    expect(
      jobPathFromLink("https://emplois.bnc.ca/careers/SearchJobs"),
    ).toBeNull();
    expect(
      jobPathFromLink("https://emplois.bnc.ca/careers/JobDetail/Slug/abc"),
    ).toBeNull();
  });
});

describe("isoDateFromPubDate", () => {
  it("converts RFC 822 pubDate to YYYY-MM-DD", () => {
    expect(isoDateFromPubDate("Tue, 28 Apr 2026 00:00:00 +0000")).toBe(
      "2026-04-28",
    );
    expect(isoDateFromPubDate("Wed, 09 Jul 2025 00:00:00 +0000")).toBe(
      "2025-07-09",
    );
  });

  it("returns undefined for missing or invalid dates", () => {
    expect(isoDateFromPubDate(undefined)).toBeUndefined();
    expect(isoDateFromPubDate("not a date")).toBeUndefined();
  });
});

describe("parseSearchRows (live HTML list fixtures)", () => {
  it("reads 20 rows with jobId, title and location from page offset 0", () => {
    const page = parseSearchRows(fixture("html-list-offset-0.html"));
    expect(page.rowCount).toBe(20);
    expect(page.items).toHaveLength(20);
    expect(page.items.find((item) => item.jobId === "37285")).toMatchObject({
      jobPath: "G6S05-DIRECTEUR/37285",
      title: "Senior Manager",
      location: "Montreal, Quebec",
    });
  });

  it("reads a different set of 20 rows from page offset 20", () => {
    const first = parseSearchRows(fixture("html-list-offset-0.html"));
    const second = parseSearchRows(fixture("html-list-offset-20.html"));
    expect(second.rowCount).toBe(20);
    const firstIds = new Set(first.items.map((item) => item.jobId));
    expect(second.items.some((item) => firstIds.has(item.jobId))).toBe(false);
  });

  it("counts rows that have no parseable link without returning them", () => {
    const page = parseSearchRows(
      `<tr><th><a data-map="job-detail-link" href="https://x.test/Search">No id</a></th></tr>`,
    );
    expect(page).toEqual({ items: [], rowCount: 1 });
  });

  it("returns no rows for a page without job links", () => {
    expect(parseSearchRows("<html><body>No results</body></html>")).toEqual({
      items: [],
      rowCount: 0,
    });
  });
});

describe("decodeEntities", () => {
  it("decodes named and numeric entities in one pass", () => {
    expect(decodeEntities("Tom &amp; Jerry &#39;x&#39; &#x41; &amp;lt;")).toBe(
      "Tom & Jerry 'x' A &lt;",
    );
  });
});

describe("avatureSite and URL builders", () => {
  it("reads the locale from the career URL and falls back to en_CA", () => {
    expect(avatureSite("https://emplois.bnc.ca/fr_CA/careers")).toEqual({
      origin: "https://emplois.bnc.ca",
      base: "https://emplois.bnc.ca/fr_CA/careers",
    });
    expect(avatureSite("https://emplois.bnc.ca/careers")?.base).toBe(BASE);
  });

  it("rejects invalid and non-http URLs", () => {
    expect(avatureSite("not a url")).toBeNull();
    expect(avatureSite("ftp://emplois.bnc.ca/en_CA/careers")).toBeNull();
  });

  it("builds the feed and list URLs with the required paging parameters", () => {
    expect(feedUrl(BASE)).toBe(`${BASE}/SearchJobs/feed/?jobRecordsPerPage=20`);
    expect(searchListUrl(BASE, 40)).toBe(
      `${BASE}/SearchJobs/?jobRecordsPerPage=20&jobOffset=40`,
    );
  });
});

describe("normalizeAvatureItem", () => {
  it("maps a list item to CreateJobInput with the detail link and no description", () => {
    const job = normalizeAvatureItem(
      {
        jobId: "37285",
        jobPath: "G6S05-DIRECTEUR/37285",
        title: "Senior Manager",
        location: "Montreal, Quebec",
      },
      "National Bank of Canada",
      BASE,
    );
    expect(job).toEqual({
      source: "avature",
      sourceJobId: "37285",
      title: "Senior Manager",
      employer: "National Bank of Canada",
      jobUrl: `${BASE}/JobDetail/G6S05-DIRECTEUR/37285`,
      applicationLink: `${BASE}/JobDetail/G6S05-DIRECTEUR/37285`,
      location: "Montreal, Quebec",
      datePosted: undefined,
    });
    expect(job.jobDescription).toBeUndefined();
  });

  it("uses the en_CA detail link even when the feed link has no locale", () => {
    const job = normalizeAvatureItem(
      {
        jobId: "35889",
        jobPath: "P7V38-Conseiller-principal/35889",
        title: "P7V38 - Conseiller principal",
        pubDate: "Tue, 28 Apr 2026 00:00:00 +0000",
      },
      "National Bank of Canada",
      BASE,
    );
    expect(job.jobUrl).toBe(
      `${BASE}/JobDetail/P7V38-Conseiller-principal/35889`,
    );
    expect(job.datePosted).toBe("2026-04-28");
    expect(job.location).toBeUndefined();
  });
});

describe("runAvature", () => {
  it("reads the feed once, then pages the HTML list until maxJobs", async () => {
    const sleeps: number[] = [];
    const { fetchImpl, calls } = fakeFetch((url) => {
      if (url.includes("/feed/")) return xml(rssOf(range(1000, 20)));
      const offset = Number(/jobOffset=(\d+)/.exec(url)?.[1]);
      return html(htmlPage(offset * 1 + 1, 20));
    });

    const result = await runAvature({
      careerUrl: BNC,
      companyName: "National Bank of Canada",
      maxJobs: 40,
      fetchImpl,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });

    expect(result.success).toBe(true);
    expect(result.jobs).toHaveLength(40);
    expect(calls).toEqual([
      `${BASE}/SearchJobs/feed/?jobRecordsPerPage=20`,
      `${BASE}/SearchJobs/?jobRecordsPerPage=20&jobOffset=0`,
    ]);
    expect(sleeps).toEqual([1000]);
  });

  it("stops at maxJobs even when the first page is larger", async () => {
    const { fetchImpl, calls } = fakeFetch(() => xml(rssOf(range(1000, 20))));
    const result = await runAvature({
      careerUrl: BNC,
      companyName: "NBC",
      maxJobs: 5,
      fetchImpl,
      sleep: noSleep,
    });
    expect(result.jobs).toHaveLength(5);
    expect(calls).toHaveLength(1);
  });

  it("stops on an empty list page", async () => {
    const { fetchImpl, calls } = fakeFetch((url) => {
      if (url.includes("/feed/")) return xml(rssOf([]));
      return html("<html><body>No results</body></html>");
    });
    const result = await runAvature({
      careerUrl: BNC,
      companyName: "NBC",
      fetchImpl,
      sleep: noSleep,
    });
    expect(result).toEqual({ success: true, jobs: [] });
    expect(calls).toHaveLength(2);
  });

  it("stops on a short list page", async () => {
    const { fetchImpl, calls } = fakeFetch((url) => {
      if (url.includes("/feed/")) return xml(rssOf([]));
      return html(htmlPage(1, 7));
    });
    const result = await runAvature({
      careerUrl: BNC,
      companyName: "NBC",
      fetchImpl,
      sleep: noSleep,
    });
    expect(result.jobs).toHaveLength(7);
    expect(calls).toHaveLength(2);
  });

  it("stops when a full page adds no new jobs", async () => {
    const { fetchImpl, calls } = fakeFetch((url) => {
      if (url.includes("/feed/")) return xml(rssOf([]));
      return html(htmlPage(1, 20));
    });
    const result = await runAvature({
      careerUrl: BNC,
      companyName: "NBC",
      maxJobs: 100,
      fetchImpl,
      sleep: noSleep,
    });
    expect(result.jobs).toHaveLength(20);
    expect(calls).toHaveLength(3);
  });

  it("removes duplicate jobIds between the feed and the list", async () => {
    const { fetchImpl } = fakeFetch((url) => {
      if (url.includes("/feed/")) return xml(rssOf([1, 2]));
      return html(htmlPage(2, 3));
    });
    const result = await runAvature({
      careerUrl: BNC,
      companyName: "NBC",
      maxJobs: 10,
      fetchImpl,
      sleep: noSleep,
    });
    expect(result.jobs.map((job) => job.sourceJobId)).toEqual([
      "1",
      "2",
      "3",
      "4",
    ]);
  });

  it("reports a 403 on the feed as blocked and returns no jobs", async () => {
    const { fetchImpl, calls } = fakeFetch(
      () => new Response("Forbidden", { status: 403 }),
    );
    const result = await runAvature({
      careerUrl: BNC,
      companyName: "NBC",
      fetchImpl,
      sleep: noSleep,
    });
    expect(result).toMatchObject({
      success: false,
      jobs: [],
      failure: "blocked",
    });
    expect(calls).toHaveLength(1);
  });

  it("reports a 403 on a list page as blocked and keeps the jobs already read", async () => {
    const { fetchImpl } = fakeFetch((url) => {
      if (url.includes("/feed/")) return xml(rssOf(range(1, 20)));
      return new Response("Forbidden", { status: 403 });
    });
    const result = await runAvature({
      careerUrl: BNC,
      companyName: "NBC",
      maxJobs: 40,
      fetchImpl,
      sleep: noSleep,
    });
    expect(result).toMatchObject({ success: false, failure: "blocked" });
    expect(result.jobs).toHaveLength(20);
  });

  it("reports a non-XML 200 response from the feed as an error", async () => {
    const { fetchImpl } = fakeFetch(() =>
      html("<!doctype html><html><body>Welcome</body></html>"),
    );
    const result = await runAvature({
      careerUrl: BNC,
      companyName: "NBC",
      fetchImpl,
      sleep: noSleep,
    });
    expect(result).toMatchObject({ success: false, failure: "error" });
    expect(result.error).toContain("did not return XML");
  });

  it("reports a challenge page as blocked, not as an error", async () => {
    const { fetchImpl } = fakeFetch(() =>
      html("<html><body>Please complete the captcha</body></html>"),
    );
    const result = await runAvature({
      careerUrl: BNC,
      companyName: "NBC",
      fetchImpl,
      sleep: noSleep,
    });
    expect(result.failure).toBe("blocked");
  });

  it("reports a network failure as an error", async () => {
    const fetchImpl = (async () => {
      throw new Error("socket hang up");
    }) as unknown as typeof fetch;
    const result = await runAvature({
      careerUrl: BNC,
      companyName: "NBC",
      fetchImpl,
      sleep: noSleep,
    });
    expect(result).toEqual({
      success: false,
      jobs: [],
      error: "socket hang up",
      failure: "error",
    });
  });

  it("rejects an invalid career URL without making a request", async () => {
    const { fetchImpl, calls } = fakeFetch(() => xml(rssOf([])));
    const result = await runAvature({
      careerUrl: "not a url",
      companyName: "NBC",
      fetchImpl,
      sleep: noSleep,
    });
    expect(result.failure).toBe("error");
    expect(calls).toHaveLength(0);
  });

  it("does not start a request after cancellation", async () => {
    const { fetchImpl, calls } = fakeFetch(() => xml(rssOf([])));
    const result = await runAvature({
      careerUrl: BNC,
      companyName: "NBC",
      fetchImpl,
      sleep: noSleep,
      shouldCancel: () => true,
    });
    expect(result).toEqual({ success: true, jobs: [] });
    expect(calls).toHaveLength(0);
  });
});

describe("parseAvatureEntries", () => {
  it("keeps only valid {companyName, careerUrl} rows", () => {
    expect(
      parseAvatureEntries(
        JSON.stringify([
          { companyName: "NBC", careerUrl: BNC },
          { companyName: "bad" },
          null,
        ]),
      ),
    ).toEqual([{ companyName: "NBC", careerUrl: BNC }]);
  });

  it("returns an empty list for missing or malformed input", () => {
    expect(parseAvatureEntries(undefined)).toEqual([]);
    expect(parseAvatureEntries("{not json")).toEqual([]);
    expect(parseAvatureEntries('{"a":1}')).toEqual([]);
  });
});

function range(start: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => start + i);
}
