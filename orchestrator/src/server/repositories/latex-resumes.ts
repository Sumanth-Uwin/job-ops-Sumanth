import { randomUUID } from "node:crypto";
import { desc, eq, inArray } from "drizzle-orm";
import type { LatexResumeFile, LatexResumeRecord, LatexResumeSummary } from "@shared/types";
import { db, schema } from "../db";

const { latexResumes } = schema;

function mapPdfUrl(pdfFilename: string | null): string | null {
  return pdfFilename ? `/pdfs/${encodeURIComponent(pdfFilename)}` : null;
}

function parseFiles(filesJson: string): LatexResumeFile[] {
  const parsed = JSON.parse(filesJson) as LatexResumeFile[];
  return Array.isArray(parsed) ? parsed : [];
}

function mapSummary(row: typeof latexResumes.$inferSelect): LatexResumeSummary {
  const files = parseFiles(row.filesJson);
  return {
    id: row.id,
    name: row.name,
    entryFile: row.entryFile,
    fileCount: files.length,
    pdfUrl: mapPdfUrl(row.pdfFilename ?? null),
    compileError: row.compileError ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapRecord(row: typeof latexResumes.$inferSelect): LatexResumeRecord {
  const files = parseFiles(row.filesJson);
  return {
    ...mapSummary(row),
    files,
  };
}

export async function listLatexResumeRecords(): Promise<LatexResumeSummary[]> {
  const rows = await db.select().from(latexResumes).orderBy(desc(latexResumes.updatedAt));
  return rows.map(mapSummary);
}

export async function getLatexResumeRecord(
  id: string,
): Promise<LatexResumeRecord | null> {
  const [row] = await db.select().from(latexResumes).where(eq(latexResumes.id, id));
  return row ? mapRecord(row) : null;
}

export async function createLatexResumeRecord(input: {
  name: string;
  entryFile: string;
  files: LatexResumeFile[];
  pdfFilename?: string | null;
  compileError?: string | null;
}): Promise<LatexResumeRecord> {
  const now = new Date().toISOString();
  const id = randomUUID();

  await db.insert(latexResumes).values({
    id,
    name: input.name,
    entryFile: input.entryFile,
    filesJson: JSON.stringify(input.files),
    pdfFilename: input.pdfFilename ?? null,
    compileError: input.compileError ?? null,
    createdAt: now,
    updatedAt: now,
  });

  const created = await getLatexResumeRecord(id);
  if (!created) {
    throw new Error("Failed to load created LaTeX resume");
  }
  return created;
}

export async function deleteLatexResumeRecords(ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select({ id: latexResumes.id })
    .from(latexResumes)
    .where(inArray(latexResumes.id, ids));

  if (rows.length === 0) return [];

  await db.delete(latexResumes).where(inArray(latexResumes.id, rows.map((row) => row.id)));
  return rows.map((row) => row.id);
}
