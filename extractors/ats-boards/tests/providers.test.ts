import { describe, expect, it } from "vitest";
import { isCanadianLocation } from "../src/canada";
import {
  parseAshby,
  parseGreenhouse,
  parseLever,
  stripHtml,
  toCreateJobInput,
} from "../src/providers";

describe("parseGreenhouse", () => {
  it("maps title, location, url and plain-text content", () => {
    const body = {
      jobs: [
        {
          id: 101,
          title: "Full Stack Developer",
          absolute_url: "https://boards.greenhouse.io/acme/jobs/101",
          location: { name: "Toronto, ON" },
          first_published: "2026-12-01T10:00:00Z",
          content: "&lt;p&gt;Build &amp;amp; ship&lt;/p&gt;",
        },
      ],
    };
    const [job] = parseGreenhouse(body);
    expect(job.title).toBe("Full Stack Developer");
    expect(job.location).toBe("Toronto, ON");
    expect(job.jobUrl).toBe("https://boards.greenhouse.io/acme/jobs/101");
    expect(job.id).toBe("101");
    expect(job.description).toBe("Build & ship");
  });

  it("returns an empty list for an unexpected payload", () => {
    expect(parseGreenhouse({})).toEqual([]);
    expect(parseGreenhouse(null)).toEqual([]);
  });
});

describe("parseLever", () => {
  it("combines the primary and all locations and converts createdAt", () => {
    const body = [
      {
        id: "abc",
        text: "DevOps Engineer",
        hostedUrl: "https://jobs.lever.co/acme/abc",
        applyUrl: "https://jobs.lever.co/acme/abc/apply",
        createdAt: Date.UTC(2026, 11, 2),
        categories: {
          location: "Vancouver, BC",
          allLocations: ["Vancouver, BC", "Remote - Canada"],
        },
        descriptionPlain: "Run the platform.",
        workplaceType: "remote",
      },
    ];
    const [job] = parseLever(body);
    expect(job.location).toContain("Vancouver, BC");
    expect(job.location).toContain("Remote - Canada");
    expect(job.datePosted).toBe("2026-12-02T00:00:00.000Z");
    expect(job.applyUrl).toBe("https://jobs.lever.co/acme/abc/apply");
    expect(job.isRemote).toBe(true);
  });
});

describe("parseAshby", () => {
  it("includes address parts so a Canadian address is recognised", () => {
    const body = {
      jobs: [
        {
          id: "xyz",
          title: "SRE",
          location: "Remote",
          secondaryLocations: [{ location: "Calgary" }],
          address: {
            postalAddress: {
              addressLocality: "",
              addressRegion: "AB",
              addressCountry: "Canada",
            },
          },
          isRemote: true,
          jobUrl: "https://jobs.ashbyhq.com/acme/xyz",
          applyUrl: "https://jobs.ashbyhq.com/acme/xyz/application",
          publishedAt: "2026-12-03T08:00:00.000+00:00",
          descriptionPlain: "Keep services up.",
        },
      ],
    };
    const [job] = parseAshby(body);
    expect(job.location).toContain("Canada");
    expect(job.location).toContain("Calgary");
    expect(job.isRemote).toBe(true);
    expect(isCanadianLocation(job.location)).toBe(true);
  });
});

describe("toCreateJobInput", () => {
  it("tags the source with the provider and the employer with the company", () => {
    const input = toCreateJobInput(
      { provider: "lever", token: "acme", company: "Acme" },
      {
        id: "1",
        title: "Cloud Engineer",
        location: "Toronto, ON",
        jobUrl: "https://jobs.lever.co/acme/1",
      },
    );
    expect(input.source).toBe("lever");
    expect(input.employer).toBe("Acme");
    expect(input.applicationLink).toBe("https://jobs.lever.co/acme/1");
  });
});

describe("stripHtml", () => {
  it("removes tags and decodes common entities", () => {
    expect(stripHtml("<p>A &amp; B&nbsp;C</p>")).toBe("A & B C");
  });
});
