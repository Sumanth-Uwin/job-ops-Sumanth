import type { Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startServer, stopServer } from "./test-utils";

describe("Tailoring Routes", () => {
  let server: Server;
  let baseUrl: string;
  let closeDb: () => void;
  let tempDir: string;

  beforeEach(async () => {
    ({ server, baseUrl, closeDb, tempDir } = await startServer());
  });

  afterEach(async () => {
    await stopServer({ server, closeDb, tempDir });
  });

  describe("POST /api/tailoring/analyze-job", () => {
    it("should accept jobDescription and return structured response", async () => {
      const res = await fetch(`${baseUrl}/api/tailoring/analyze-job`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jobDescription:
            "Seeking senior engineer with Python and TypeScript experience",
        }),
      });

      expect(res.status).toBeGreaterThanOrEqual(200);
      expect(res.status).toBeLessThan(500);
      const body = await res.json();
      expect(body).toHaveProperty("ok");
    });

    it("should reject missing jobDescription with 400", async () => {
      const res = await fetch(`${baseUrl}/api/tailoring/analyze-job`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.ok).toBe(false);
      expect(body).toHaveProperty("error");
    });

    it("should reject non-string jobDescription", async () => {
      const res = await fetch(`${baseUrl}/api/tailoring/analyze-job`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jobDescription: 123,
        }),
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.ok).toBe(false);
    });
  });

  describe("POST /api/tailoring/discover-experiences", () => {
    it("should accept profile, successProfile, gaps", async () => {
      const res = await fetch(`${baseUrl}/api/tailoring/discover-experiences`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          profile: { basics: { name: "John Doe" } },
          successProfile: {
            coreRequirements: [],
            culturalFitSignals: [],
            keyTerminology: [],
            roleArchetype: "Senior Engineer",
            overallFitVerdict: "reasonable_fit",
          },
          gaps: [],
        }),
      });

      expect(res.status).toBeGreaterThanOrEqual(200);
      expect(res.status).toBeLessThan(500);
      const body = await res.json();
      expect(body).toHaveProperty("ok");
    });

    it("should reject missing profile", async () => {
      const res = await fetch(`${baseUrl}/api/tailoring/discover-experiences`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          successProfile: {
            coreRequirements: [],
            culturalFitSignals: [],
            keyTerminology: [],
            roleArchetype: "Engineer",
            overallFitVerdict: "reasonable_fit",
          },
          gaps: [],
        }),
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.ok).toBe(false);
    });

    it("should reject missing successProfile", async () => {
      const res = await fetch(`${baseUrl}/api/tailoring/discover-experiences`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          profile: { basics: { name: "John" } },
          gaps: [],
        }),
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.ok).toBe(false);
    });

    it("should reject missing gaps", async () => {
      const res = await fetch(`${baseUrl}/api/tailoring/discover-experiences`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          profile: { basics: { name: "John" } },
          successProfile: {
            coreRequirements: [],
            culturalFitSignals: [],
            keyTerminology: [],
            roleArchetype: "Engineer",
            overallFitVerdict: "reasonable_fit",
          },
        }),
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.ok).toBe(false);
    });
  });

  describe("POST /api/tailoring/tailor-resume", () => {
    it("should accept profile, jobDescription, successProfile", async () => {
      const res = await fetch(`${baseUrl}/api/tailoring/tailor-resume`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          profile: { basics: { name: "John Doe" } },
          jobDescription: "Seeking Python engineer with 5+ years experience",
          successProfile: {
            coreRequirements: [],
            culturalFitSignals: [],
            keyTerminology: [],
            roleArchetype: "Senior Engineer",
            overallFitVerdict: "reasonable_fit",
          },
        }),
      });

      expect(res.status).toBeGreaterThanOrEqual(200);
      expect(res.status).toBeLessThan(500);
      const body = await res.json();
      expect(body).toHaveProperty("ok");
    });

    it("should reject missing profile", async () => {
      const res = await fetch(`${baseUrl}/api/tailoring/tailor-resume`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jobDescription: "Seeking Python engineer",
          successProfile: {
            coreRequirements: [],
            culturalFitSignals: [],
            keyTerminology: [],
            roleArchetype: "Engineer",
            overallFitVerdict: "reasonable_fit",
          },
        }),
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.ok).toBe(false);
    });

    it("should reject missing jobDescription", async () => {
      const res = await fetch(`${baseUrl}/api/tailoring/tailor-resume`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          profile: { basics: { name: "John" } },
          successProfile: {
            coreRequirements: [],
            culturalFitSignals: [],
            keyTerminology: [],
            roleArchetype: "Engineer",
            overallFitVerdict: "reasonable_fit",
          },
        }),
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.ok).toBe(false);
    });

    it("should reject missing successProfile", async () => {
      const res = await fetch(`${baseUrl}/api/tailoring/tailor-resume`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          profile: { basics: { name: "John" } },
          jobDescription: "Seeking Python engineer",
        }),
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.ok).toBe(false);
    });
  });
});
