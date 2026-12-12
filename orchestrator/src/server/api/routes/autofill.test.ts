import { mkdir, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startServer, stopServer } from "./test-utils";

const EXTENSION_ORIGIN = `chrome-extension://${"b".repeat(32)}`;

describe.sequential("Autofill API routes", () => {
  let server: Server;
  let baseUrl: string;
  let closeDb: () => void;
  let tempDir: string;

  beforeEach(async () => {
    ({ server, baseUrl, closeDb, tempDir } = await startServer());
    await mkdir(join(tempDir, "pdfs"), { recursive: true });
  });

  afterEach(async () => {
    await stopServer({ server, closeDb, tempDir });
  });

  async function createJobWithPdfPath(pdfPath: string | null, suffix: string) {
    const { createJob, updateJob } = await import("@server/repositories/jobs");
    const job = await createJob({
      source: "manual",
      title: "Role",
      employer: "Acme Corp",
      jobUrl: `https://example.com/job/${suffix}`,
      jobDescription: "Description",
    });
    if (pdfPath !== null) {
      await updateJob(job.id, { pdfPath });
    }
    return job;
  }

  it("serves the job's resume PDF from the pdfs directory", async () => {
    const job = await createJobWithPdfPath(null, "ok");
    await writeFile(
      join(tempDir, "pdfs", `resume_${job.id}.pdf`),
      "%PDF-1.4 test",
    );

    const res = await fetch(`${baseUrl}/api/autofill/resume/${job.id}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/pdf");
    expect(await res.text()).toBe("%PDF-1.4 test");
  });

  it("serves an absolute stored pdfPath inside the pdfs directory", async () => {
    const absolute = join(tempDir, "pdfs", "custom-name.pdf");
    await writeFile(absolute, "%PDF custom");
    const job = await createJobWithPdfPath(absolute, "abs");

    const res = await fetch(`${baseUrl}/api/autofill/resume/${job.id}`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("%PDF custom");
  });

  it.each([
    ["traversal", "../secret.pdf"],
    ["absolute outside data dir", "__OUTSIDE__"],
    ["non-pdf inside pdfs", "/pdfs/notes.txt"],
    ["db file", "jobs.db"],
  ])("refuses to serve files outside pdfs (%s)", async (_label, rawPath) => {
    await writeFile(join(tempDir, "secret.pdf"), "SECRET");
    await writeFile(join(tempDir, "pdfs", "notes.txt"), "NOTES");
    const pdfPath =
      rawPath === "__OUTSIDE__" ? join(tempDir, "secret.pdf") : rawPath;
    const job = await createJobWithPdfPath(pdfPath, `bad-${_label}`);

    const res = await fetch(`${baseUrl}/api/autofill/resume/${job.id}`);
    expect(res.status).toBe(404);
    const text = await res.text();
    expect(text).not.toContain("SECRET");
    expect(text).not.toContain("NOTES");
  });

  it("does not fall back to another resume PDF", async () => {
    await writeFile(join(tempDir, "pdfs", "someone-resume.pdf"), "%PDF other");
    const job = await createJobWithPdfPath(null, "nofallback");

    const res = await fetch(`${baseUrl}/api/autofill/resume/${job.id}`);
    expect(res.status).toBe(404);
  });

  it("does not return absolute paths from /profile", async () => {
    const res = await fetch(`${baseUrl}/api/autofill/profile`);
    const body = await res.json();
    expect(body.ok).toBe(true);
    const source = body.data.source as string | null;
    if (source !== null) {
      expect(source).not.toMatch(/^[a-zA-Z]:[\\/]|^\//);
    }
  });

  it("does not send a wildcard CORS header", async () => {
    const evil = await fetch(`${baseUrl}/api/autofill/jobs`, {
      headers: { origin: "https://evil.example" },
    });
    expect(evil.headers.get("access-control-allow-origin")).toBeNull();

    const ext = await fetch(`${baseUrl}/api/autofill/jobs`, {
      headers: { origin: EXTENSION_ORIGIN },
    });
    expect(ext.status).toBe(200);
    expect(ext.headers.get("access-control-allow-origin")).toBe(
      EXTENSION_ORIGIN,
    );
  });
});
