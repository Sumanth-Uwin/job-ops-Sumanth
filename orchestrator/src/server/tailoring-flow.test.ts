import type { Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startServer, stopServer } from "./api/routes/test-utils";

/**
 * End-to-end tailoring flow through POST /api/jobs/:id/generate-pdf: manual
 * overrides saved via PATCH must be what reaches PDF generation.
 */
describe.sequential("Tailoring Flow (generate-pdf)", () => {
  let server: Server;
  let baseUrl: string;
  let closeDb: () => void;
  let tempDir: string;

  const manualSkills = [
    { name: "Frontend", keywords: ["React", "TypeScript"] },
    { name: "Testing", keywords: ["Vitest"] },
  ];
  const manualExperience = [
    { company: "Acme", position: "Engineer", summary: "Built things" },
  ];

  beforeEach(async () => {
    ({ server, baseUrl, closeDb, tempDir } = await startServer());
  });

  afterEach(async () => {
    await stopServer({ server, closeDb, tempDir });
  });

  async function createJob(suffix: string) {
    const { createJob } = await import("@server/repositories/jobs");
    return createJob({
      source: "manual",
      title: "Senior TypeScript Developer",
      employer: "Example Co",
      jobUrl: `https://example.com/job/tailoring-${suffix}`,
      jobDescription: "Senior TypeScript Developer",
    });
  }

  async function applyManualOverrides(jobId: string) {
    const res = await fetch(`${baseUrl}/api/jobs/${jobId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tailoredSummary: "Manually edited summary for this job.",
        tailoredHeadline: "Manually Edited Headline",
        tailoredSkills: JSON.stringify(manualSkills),
        tailoredExperience: JSON.stringify(manualExperience),
        selectedProjectIds: "project-a,project-c",
      }),
    });
    expect(res.status).toBe(200);
  }

  it("passes manual summary/headline/skills overrides to PDF generation", async () => {
    const { summarizeJob } = await import("@server/pipeline/index");
    const { generatePdf } = await import("@server/services/pdf");
    const job = await createJob("manual");
    await applyManualOverrides(job.id);

    const res = await fetch(`${baseUrl}/api/jobs/${job.id}/generate-pdf`, {
      method: "POST",
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.data.pdfPath).toBe("test.pdf");
    // Existing tailoring must not be overwritten by a fresh LLM run.
    expect(vi.mocked(summarizeJob)).not.toHaveBeenCalled();
    expect(vi.mocked(generatePdf)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(generatePdf)).toHaveBeenCalledWith(
      job.id,
      {
        summary: "Manually edited summary for this job.",
        headline: "Manually Edited Headline",
        skills: manualSkills,
        experience: manualExperience,
      },
      "Senior TypeScript Developer",
      undefined,
      "project-a,project-c",
      expect.objectContaining({ tracerLinksEnabled: false }),
    );
  });

  it("tailors first when the job has no tailored content", async () => {
    const { summarizeJob } = await import("@server/pipeline/index");
    const { generatePdf } = await import("@server/services/pdf");
    const job = await createJob("untailored");

    const res = await fetch(`${baseUrl}/api/jobs/${job.id}/generate-pdf`, {
      method: "POST",
    });

    expect(res.status).toBe(200);
    expect(vi.mocked(summarizeJob)).toHaveBeenCalledWith(job.id, {
      force: true,
    });
    expect(vi.mocked(generatePdf)).toHaveBeenCalledTimes(1);
  });

  it("clears cached tailoring (to null) before a forced re-tailor", async () => {
    const { summarizeJob } = await import("@server/pipeline/index");
    const { getJobById } = await import("@server/repositories/jobs");
    const job = await createJob("force");
    await applyManualOverrides(job.id);

    let stateSeenByTailor: Awaited<ReturnType<typeof getJobById>> = null;
    vi.mocked(summarizeJob).mockImplementationOnce(async (jobId: string) => {
      stateSeenByTailor = await getJobById(jobId);
      return { success: true };
    });

    const res = await fetch(
      `${baseUrl}/api/jobs/${job.id}/generate-pdf?force=true`,
      { method: "POST" },
    );

    expect(res.status).toBe(200);
    expect(vi.mocked(summarizeJob)).toHaveBeenCalledTimes(1);
    expect(stateSeenByTailor).toMatchObject({
      tailoredSummary: null,
      tailoredHeadline: null,
      tailoredSkills: null,
      tailoredExperience: null,
    });
  });

  it("returns a sanitized error when tailoring fails", async () => {
    const { summarizeJob } = await import("@server/pipeline/index");
    const { generatePdf } = await import("@server/services/pdf");
    const job = await createJob("tailor-fails");
    vi.mocked(summarizeJob).mockResolvedValueOnce({
      success: false,
      error: "upstream said: secret-ish provider body",
    });

    const res = await fetch(`${baseUrl}/api/jobs/${job.id}/generate-pdf`, {
      method: "POST",
    });
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("INTERNAL_ERROR");
    expect(body.error.message).not.toContain("secret-ish");
    expect(vi.mocked(generatePdf)).not.toHaveBeenCalled();
  });

  it("returns 404 for an unknown job", async () => {
    const res = await fetch(`${baseUrl}/api/jobs/missing-job/generate-pdf`, {
      method: "POST",
    });
    const body = await res.json();
    expect(res.status).toBe(404);
    expect(body.error.code).toBe("NOT_FOUND");
  });
});
