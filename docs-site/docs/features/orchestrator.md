---
id: orchestrator
title: Orchestrator
description: Job states, ready flow, and PDF generation/regeneration behavior.
sidebar_position: 1
---

## What it is

The Orchestrator is the primary jobs workspace in JobOps.

![Orchestrator jobs workspace](/img/features/orchestrator-jobs.png)

It controls:

- job lifecycle states
- manual and automatic ready flow
- PDF generation and regeneration
- handoff to post-application tracking

Job states:

- `discovered`: found by crawler/import, not tailored yet
- `processing`: tailoring and/or PDF generation in progress
- `ready`: tailored PDF generated and ready to apply
- `applied`: marked as applied
- `skipped`: explicitly excluded from active queue
- `expired`: deadline passed

## Why it exists

Orchestrator centralizes the transition from discovered opportunities to application-ready artifacts.

It exists to ensure:

- a consistent path from discovery to tailored output
- clear status transitions across manual and automated workflows
- predictable regeneration behavior when job data changes
- faster external research from the Ready tab with prebuilt search links for LinkedIn, GitHub, and broader web results

## How to use it

### Intended ready flow

1. Manual flow:
   1. Job starts in `discovered`.
   2. Open the job and choose Tailor.
   3. Edit JD/tailored fields/project picks.
   4. Click **Finalize & Move to Ready**.
2. Auto flow:
   1. Pipeline scores discovered jobs.
   2. Top jobs above threshold are auto-processed.
   3. Jobs move directly to `ready` with generated PDFs.

### Ghostwriter availability

Ghostwriter is available in `discovered` and `ready` job views.

For details, see [Ghostwriter](/docs/next/features/ghostwriter).

### Ready tab search links

In the `ready` view, JobOps can show prebuilt search links based on the current job's employer, title, and skills.

This enables you to:

- quickly open Google searches for likely LinkedIn profiles tied to the company and target skills
- search GitHub for matching public profiles or repositories without rewriting the query yourself
- run a broader web search to gather context before applying

Open the **search links** row in the Ready summary to reveal the generated links.

### Opening documentation from the sidebar

1. Open the sidebar menu.
2. In the footer section under `Version vX.Y.Z`, click **Documentation**, which opens the locally hosted docs in a new tab.

### Generating PDFs

PDF generation uses:

- the best-matching LaTeX resume uploaded in **Settings → Resumes**
- job description
- tailored headline, skills, and experience
- local LaTeX compilation via `tectonic`

See [Resumes and PDF Generation](/docs/next/features/resumes-and-pdfs) for details.

Common paths:

- Discovered to finalization: `POST /api/jobs/actions` with `{ "action": "move_to_ready", "jobIds": ["<jobId>"] }`
- Ready regeneration: `POST /api/jobs/:id/generate-pdf`

### Regenerating PDFs after edits (copy-pasteable examples)

If JD or tailoring changes, regenerate PDF to keep output in sync.

`pdfPath` and `coverLetterPath` are set by the server only. `PATCH /api/jobs/:id` no longer accepts them, and they are ignored if sent. To change a PDF, regenerate it.

```bash
curl -X PATCH "http://localhost:3001/api/jobs/<jobId>" \
  -H "content-type: application/json" \
  -d '{
    "jobDescription": "<new JD>",
    "tailoredSummary": "<optional>",
    "tailoredHeadline": "<optional>",
    "tailoredSkills": [{"name":"Backend","keywords":["TypeScript","Node.js"]}],
    "selectedProjectIds": "p1,p2"
  }'
```

```bash
curl -X POST "http://localhost:3001/api/jobs/<jobId>/summarize?force=true"
curl -X POST "http://localhost:3001/api/jobs/<jobId>/generate-pdf"
```

### Listing jobs (`GET /api/jobs`)

All API responses use the envelope `{ "ok": true, "data": { ... }, "meta": { "requestId": "..." } }`.

Results are only paginated when you pass `page` or `pageSize`. Without either, every matching job is returned in one response (with `page: 1` and `pageSize` equal to the number of rows).

| Query param | Values | Notes |
| --- | --- | --- |
| `status` | comma-separated job states, for example `ready,applied` | Filter by state. |
| `view` | `list` (default) or `full` | `list` returns lighter list items. |
| `page` | integer, 1 or more | Turns on pagination. |
| `pageSize` | integer, 1 to 200 | Turns on pagination. Defaults to 50 when only `page` is given. |
| `open` | `true` or `false` | `true` excludes closed jobs, as the feed tabs do. |
| `sort` | `datePosted`, `discoveredAt`, `score`, `salary`, `title`, `employer` | Sort key. |
| `sortDir` | `asc` or `desc` | Defaults to `asc` for `title` and `employer`, `desc` for the others. |
| `search`, `sources`, `location`, `remoteType`, `salaryMin`, `salaryMax`, `datePosted`, `savedSearchId`, `experiencePriority`, `includeUnknownExperience` | | Feed filters. `sources` and `experiencePriority` are comma-separated. |

The response `data` contains `jobs`, `total`, `filtered`, `page`, `pageSize`, `byStatus` (counts per state), `openByStatus` (counts of jobs that are not closed, per state, honoring the non-status filters), and `revision`.

`openByStatus` is omitted on the plain `view=full` request with no filters, pagination, `open`, or `sort`.

```bash
# First page of open ready jobs, highest score first
curl "http://localhost:3001/api/jobs?status=ready&open=true&sort=score&sortDir=desc&page=1&pageSize=25"
```

### Pipeline runs and Score all are mutually exclusive

A pipeline run and **Score all** both write job scores, so only one can run at a time:

- `POST /api/pipeline/run` returns `409` while Score all is running.
- `POST /api/jobs/score-all` returns `409` while a pipeline run is in progress, or when Score all is already running.

Pipeline runs started another way (for example `POST /api/webhook/trigger`) are refused while Score all is running and are logged as busy.

During a pipeline run, each extractor has a time limit of 20 minutes by default. Set `PIPELINE_EXTRACTOR_TIMEOUT_MINUTES` to change it.

### External payload and sanitization defaults

- LLM prompts send minimized profile/job fields.
- Webhooks are sanitized and whitelisted by default.
- Logs and error details are redacted/truncated by default.
- Correlation fields include `requestId`, and when available `pipelineRunId` and `jobId`.

## Common problems

### Job is stuck in `processing`

- `processing` is transient; failures generally revert the job to `discovered`.
- Check run logs and retry generation.

### PDF does not reflect recent edits

- Run summarize with `force=true` after changing the JD/tailoring.
- Regenerate PDF after summarize completes.

### Reopen skipped/applied jobs

- Patch `status` back to `discovered` to return the job to the active queue.

## Related pages

- [Pipeline Run](/docs/next/features/pipeline-run)
- [Ghostwriter](/docs/next/features/ghostwriter)
- [Resumes and PDF Generation](/docs/next/features/resumes-and-pdfs)
- [Post-Application Tracking](/docs/next/features/post-application-tracking)
