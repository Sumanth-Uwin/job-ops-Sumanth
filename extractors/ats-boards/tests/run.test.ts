import { describe, expect, it } from "vitest";
import type { BoardRef, TargetRef } from "../src/boards";
import { HttpError } from "../src/http";
import { runAtsBoards, titleMatches } from "../src/run";

const boards: BoardRef[] = [
  { provider: "greenhouse", token: "acme", company: "Acme" },
  { provider: "lever", token: "beta", company: "Beta" },
];

const responses: Record<string, unknown> = {
  "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true": {
    jobs: [
      {
        id: 1,
        title: "Senior Full Stack Developer",
        absolute_url: "https://boards.greenhouse.io/acme/1",
        location: { name: "Toronto, ON" },
      },
      {
        id: 2,
        title: "Sales Director",
        absolute_url: "https://boards.greenhouse.io/acme/2",
        location: { name: "Toronto, ON" },
      },
      {
        id: 3,
        title: "Platform Engineer",
        absolute_url: "https://boards.greenhouse.io/acme/3",
        location: { name: "Berlin" },
      },
    ],
  },
  "https://api.lever.co/v0/postings/beta?mode=json": [
    {
      id: "x",
      text: "DevOps Engineer",
      hostedUrl: "https://jobs.lever.co/beta/x",
      categories: { location: "Remote - Canada", allLocations: [] },
    },
    {
      id: "y",
      text: "DevOps Engineer",
      hostedUrl: "https://jobs.lever.co/beta/x",
      categories: { location: "Remote - Canada", allLocations: [] },
    },
  ],
};

const fakeFetch = async (url: string) => {
  if (url in responses) return responses[url];
  throw new Error(`HTTP 404 for ${url}`);
};

describe("runAtsBoards", () => {
  it("keeps Canadian, title-matching jobs and drops duplicates", async () => {
    const result = await runAtsBoards({
      boards,
      searchTerms: ["full stack developer", "devops engineer"],
      fetchJson: fakeFetch,
    });
    expect(result.success).toBe(true);
    expect(result.jobs.map((job) => job.title)).toEqual([
      "Senior Full Stack Developer",
      "DevOps Engineer",
    ]);
  });

  it("keeps a board's jobs even when another board fails", async () => {
    const result = await runAtsBoards({
      boards: [
        { provider: "ashby", token: "missing", company: "Missing" },
        ...boards,
      ],
      fetchJson: fakeFetch,
    });
    expect(result.success).toBe(true);
    expect(result.jobs.length).toBeGreaterThan(0);
  });

  it("reports failure when every board fails", async () => {
    const result = await runAtsBoards({
      boards: [{ provider: "ashby", token: "missing", company: "Missing" }],
      fetchJson: fakeFetch,
    });
    expect(result.success).toBe(false);
    expect(result.error).toContain("All 1 board requests failed");
  });
});

describe("runAtsBoards target outcomes", () => {
  it("reports ok for a board with matches and empty for one without", async () => {
    const result = await runAtsBoards({
      boards,
      searchTerms: ["devops engineer"],
      fetchJson: fakeFetch,
      targets: [],
    });
    const byCompany = Object.fromEntries(
      result.targetOutcomes.map((o) => [o.company, o]),
    );
    expect(byCompany.Acme?.status).toBe("empty");
    expect(byCompany.Beta?.status).toBe("ok");
    expect(byCompany.Beta?.jobCount).toBe(1);
  });

  it("reports blocked when the site rate-limits or refuses (429 or 403)", async () => {
    const result = await runAtsBoards({
      boards: [{ provider: "lever", token: "blocked", company: "Blocked Co" }],
      fetchJson: async () => {
        throw new HttpError(429, "HTTP 429 for https://api.lever.co/x");
      },
      targets: [],
    });
    expect(result.targetOutcomes).toEqual([
      expect.objectContaining({
        company: "Blocked Co",
        status: "blocked",
        jobCount: 0,
      }),
    ]);
  });

  it("reports error for other failures and keeps the message", async () => {
    const result = await runAtsBoards({
      boards: [{ provider: "ashby", token: "down", company: "Down Co" }],
      fetchJson: async () => {
        throw new HttpError(500, "HTTP 500 for https://api.ashbyhq.com/x");
      },
      targets: [],
    });
    expect(result.targetOutcomes[0]).toMatchObject({
      company: "Down Co",
      status: "error",
      error: "HTTP 500 for https://api.ashbyhq.com/x",
    });
  });

  it("marks targets on platforms without an extractor as not covered", async () => {
    const targets: TargetRef[] = [
      {
        company: "Acme",
        platform: "greenhouse",
        token: "acme",
        careersUrl: null,
      },
      {
        company: "Custom Bank",
        platform: "custom",
        token: null,
        careersUrl: "https://example.com/careers",
      },
      {
        company: "Workday Co",
        platform: "workday",
        token: null,
        careersUrl: null,
      },
    ];
    const result = await runAtsBoards({
      targets,
      searchTerms: [],
      fetchJson: fakeFetch,
    });
    const notCovered = result.targetOutcomes
      .filter((o) => o.status === "not_covered")
      .map((o) => o.company);
    expect(notCovered).toEqual(["Custom Bank", "Workday Co"]);
  });
});

describe("titleMatches", () => {
  it("keeps every title when there are no search terms", () => {
    expect(titleMatches("Anything", [])).toBe(true);
  });

  it("matches on a shared word of three or more letters", () => {
    expect(titleMatches("Cloud Architect", ["cloud engineer"])).toBe(true);
    expect(titleMatches("Sales Director", ["cloud engineer"])).toBe(false);
  });
});
