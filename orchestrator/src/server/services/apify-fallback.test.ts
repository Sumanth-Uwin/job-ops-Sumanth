import type { TargetOutcome } from "@shared/types";
import { describe, expect, it, vi } from "vitest";
import {
  buildActorInput,
  detectFallbackSite,
  type FallbackRequest,
  maxItemsForBudget,
  readApifyEnv,
  runApifyFallback,
  selectFallbackRequests,
  toCreateJobInput,
} from "./apify-fallback";

const WORKDAY_URL =
  "https://salesforce.wd12.myworkdayjobs.com/en-US/External_Career_Site";

const outcome = (
  overrides: Partial<TargetOutcome> & Pick<TargetOutcome, "company">,
): TargetOutcome => ({
  platform: "workday",
  status: "not_covered",
  jobCount: 0,
  ...overrides,
});

describe("detectFallbackSite", () => {
  it("finds the Workday site name, without locale or query", () => {
    expect(detectFallbackSite(`${WORKDAY_URL}?foo=1`)).toEqual({
      platform: "workday",
      actorInput:
        "https://salesforce.wd12.myworkdayjobs.com/External_Career_Site",
    });
  });

  it("accepts a Workday URL without a locale segment", () => {
    expect(
      detectFallbackSite("https://td.wd3.myworkdayjobs.com/TD_Bank_Careers"),
    ).toEqual({
      platform: "workday",
      actorInput: "https://td.wd3.myworkdayjobs.com/TD_Bank_Careers",
    });
  });

  it("finds an iCIMS portal host", () => {
    expect(
      detectFallbackSite("https://employees-kinaxis.icims.com/jobs/search"),
    ).toEqual({
      platform: "icims",
      actorInput: "employees-kinaxis.icims.com",
    });
  });

  it("returns null for a company homepage", () => {
    expect(
      detectFallbackSite("https://www.interac.ca/en/about/careers/"),
    ).toBeNull();
  });

  it("returns null for an invalid URL", () => {
    expect(detectFallbackSite("not a url")).toBeNull();
  });
});

describe("selectFallbackRequests", () => {
  it("never selects blocked targets and reports them as skipped", () => {
    const { requests, skipped } = selectFallbackRequests([
      outcome({ company: "TD", status: "blocked", careersUrl: WORKDAY_URL }),
    ]);
    expect(requests).toHaveLength(0);
    expect(skipped[0]?.reason).toContain("not routed through Apify");
  });

  it("selects not-covered and error targets that have a supported job board", () => {
    const { requests } = selectFallbackRequests([
      outcome({ company: "Salesforce", careersUrl: WORKDAY_URL }),
      outcome({
        company: "Bank",
        status: "error",
        careersUrl: "https://bank.icims.com/jobs",
      }),
    ]);
    expect(requests.map((r) => r.company)).toEqual(["Salesforce", "Bank"]);
  });

  it("skips homepages and targets with no URL", () => {
    const { requests, skipped } = selectFallbackRequests([
      outcome({
        company: "Interac",
        careersUrl: "https://www.interac.ca/careers",
      }),
      outcome({ company: "NoUrl" }),
      outcome({ company: "Ok", status: "ok", careersUrl: WORKDAY_URL }),
    ]);
    expect(requests).toHaveLength(0);
    expect(skipped.map((s) => s.reason)).toEqual([
      "careers URL is not a Workday or iCIMS job board (no actor can read it)",
      "no careers URL",
    ]);
  });

  it("requests each job board once", () => {
    const { requests } = selectFallbackRequests([
      outcome({ company: "A", careersUrl: WORKDAY_URL }),
      outcome({ company: "B", careersUrl: WORKDAY_URL }),
    ]);
    expect(requests).toHaveLength(1);
  });
});

describe("maxItemsForBudget", () => {
  it("sizes a call to the budget", () => {
    expect(maxItemsForBudget(5, 0.001)).toBe(500);
    expect(maxItemsForBudget(0.0025, 0.001)).toBe(2);
  });

  it("returns zero when nothing is left", () => {
    expect(maxItemsForBudget(0, 0.001)).toBe(0);
  });
});

describe("buildActorInput", () => {
  const workday: FallbackRequest = {
    company: "Salesforce",
    platform: "workday",
    actorInput:
      "https://salesforce.wd12.myworkdayjobs.com/External_Career_Site",
    careersUrl: WORKDAY_URL,
  };

  it("caps the Workday run and turns proxies off", () => {
    expect(buildActorInput(workday, 40)).toEqual({
      sites: ["https://salesforce.wd12.myworkdayjobs.com/External_Career_Site"],
      maxJobs: 40,
      includeDetails: false,
      proxyConfiguration: { useApifyProxy: false },
    });
  });
});

describe("toCreateJobInput", () => {
  const request: FallbackRequest = {
    company: "Salesforce",
    platform: "workday",
    actorInput: "x",
    careersUrl: WORKDAY_URL,
  };

  it("maps a documented Workday row", () => {
    const job = toCreateJobInput(
      {
        jobId: "JR123",
        title: "Software Engineer",
        company: "Salesforce",
        location: "Toronto, Ontario, Canada",
        url: "https://salesforce.wd12.myworkdayjobs.com/External_Career_Site/job/Toronto/SE_JR123",
        applyUrl: "https://salesforce.wd12.myworkdayjobs.com/apply/JR123",
        datePosted: "2026-12-04T00:00:00Z",
        descriptionText: "Build things.",
      },
      request,
    );
    expect(job).toEqual({
      source: "workday",
      sourceJobId: "JR123",
      title: "Software Engineer",
      employer: "Salesforce",
      jobUrl:
        "https://salesforce.wd12.myworkdayjobs.com/External_Career_Site/job/Toronto/SE_JR123",
      applicationLink: "https://salesforce.wd12.myworkdayjobs.com/apply/JR123",
      location: "Toronto, Ontario, Canada",
      datePosted: "2026-12-04",
      jobDescription: "Build things.",
    });
  });

  it("drops rows with no title or no job URL", () => {
    expect(toCreateJobInput({ title: "x" }, request)).toBeNull();
    expect(toCreateJobInput({ url: "https://x.test/1" }, request)).toBeNull();
  });
});

describe("readApifyEnv", () => {
  it("is off unless explicitly enabled, with a $5 default budget", () => {
    expect(readApifyEnv({})).toEqual({
      enabled: false,
      token: undefined,
      budgetUsd: 5,
    });
  });

  it("reads the flag, token and budget", () => {
    expect(
      readApifyEnv({
        APIFY_FALLBACK_ENABLED: "true",
        APIFY_TOKEN: " abc ",
        APIFY_BUDGET_USD: "2.5",
      }),
    ).toEqual({ enabled: true, token: "abc", budgetUsd: 2.5 });
  });

  it("falls back to the default for a bad budget", () => {
    expect(readApifyEnv({ APIFY_BUDGET_USD: "lots" }).budgetUsd).toBe(5);
  });
});

describe("runApifyFallback", () => {
  const outcomes = [
    outcome({ company: "Salesforce", careersUrl: WORKDAY_URL }),
  ];

  it("does nothing when disabled", async () => {
    const fetchImpl = vi.fn();
    const result = await runApifyFallback({
      outcomes,
      env: { enabled: false, token: "t", budgetUsd: 5 },
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result).toEqual({ jobs: [], outcomes: [], errors: [] });
  });

  it("reports a missing token without calling Apify", async () => {
    const fetchImpl = vi.fn();
    const result = await runApifyFallback({
      outcomes,
      env: { enabled: true, token: undefined, budgetUsd: 5 },
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.errors[0]).toContain("APIFY_TOKEN is not set");
  });

  it("sends the token in a header, caps the charge, and maps the jobs", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify([
            {
              jobId: "1",
              title: "Dev",
              url: "https://salesforce.wd12.myworkdayjobs.com/External_Career_Site/job/x/Dev_1",
            },
          ]),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    );

    const result = await runApifyFallback({
      outcomes,
      env: { enabled: true, token: "secret-token", budgetUsd: 5 },
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toContain("/acts/usefulapi~workday-jobs-scraper/");
    expect(url).toContain("maxTotalChargeUsd=5.00");
    expect(url).not.toContain("secret-token");
    expect((init.headers as Record<string, string>).authorization).toBe(
      "Bearer secret-token",
    );
    expect(result.jobs).toHaveLength(1);
    expect(result.outcomes[0]).toMatchObject({
      company: "Salesforce",
      platform: "apify/workday",
      status: "ok",
      jobCount: 1,
    });
  });

  it("reports a rejected token as an error outcome", async () => {
    const result = await runApifyFallback({
      outcomes,
      env: { enabled: true, token: "bad", budgetUsd: 5 },
      fetchImpl: (async () =>
        new Response("nope", { status: 401 })) as unknown as typeof fetch,
    });
    expect(result.jobs).toHaveLength(0);
    expect(result.outcomes[0]).toMatchObject({
      status: "error",
      error: "Apify rejected the token (HTTP 401)",
    });
  });

  it("does not call Apify when the budget is too small", async () => {
    const fetchImpl = vi.fn();
    const result = await runApifyFallback({
      outcomes,
      env: { enabled: true, token: "t", budgetUsd: 0 },
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.outcomes[0]?.error).toBe("Apify budget reached for this run");
  });
});
