---
id: resumes-and-pdfs
title: Resumes and PDF Generation
description: Upload LaTeX resumes, understand how JobOps picks and tailors one per job, and compile PDFs locally with tectonic.
sidebar_position: 4
---

## What it is

JobOps generates tailored resume PDFs from LaTeX resumes that you upload in **Settings → Resumes**. For each job, JobOps picks the best-matching uploaded resume, injects job-specific tailoring (headline, skills, and work experience bullets), and compiles the result locally with [`tectonic`](https://tectonic-typesetting.github.io/).

:::note
Earlier versions used Reactive Resume (RxResume) as the base resume source and PDF exporter. That integration has been removed. The only PDF path is now LaTeX compiled with `tectonic`.
:::

## Why it exists

Most users need a repeatable resume pipeline:

- one or more canonical resume sources you control
- per-job tailored output without manual copy/paste
- a renderer that runs locally, with no third-party account

LaTeX gives you full control over layout, and `tectonic` compiles it without a full TeX installation.

## Core concepts

### Uploaded LaTeX resumes

A resume is a folder of `.tex` files (for example `main.tex`, `header.tex`, `skills.tex`, `work_experience.tex`). JobOps stores every file in the database and compiles a preview PDF when you upload it.

Upload limits:

- only `.tex` files are accepted
- at most 50 files per resume
- at most 200 KB per file and 1.5 MB in total

You can upload a folder from the Settings UI, or import a `.zip`.

### Resume matching

When a PDF is generated for a job, JobOps scores every uploaded resume against the job description and uses the best match. You can see the scores for a job with `GET /api/jobs/:id/resume-matches`.

If no resume has been uploaded, PDF generation fails with `No LaTeX resumes uploaded. Upload a resume first.`

### What JobOps changes with AI

AI-driven edits are scoped to specific files in the selected resume:

- `header.tex`: the headline line under your name
- `skills.tex`: skill groups and keywords
- `work_experience.tex`: experience bullets

Everything else in the resume is compiled as uploaded. For the injection to work, keep those file names and the existing structure of those sections.

## Setup and configuration

### 1) Upload a resume

1. Open **Settings → Resumes**.
2. Click **Select folder** and pick your resume folder, or import a `.zip`.
3. Check the compiled preview. If compilation fails, the error is shown after upload.

You can upload several resumes (for example one per role family). JobOps picks among them per job.

### 2) Make sure `tectonic` is available

- In Docker deployments, `tectonic` is bundled into the image. No setup is needed.
- In non-Docker local environments, install `tectonic` and either put it on your `PATH` or set `TECTONIC_PATH` to the executable path.

JobOps resolves the binary in this order:

1. `TECTONIC_PATH` (or the legacy `TECTONIC_BIN`, still read when `TECTONIC_PATH` is not set)
2. `tectonic` on `PATH`
3. a repo-local `tectonic.exe`, if present

### 3) Cover letter template (optional)

Cover letters (`POST /api/jobs/:id/generate-cover-letter`) are also compiled with `tectonic`, from a zip that contains `main.tex`. JobOps looks for the template in this order:

1. `COVER_LETTER_TEMPLATE_ZIP` (path to the zip)
2. `cover-letter-template.zip` in the data directory (`data/` in Docker)

If neither exists, cover letter generation fails with `Cover letter template not found`.

## Runtime behavior

### During PDF generation

High-level flow:

1. Load the job and rank uploaded resumes against it.
2. Load the best-matching resume's `.tex` files.
3. Inject the tailored headline, skills, and experience.
4. Compile the entry file with `tectonic` (2-minute timeout).
5. Save the PDF to `data/pdfs/resume_<jobId>.pdf`.

Generated PDFs are served under `/pdfs/`. When Basic Auth is enabled, `/pdfs/` requires the same credentials as the API, because the files contain your personal data.

The PDF path is set by the server only. `PATCH /api/jobs/:id` does not accept `pdfPath` or `coverLetterPath`.

## API reference

```bash
# List uploaded LaTeX resumes
curl "http://localhost:3001/api/settings/latex-resumes"
```

```bash
# Get one resume, including its files
curl "http://localhost:3001/api/settings/latex-resumes/<resumeId>"
```

```bash
# Delete resumes
curl -X DELETE "http://localhost:3001/api/settings/latex-resumes" \
  -H "content-type: application/json" \
  -d '{ "ids": ["<resumeId>"] }'
```

```bash
# See how each uploaded resume scores against a job
curl "http://localhost:3001/api/jobs/<jobId>/resume-matches"
```

```bash
# Regenerate the PDF for a job after changing resumes
curl -X POST "http://localhost:3001/api/jobs/<jobId>/generate-pdf"
```

## Troubleshooting and FAQ

### PDF generation fails with "No LaTeX resumes uploaded"

- Upload at least one resume in **Settings → Resumes**, then regenerate.

### PDF generation fails because the renderer is unavailable

- Ensure `tectonic` is installed on the machine running JobOps.
- If the binary is installed outside your normal shell `PATH`, set `TECTONIC_PATH` to the executable path.
- Re-run PDF generation after fixing the local renderer dependency.

### Tailoring did not change my headline, skills, or experience

- Check that the resume uses `header.tex`, `skills.tex`, and `work_experience.tex` for those sections.
- Compare the structure with a resume that tailors correctly; the injection relies on the existing LaTeX commands in those files.

### Changes did not affect an already generated PDF

- Resume changes apply to new generation runs.
- Regenerate PDFs for already-ready jobs.

## Best practices

- Keep each uploaded resume complete and compiling cleanly before relying on it.
- Upload separate resumes for clearly different role families, so matching has real choices.
- After major resume edits, regenerate PDFs for active high-priority jobs.

## Related pages

- [Settings](./settings)
- [Orchestrator](./orchestrator)
- [Ghostwriter](./ghostwriter)
- [Self-Hosting](../getting-started/self-hosting)
