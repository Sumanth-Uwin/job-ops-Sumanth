import { spawn } from "node:child_process";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { logger } from "@infra/logger";
import { sanitizeUnknown } from "@infra/sanitize";
import type { LatexResumeFile, LatexResumeRecord, LatexResumeSummary } from "@shared/types";
import { getDataDir } from "@server/config/dataDir";
import {
  createLatexResumeRecord,
  deleteLatexResumeRecords,
  getLatexResumeRecord,
  listLatexResumeRecords,
} from "@server/repositories/latex-resumes";
import { compileLatexProjectToPdf } from "./resume-renderer/latex";

const PDF_DIR = join(getDataDir(), "pdfs");
const MAX_FILES = 50;
const MAX_FILE_BYTES = 200_000;
const MAX_TOTAL_BYTES = 1_500_000;

function normalizePath(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\/+/, "").trim();
}

function sanitizeResumeName(name: string): string {
  const trimmed = name.trim();
  return trimmed || "Latex Resume";
}

function slugify(value: string): string {
  const normalized = value
    .normalize("NFKD")
    .replace(/[^\x00-\x7F]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return normalized || "latex-resume";
}

function validateFiles(files: LatexResumeFile[]): LatexResumeFile[] {
  if (files.length === 0) {
    throw new Error("Add at least one LaTeX file.");
  }
  if (files.length > MAX_FILES) {
    throw new Error(`Too many files. Limit is ${MAX_FILES}.`);
  }

  let totalBytes = 0;
  const normalized = files.map((file) => {
    const path = normalizePath(file.path);
    if (!path || path.includes("..")) {
      throw new Error(`Invalid LaTeX file path: ${file.path}`);
    }
    if (!path.toLowerCase().endsWith(".tex")) {
      throw new Error(`Only .tex files are supported right now: ${path}`);
    }
    const size = Buffer.byteLength(file.content ?? "", "utf8");
    if (size > MAX_FILE_BYTES) {
      throw new Error(`File is too large: ${path}`);
    }
    totalBytes += size;
    return { path, content: normalizeLatexSource(file.content ?? "") };
  });

  if (totalBytes > MAX_TOTAL_BYTES) {
    throw new Error("LaTeX upload is too large.");
  }

  return normalized;
}

function normalizeLatexSource(source: string): string {
  return source
    .replace(/^\uFEFF/, "")
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")
    .replace(/[\u2028\u2029]/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/â€™/g, "'")
    .replace(/â€œ|â€/g, '"')
    .replace(/â€|â€/g, '"')
    .replace(/â€“/g, "---")
    .replace(/â€”/g, "---")
    .replace(/â€¦/g, "...")
    .replace(/Â /g, " ")
    .replace(/Â/g, "")
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201C|\u201D/g, '"')
    .replace(/\u2013|\u2014/g, "---")
    .replace(/\u2026/g, "...")
    .replace(/\u00A0/g, " ");
}

function resolveEntryFile(files: LatexResumeFile[], requested?: string): string {
  const normalizedRequested = requested ? normalizePath(requested) : null;
  const fileSet = new Set(files.map((file) => file.path));

  if (normalizedRequested) {
    if (!fileSet.has(normalizedRequested)) {
      throw new Error(`Entry file not found: ${normalizedRequested}`);
    }
    return normalizedRequested;
  }

  const preferred = files.find((file) => normalizePath(file.path).toLowerCase() === "main.tex");
  if (preferred) return preferred.path;

  const firstRootTex = files.find((file) => !file.path.includes("/"));
  if (firstRootTex) return firstRootTex.path;

  return files[0].path;
}

async function ensurePdfDir(): Promise<void> {
  await mkdir(PDF_DIR, { recursive: true });
}

async function removePdfForRecord(record: LatexResumeRecord | null): Promise<void> {
  if (!record?.pdfUrl) return;
  const filename = basename(record.pdfUrl);
  await rm(join(PDF_DIR, filename), { force: true }).catch(() => undefined);
}

export async function listStoredLatexResumes(): Promise<LatexResumeSummary[]> {
  return await listLatexResumeRecords();
}

export async function getStoredLatexResume(
  id: string,
): Promise<LatexResumeRecord | null> {
  return await getLatexResumeRecord(id);
}

export async function saveLatexResumeFolder(input: {
  name: string;
  files: LatexResumeFile[];
  entryFile?: string;
}): Promise<LatexResumeRecord> {
  const files = validateFiles(input.files);
  const entryFile = resolveEntryFile(files, input.entryFile);
  const name = sanitizeResumeName(input.name);
  const pdfFilename = `${slugify(name)}-${Date.now()}.pdf`;
  const outputPath = join(PDF_DIR, pdfFilename);
  let storedPdfFilename: string | null = pdfFilename;
  let compileError: string | null = null;

  await ensurePdfDir();
  try {
    await compileLatexProjectToPdf({
      files,
      entryFile,
      outputPath,
      jobId: slugify(name),
    });
  } catch (error) {
    compileError =
      error instanceof Error ? error.message : "Failed to compile LaTeX PDF preview.";
    storedPdfFilename = null;
    await rm(outputPath, { force: true }).catch(() => undefined);

    logger.warn("Saved LaTeX resume without PDF preview", {
      name,
      entryFile,
      fileCount: files.length,
      compileError,
    });
  }

  const record = await createLatexResumeRecord({
    name,
    entryFile,
    files,
    pdfFilename: storedPdfFilename,
    compileError,
  });

  logger.info("Saved LaTeX resume folder", {
    resumeId: record.id,
    name: record.name,
    entryFile: record.entryFile,
    fileCount: record.fileCount,
  });

  return record;
}

async function expandZipArchive(args: {
  zipPath: string;
  destinationDir: string;
}): Promise<void> {
  const escapedZipPath = args.zipPath.replace(/'/g, "''");
  const escapedDestinationDir = args.destinationDir.replace(/'/g, "''");

  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Expand-Archive -LiteralPath '${escapedZipPath}' -DestinationPath '${escapedDestinationDir}' -Force`,
      ],
      {
        stdio: ["ignore", "pipe", "pipe"],
      },
    );

    let stderr = "";
    child.stderr.on("data", (chunk: Buffer | string) => {
      stderr += chunk.toString();
    });

    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(
        new Error(
          `Failed to extract zip archive.${stderr.trim() ? ` ${stderr.trim()}` : ""}`,
        ),
      );
    });
  });
}

async function collectTexFiles(rootDir: string, currentDir = rootDir): Promise<LatexResumeFile[]> {
  const entries = await readdir(currentDir, { withFileTypes: true });
  const files: LatexResumeFile[] = [];

  for (const entry of entries) {
    const fullPath = join(currentDir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectTexFiles(rootDir, fullPath)));
      continue;
    }
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".tex")) continue;
    const relativePath = normalizePath(fullPath.slice(rootDir.length + 1));
    files.push({
      path: relativePath,
      content: await readFile(fullPath, "utf8"),
    });
  }

  return files;
}

export async function saveLatexResumeZip(input: {
  zipBase64: string;
  filename: string;
  name?: string;
}): Promise<LatexResumeRecord> {
  const tempRoot = join(getDataDir(), "tmp");
  const tempId = `${Date.now()}-${slugify(input.filename)}`;
  const workDir = join(tempRoot, tempId);
  const zipPath = join(workDir, input.filename);
  const extractDir = join(workDir, "unzipped");

  await mkdir(extractDir, { recursive: true });

  try {
    const zipBuffer = Buffer.from(input.zipBase64, "base64");
    await writeFile(zipPath, zipBuffer);
    await expandZipArchive({
      zipPath,
      destinationDir: extractDir,
    });

    const files = await collectTexFiles(extractDir);
    if (files.length === 0) {
      throw new Error("Zip file did not contain any .tex files.");
    }

    return await saveLatexResumeFolder({
      name: input.name?.trim() || basename(input.filename, ".zip"),
      files,
    });
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function deleteStoredLatexResumes(ids: string[]): Promise<{
  deletedIds: string[];
}> {
  const uniqueIds = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
  const records = await Promise.all(uniqueIds.map((id) => getLatexResumeRecord(id)));
  const deletedIds = await deleteLatexResumeRecords(uniqueIds);

  await Promise.all(
    records
      .filter((record): record is LatexResumeRecord => Boolean(record))
      .map((record) => removePdfForRecord(record)),
  );

  logger.info("Deleted stored LaTeX resumes", {
    deletedIds,
    count: deletedIds.length,
  });

  return { deletedIds };
}

export function summarizeLatexResumeUpload(input: {
  name: string;
  entryFile?: string;
  fileCount: number;
}): Record<string, unknown> {
  return sanitizeUnknown(input) as Record<string, unknown>;
}
