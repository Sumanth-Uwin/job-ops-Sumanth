#!/usr/bin/env node
/**
 * rewrite-resume.mjs
 *
 * Rewrites the "Full_Stack_Developer_Sumanth_Pabba_Resume" LaTeX files
 * using cv.md as the source of truth (career-ops principles), tailored
 * for IBM's Full Stack Software Engineer role (React / TypeScript / dashboards).
 *
 * Then recompiles the PDF using tectonic and updates the DB record.
 *
 * Usage:
 *   node rewrite-resume.mjs
 *   node rewrite-resume.mjs --resume-name "Mern_Stack_Developer_Sumanth_Pabba_Resume"
 */

import Database from "better-sqlite3";
import { existsSync, mkdirSync, copyFileSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  writeFile,
  copyFile,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const __dirname = dirname(fileURLToPath(import.meta.url));

// ── Config ─────────────────────────────────────────────────────────────────
const RESUME_NAME =
  process.argv.includes("--resume-name")
    ? process.argv[process.argv.indexOf("--resume-name") + 1]
    : "Full_Stack_Developer_Sumanth_Pabba_Resume";

const DATA_DIR = process.env.DATA_DIR
  ? resolve(process.env.DATA_DIR)
  : resolve(__dirname, "data");

const DB_PATH = join(DATA_DIR, "jobs.db");
const PDF_DIR = join(DATA_DIR, "pdfs");

if (!existsSync(DB_PATH)) {
  console.error(`ERROR: jobs.db not found at ${DB_PATH}`);
  process.exit(1);
}

// ── Tectonic binary ────────────────────────────────────────────────────────
function resolveTectonic() {
  const fromEnv = process.env.TECTONIC_BIN?.trim();
  if (fromEnv) return fromEnv;
  const candidates = [
    join(__dirname, "tectonic.exe"),
    join(__dirname, "orchestrator", "tectonic.exe"),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return "tectonic";
}

// ── Compile helper ─────────────────────────────────────────────────────────
async function compileLatex(files, entryFile, outputPath, label) {
  const tempDir = await mkdtemp(join(tmpdir(), `rewrite-resume-`));
  const entryPath = join(tempDir, entryFile);
  const pdfBase = entryFile.replace(/\.tex$/i, "");
  const compiledPdf = join(tempDir, `${pdfBase}.pdf`);

  try {
    for (const file of files) {
      const fp = join(tempDir, file.path);
      await mkdir(dirname(fp), { recursive: true });
      await writeFile(fp, file.content, "utf8");
    }

    const binary = resolveTectonic();
    console.log(`  Compiling with: ${binary}`);

    await new Promise((resolve, reject) => {
      const child = spawn(binary, ["--outdir", tempDir, entryPath], {
        cwd: tempDir,
        stdio: ["ignore", "pipe", "pipe"],
      });

      let stderr = "";
      child.stderr.on("data", (c) => (stderr += c.toString()));
      child.on("error", reject);
      child.on("close", (code) => {
        if (code === 0) return resolve();
        reject(new Error(`Tectonic exit ${code}: ${stderr.slice(0, 1000)}`));
      });
    });

    await mkdir(dirname(outputPath), { recursive: true });
    await copyFile(compiledPdf, outputPath);
    console.log(`  PDF written → ${outputPath}`);
    return true;
  } catch (err) {
    console.error(`  Compile failed: ${err.message}`);
    return false;
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

// ══════════════════════════════════════════════════════════════════════════════
// NEW LaTeX CONTENT — IBM Full Stack Software Engineer tailored
// Source of truth: cv.md (career-ops principles)
// ══════════════════════════════════════════════════════════════════════════════

const NEW_HEADER = `% Header section
\\begin{center}
\\textbf{\\LARGE SUMANTH PABBA}  \\\\[0.2cm]
\\textbf{FULL STACK ENGINEER --- React · TypeScript · Node.js · AWS · Component Libraries} \\\\[0.2cm]

\\faEnvelope\\hspace{0.2em} \\underline{pabbasumant@gmail.com} \\hspace{1em}
\\faPhone\\hspace{0.2em} \\underline{+1 (437)-329-9563} \\hspace{1em}
\\faMapMarker\\hspace{0.2em} \\underline{Kanata, Canada} \\hspace{1em}
\\faLinkedin\\hspace{0.2em} \\href{https://www.linkedin.com/in/sumanth-pabba-690778168/}{\\underline{LinkedIn}} \\hspace{1em}
\\faGithub\\hspace{0.2em} \\href{https://github.com/Sumanth-Uwin}{\\underline{GitHub}}
\\end{center}
`;

const NEW_SKILLS = `\\section*{SKILLS}
\\begin{itemize}[noitemsep]
  \\item \\textbf{Frontend}: React, Next.js, Angular, TypeScript, Redux Toolkit, Radix UI, Tailwind CSS, AG Grid, Chart.js, responsive design, component libraries, design systems.

  \\item \\textbf{Backend}: Node.js, Express.js, Spring Boot, Spring MVC, REST APIs, GraphQL, Kafka, JWT, microservices, event-driven architecture.

  \\item \\textbf{Databases}: PostgreSQL, MongoDB, Firebase Firestore, MySQL, SQL Server, Oracle, Redis.

  \\item \\textbf{Cloud \\& DevOps}: AWS EKS, EC2, S3, Lambda, GitHub Actions, Docker, Kubernetes, Jenkins, Azure, GCP, CI/CD pipelines.

  \\item \\textbf{Languages}: JavaScript, TypeScript, Java, Python, SQL.

  \\item \\textbf{Tools}: Jira, ServiceNow, Git, GitLab, Bitbucket.
\\end{itemize}
`;

const NEW_WORK_EXPERIENCE = `\\vspace{-1.4em}
\\section*{WORK EXPERIENCE}

\\noindent
\\begin{minipage}[t]{0.6\\textwidth}
\\textbf{Application Analyst Intern} \\\\
\\textit{Kinaxis}
\\end{minipage}%
\\hfill%
\\begin{minipage}[t]{0.4\\textwidth}
\\raggedleft
\\textbf{September 2025 - Present} \\\\
\\textit{Kanata, Ontario}
\\end{minipage}

\\begin{itemize}[noitemsep]
    \\item Improved API throughput by 42\\% and cut latency by 30\\% by replacing batch processors with event-driven services using Node.js Kafka pipelines, Redis caching, and containerized microservices on AWS EKS.
    \\item Scaled supply chain event ingestion to 1M+ daily transactions with partition-based Kafka streaming, consumer groups, and retry queues.
    \\item Reduced release cycles by 35\\% through CI/CD automation using GitHub Actions, Docker builds, Jest validation, and Kubernetes rollout pipelines.
    \\item Improved deployment consistency across 4+ environments using infrastructure automation and Kubernetes configuration management.
\\end{itemize}

\\noindent
\\begin{minipage}[t]{0.6\\textwidth}
\\textbf{Application Developer} \\\\
\\textit{Sterling Information Technologies}
\\end{minipage}%
\\hfill%
\\begin{minipage}[t]{0.4\\textwidth}
\\raggedleft
\\textbf{April 2025 - August 2025} \\\\
\\textit{Windsor, Ontario}
\\end{minipage}

\\begin{itemize}[noitemsep]
    \\item Improved UI load performance by 30\\% across 20+ production pages using Next.js 15, React 19, lazy loading, code splitting, and Webpack tuning.
    \\item Built reusable React component library with Radix UI and Tailwind CSS, standardizing layouts across 20+ pages and reducing frontend development time.
    \\item Redesigned payment workflows with Node.js Stripe Checkout integration and backend validation, improving enrollment processing reliability by 28\\%.
    \\item Eliminated lead submission failures by adding Zod validation and real-time form verification integrated with MongoDB and Firestore.
\\end{itemize}

\\noindent
\\begin{minipage}[t]{0.6\\textwidth}
\\textbf{Software Engineer} \\\\
\\textit{Freelance}
\\end{minipage}%
\\hfill%
\\begin{minipage}[t]{0.4\\textwidth}
\\raggedleft
\\textbf{September 2024 - March 2025} \\\\
\\textit{Canada}
\\end{minipage}

\\begin{itemize}[noitemsep]
    \\item Architected 12+ microservices using Java, Spring Boot, and Spring Cloud, improving deployment speed by 40\\% and system scalability.
    \\item Implemented Apache Kafka event streams with circuit breakers, reducing inter-service latency by 35\\% and improving uptime to 99.9\\%.
    \\item Developed 25+ secure REST APIs and integrated MS SQL Server, enabling 100\\% data migration accuracy with zero production downtime.
    \\item Monitored cloud-hosted microservices using centralized logging and production performance metrics.
\\end{itemize}

\\noindent
\\begin{minipage}[t]{0.6\\textwidth}
\\textbf{Technology Program Analyst II} \\\\
\\textit{Fiserv}
\\end{minipage}%
\\hfill%
\\begin{minipage}[t]{0.4\\textwidth}
\\raggedleft
\\textbf{August 2022 - August 2024} \\\\
\\textit{India}
\\end{minipage}

\\begin{itemize}[noitemsep]
    \\item Developed mission-critical REST APIs using Java, Spring MVC, JDBC, and Oracle stored procedures, improving data delivery reliability by 40\\%.
    \\item Delivered React and Redux dashboards with AG Grid-compatible APIs and cursor-based PostgreSQL pagination for 100K+ record datasets.
    \\item Built secure full-stack flows with Angular guards, interceptors, and encryption, achieving 98\\% compliance in session validation and audit logging.
    \\item Integrated backend business logic with PL/SQL multi-cursor transformations for 30+ Angular frontend modules.
\\end{itemize}

\\noindent
\\begin{minipage}[t]{0.6\\textwidth}
\\textbf{Technology Program Analyst Intern} \\\\
\\textit{Fiserv}
\\end{minipage}%
\\hfill%
\\begin{minipage}[t]{0.4\\textwidth}
\\raggedleft
\\textbf{June 2021 - September 2021} \\\\
\\textit{India}
\\end{minipage}

\\begin{itemize}[noitemsep]
    \\item Automated 200+ weekly internal queries using Node.js integrated with IBM Watson APIs, increasing workflow efficiency by 37\\%.
    \\item Built secure Express.js REST APIs with JWT-based routing and session management.
    \\item Integrated backend API services with real-time dashboards, reducing response time by 25\\%.
\\end{itemize}
`;

const NEW_PROJECTS = `\\vspace{-1.4em}
\\section*{PROJECT EXPERIENCE}

\\noindent
\\begin{minipage}[t]{0.6\\textwidth}
    \\textbf{MakeYumMeal --- Recipe \\& Grocery Planner} \\\\
    \\textit{Designer/Developer}

\\end{minipage}%
\\hfill%
\\begin{minipage}[t]{0.4\\textwidth}
    \\raggedleft
    \\textit{  \\href{https://github.com/Sumanth-Uwin/MakeYumMeal_FrontEnd}{Frontend GitHub} \\\\
    \\href{https://github.com/Sumanth-Uwin/MakeYumMeal_Backend}{Backend GitHub}} \\\\
\\end{minipage}
\\begin{itemize}[noitemsep]
    \\item Built full-stack recipe and grocery planner with React frontend, REST APIs, and relational schema design.
    \\item Implemented YOLOv8 and SAM2 pipeline for ingredient detection and integrated results into product workflows.
    \\item Improved system reliability by 32\\% through architecture and API design decisions.
    \\item Integrated AI inference with the React UI, improving ingredient visualization and reducing user interaction latency.
\\end{itemize}

\\noindent
\\begin{minipage}[t]{0.6\\textwidth}
    \\textbf{Blockchain-Enabled P2P Secure File Sharing System} \\\\
    \\textit{Designer/Developer}

\\end{minipage}%
\\hfill%
\\begin{minipage}[t]{0.4\\textwidth}
    \\raggedleft
    \\textit{  \\href{https://github.com/Sumant7642/Secure-file-sharingDjango}{GitHub Repository}} \\\\
\\end{minipage}
\\begin{itemize}[noitemsep]
    \\item Deployed microservices on Azure with Docker and blockchain identity validation.
    \\item Built peer-to-peer REST APIs for file transactions, improving throughput efficiency by 29\\% and achieving 99\\% data integrity under concurrent load.
    \\item Executed end-to-end testing across security and performance scenarios.
\\end{itemize}
`;

// education.tex and certificates.tex are accurate — keep them unchanged

// ── Main ───────────────────────────────────────────────────────────────────
const db = new Database(DB_PATH);

const resume = db
  .prepare("SELECT id, name, entry_file, files_json, pdf_filename FROM latex_resumes WHERE name = ?")
  .get(RESUME_NAME);

if (!resume) {
  console.error(`ERROR: Resume "${RESUME_NAME}" not found in DB.`);
  db.close();
  process.exit(1);
}

console.log(`\nRewriting: ${resume.name} (id: ${resume.id})`);

// Merge new content into existing files
const existingFiles = JSON.parse(resume.files_json);
const updates = {
  "header.tex": NEW_HEADER,
  "skills.tex": NEW_SKILLS,
  "work_experience.tex": NEW_WORK_EXPERIENCE,
  "projects.tex": NEW_PROJECTS,
};

const newFiles = existingFiles.map((f) => ({
  path: f.path,
  content: updates[f.path] !== undefined ? updates[f.path] : f.content,
}));

console.log("Updated files:", newFiles.map((f) => f.path).join(", "));

// Compile
const pdfFilename = `${RESUME_NAME.toLowerCase().replace(/_/g, "-")}-${Date.now()}.pdf`;
const outputPath = join(PDF_DIR, pdfFilename);

console.log(`\nCompiling LaTeX → PDF...`);
const success = await compileLatex(newFiles, resume.entry_file, outputPath, RESUME_NAME);

if (!success) {
  // Save updated files to DB even if compile failed (user can fix via UI)
  db.prepare(
    "UPDATE latex_resumes SET files_json = ?, compile_error = ?, updated_at = ? WHERE id = ?"
  ).run(
    JSON.stringify(newFiles),
    "Rewrite script: compile failed — check tectonic binary",
    new Date().toISOString(),
    resume.id
  );
  console.log("Files updated in DB. PDF compilation failed — check tectonic is installed.");
  db.close();
  process.exit(1);
}

// Update DB with new files + new PDF filename
const now = new Date().toISOString();
db.prepare(
  "UPDATE latex_resumes SET files_json = ?, pdf_filename = ?, compile_error = NULL, updated_at = ? WHERE id = ?"
).run(JSON.stringify(newFiles), pdfFilename, now, resume.id);

// Also update any jobs that reference this resume and have no pdf_path
const updatedJobs = db.prepare(`
  UPDATE jobs
  SET pdf_path = ?, updated_at = ?
  WHERE (recommended_resume_id = ? OR selected_resume_id = ?)
    AND (pdf_path IS NULL OR pdf_path = '')
    AND status IN ('ready', 'discovered')
`).run(outputPath, now, resume.id, resume.id);

console.log(`\n✓ Resume rewritten and compiled.`);
console.log(`  PDF: ${outputPath}`);
console.log(`  DB updated: latex_resumes.pdf_filename = ${pdfFilename}`);
console.log(`  Jobs updated with pdf_path: ${updatedJobs.changes}`);

// Show the IBM job specifically
const ibmJob = db.prepare("SELECT id, title, employer, pdf_path FROM jobs WHERE title = 'Full Stack Software Engineer' AND employer = 'IBM'").get();
if (ibmJob) {
  console.log(`\n  IBM job "${ibmJob.title}": pdf_path = ${ibmJob.pdf_path || "(not set — run export-queue.mjs again)"}`);
}

db.close();
console.log("\nDone. Run `node orchestrator/export-queue.mjs --hours 9999` to refresh job-queue.md.");
