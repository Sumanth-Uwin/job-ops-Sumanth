#!/usr/bin/env node
/**
 * export-queue.mjs
 *
 * Queries job-ops SQLite DB for jobs that are ready to apply (score >= threshold,
 * status = 'ready') and writes a job-queue.md file that career-ops can consume.
 *
 * Usage:
 *   node export-queue.mjs --output /path/to/career-ops/data/job-queue.md
 *   node export-queue.mjs --output /path/to/career-ops/data/job-queue.md --threshold 75
 *   node export-queue.mjs --help
 *
 * Defaults:
 *   --output    ../../../careerops/career-ops/data/job-queue.md  (relative to this file)
 *   --threshold 70
 *   --hours     24  (look back N hours)
 */

import Database from "better-sqlite3";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

// ── Parse CLI args ─────────────────────────────────────────────────────────
function parseArgs() {
  const args = process.argv.slice(2);
  const result = {
    output: resolve(
      __dirname,
      "../../../careerops/career-ops/data/job-queue.md"
    ),
    threshold: 70,
    hours: 24,
    help: false,
  };

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--help" || args[i] === "-h") result.help = true;
    if (args[i] === "--output" || args[i] === "-o") result.output = resolve(args[++i]);
    if (args[i] === "--threshold" || args[i] === "-t") result.threshold = Number(args[++i]);
    if (args[i] === "--hours") result.hours = Number(args[++i]);
  }
  return result;
}

const opts = parseArgs();

if (opts.help) {
  console.log(`
export-queue.mjs — Export job-ops ready jobs to career-ops queue

Usage:
  node export-queue.mjs [options]

Options:
  --output, -o   <path>   Output path for job-queue.md
                          Default: ../../../careerops/career-ops/data/job-queue.md
  --threshold,-t <number> Minimum suitability score (0-100). Default: 70
  --hours        <number> Look back N hours. Default: 24
  --help, -h              Show this help

Examples:
  node export-queue.mjs
  node export-queue.mjs --output D:/WorkSpace/careerops/career-ops/data/job-queue.md
  node export-queue.mjs --threshold 75 --hours 48
`);
  process.exit(0);
}

// ── Locate DB ──────────────────────────────────────────────────────────────
const DATA_DIR = process.env.DATA_DIR
  ? resolve(process.env.DATA_DIR)
  : resolve(__dirname, "../data");

const DB_PATH = join(DATA_DIR, "jobs.db");

if (!existsSync(DB_PATH)) {
  console.error(`ERROR: jobs.db not found at ${DB_PATH}`);
  console.error(`Set DATA_DIR env var or run from the orchestrator directory.`);
  process.exit(1);
}

// ── Query DB ───────────────────────────────────────────────────────────────
const db = new Database(DB_PATH, { readonly: true });

const rows = db
  .prepare(
    `
  SELECT
    id,
    title,
    employer,
    job_url        AS jobUrl,
    application_link AS applicationLink,
    suitability_score  AS suitabilityScore,
    suitability_reason AS suitabilityReason,
    pdf_path             AS pdfPath,
    recommended_resume_id   AS recommendedResumeId,
    recommended_resume_name AS recommendedResumeName,
    recommended_resume_score AS recommendedResumeScore,
    selected_resume_id   AS selectedResumeId,
    selected_resume_name AS selectedResumeName,
    tailored_summary  AS tailoredSummary,
    tailored_headline AS tailoredHeadline,
    salary,
    location,
    is_remote    AS isRemote,
    job_description AS jobDescription,
    discovered_at   AS discoveredAt
  FROM jobs
  WHERE status IN ('ready', 'discovered')
    AND suitability_score >= ?
    AND discovered_at >= datetime('now', ? || ' hours')
  ORDER BY suitability_score DESC
`
  )
  .all(opts.threshold, `-${opts.hours}`);

db.close();

if (rows.length === 0) {
  console.log(
    `No jobs found with score >= ${opts.threshold} in the last ${opts.hours} hours.`
  );
  console.log("Queue file not updated.");
  process.exit(0);
}

// ── Helper: derive cover letter path ───────────────────────────────────────
function coverLetterPath(employer) {
  const slug = (employer || "company")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return join(DATA_DIR, "pdfs", `${slug}-CoverLetter.pdf`);
}

function exists(p) {
  return p && existsSync(p) ? "YES" : "NO";
}

function shortPath(p) {
  if (!p) return "-";
  // Return path as-is (absolute) so career-ops can directly reference it
  return p;
}

// ── Build markdown ─────────────────────────────────────────────────────────
const now = new Date().toISOString().replace("T", " ").slice(0, 19);
const lines = [
  `# Job Application Queue`,
  ``,
  `> Generated: ${now}  `,
  `> Score threshold: ${opts.threshold}+/100  `,
  `> Lookback: last ${opts.hours} hours  `,
  `> Total jobs: ${rows.length}`,
  ``,
  `**Status legend:** \`PENDING\` → \`APPLIED\` | \`SKIPPED\` | \`FAILED\``,
  ``,
  `| # | Status | Company | Role | Score | Resume | Apply URL |`,
  `|---|--------|---------|------|-------|--------|-----------|`,
];

rows.forEach((job, i) => {
  const num = String(i + 1).padStart(2, "0");
  const score = job.suitabilityScore != null ? Math.round(job.suitabilityScore) : "?";
  const resume = job.selectedResumeName || job.recommendedResumeName || "Default";
  const applyUrl = job.applicationLink || job.jobUrl || "-";
  lines.push(
    `| ${num} | PENDING | ${job.employer} | ${job.title} | ${score}/100 | ${resume} | ${applyUrl} |`
  );
});

lines.push(``);
lines.push(`---`);
lines.push(``);
lines.push(`## Job Details`);
lines.push(``);

rows.forEach((job, i) => {
  const num = String(i + 1).padStart(2, "0");
  const score = job.suitabilityScore != null ? Math.round(job.suitabilityScore) : "?";
  const resume = job.selectedResumeName || job.recommendedResumeName || "Default";
  const applyUrl = job.applicationLink || job.jobUrl || "-";
  const clPath = coverLetterPath(job.employer);
  const resumePdf = job.pdfPath || "-";

  lines.push(`### Job ${num}: ${job.employer} — ${job.title}`);
  lines.push(``);
  lines.push(`| Field | Value |`);
  lines.push(`|-------|-------|`);
  lines.push(`| **Score** | ${score}/100 |`);
  lines.push(`| **Location** | ${job.location || "Not specified"} |`);
  lines.push(`| **Remote** | ${job.isRemote ? "Yes" : "No"} |`);
  lines.push(`| **Salary** | ${job.salary || "Not specified"} |`);
  lines.push(`| **Apply URL** | ${applyUrl} |`);
  lines.push(`| **Resume** | ${resume} |`);
  lines.push(`| **Resume PDF** | \`${shortPath(resumePdf)}\` (exists: ${exists(resumePdf)}) |`);
  lines.push(`| **Cover Letter** | \`${shortPath(clPath)}\` (exists: ${exists(clPath)}) |`);
  lines.push(`| **Discovered** | ${job.discoveredAt} |`);
  lines.push(``);

  if (job.tailoredHeadline) {
    lines.push(`**Headline:** ${job.tailoredHeadline}`);
    lines.push(``);
  }

  if (job.tailoredSummary) {
    lines.push(`**Why this role matches:**`);
    lines.push(``);
    lines.push(job.tailoredSummary);
    lines.push(``);
  }

  if (job.suitabilityReason) {
    lines.push(`**Scoring notes:** ${job.suitabilityReason}`);
    lines.push(``);
  }

  lines.push(`---`);
  lines.push(``);
});

// ── Write output ───────────────────────────────────────────────────────────
const outDir = dirname(opts.output);
if (!existsSync(outDir)) {
  mkdirSync(outDir, { recursive: true });
}

writeFileSync(opts.output, lines.join("\n"), "utf8");

console.log(`✓ Exported ${rows.length} job(s) → ${opts.output}`);
rows.forEach((job, i) => {
  const score = job.suitabilityScore != null ? Math.round(job.suitabilityScore) : "?";
  console.log(`  ${i + 1}. [${score}/100] ${job.employer} — ${job.title}`);
});
