---
id: self-hosting
title: Self-Hosting (Docker Compose)
description: Deploy JobOps with Docker Compose and configure onboarding integrations.
sidebar_position: 1
---

The easiest way to run JobOps is via Docker Compose. The app is self-configuring and guides you through setup on first launch.

## Prerequisites

- Docker Desktop or Docker Engine + Compose v2

## 1) Start the stack

No environment variables are required to boot:

```bash
docker compose up -d
```

This pulls the pre-built image from GHCR and starts the API, UI, and scrapers in one container.

The container runs as the non-root `node` user (UID 1000), and Compose publishes the app on `127.0.0.1:3005` only, so it is reachable from the host machine but not from the rest of your network. See [Network exposure and security](#network-exposure-and-security) to expose it safely.

To build locally instead:

```bash
docker compose up -d --build
```

## 2) Access the app and onboard

Open:

- **Dashboard**: `http://localhost:3005`

The onboarding wizard helps you validate and save:

1. **LLM Provider**: OpenRouter by default (or OpenAI/Gemini/local URL).
2. **LaTeX Profile**: Parse your LaTeX resume and review the extracted sections.

Then upload the LaTeX resumes used for PDF generation in **Settings → Resumes**. See [Resumes and PDF Generation](/docs/next/features/resumes-and-pdfs).

Settings are saved to the local database.

## Gmail OAuth (Tracking Inbox)

If you want Gmail integration, configure OAuth credentials.

### 1) Create Google OAuth credentials

In Google Cloud:

1. Configure OAuth consent screen.
2. Enable Gmail API.
3. Create OAuth client ID (`Web application`).
4. Add redirect URI:
  - `http://localhost:3005/oauth/gmail/callback`
  - Or your production URL, for example `https://your-domain.com/oauth/gmail/callback`

### 2) Configure environment variables

- `GMAIL_OAUTH_CLIENT_ID` (required)
- `GMAIL_OAUTH_CLIENT_SECRET` (required)
- `GMAIL_OAUTH_REDIRECT_URI` (optional, recommended in production)

### 3) Restart and connect

- Restart container
- Open Tracking Inbox and click **Connect Gmail**

For a full step-by-step setup, exact scope requirements, and troubleshooting, see:

- [Gmail OAuth Setup](/docs/next/getting-started/gmail-oauth-setup)

## Email-to-job matching overview

```mermaid
flowchart TD
    A[Recruitment email arrives in Gmail] --> B[Smart Router AI analyzes content]
    B --> C{How confident is the match?}

    C -->|95-100%| D[Auto-linked to job]
    D --> E[Timeline updated automatically]

    C -->|50-94%| F[Goes to Inbox for review with suggested job match]

    C -->|<50%| G{Is it relevant?}
    G -->|Yes| H[Goes to Inbox as orphan]
    G -->|No| I[Ignored]

    F --> J{User review}
    H --> J
    J -->|Approve| K[Linked to job + timeline update]
    J -->|Ignore| L[Marked not relevant]
```

## Persistent data

`./data` bind-mount stores:

- SQLite DB: `data/jobs.db`
- Generated PDFs: `data/pdfs/`

## Public demo mode

Set `DEMO_MODE=true` for sandbox deployments.

Behavior in demo mode:

- Works locally: browsing/filtering/status/timeline edits
- Simulated: pipeline run/summarize/process/rescore/pdf/apply
- Blocked: settings writes, DB clear, backups
- Auto-reset: every 6 hours

## Network exposure and security

By default JobOps is only reachable from the machine it runs on:

- Outside Docker, the server listens on `HOST`, which defaults to `127.0.0.1`.
- The Docker image sets `HOST=0.0.0.0` so the published port works, and `docker-compose.yml` publishes it as `127.0.0.1:3005:3001`.

To reach JobOps from other machines, put a reverse proxy in front of it (recommended), or change the port binding in `docker-compose.yml`. If the server listens on a non-loopback interface without Basic Auth, it logs a security warning at startup.

When you expose it, enable Basic Auth by setting both `BASIC_AUTH_USER` and `BASIC_AUTH_PASSWORD`. With Basic Auth enabled:

- all `/api/*` routes require credentials, except a few public read-only routes
- generated PDFs under `/pdfs/` require credentials, because they contain your personal data
- `POST /api/webhook/trigger` does not use Basic Auth; it uses its own `WEBHOOK_SECRET` (see below)

### Webhook trigger

`POST /api/webhook/trigger` starts a pipeline run (for example from n8n). It is disabled unless `WEBHOOK_SECRET` is set:

- without `WEBHOOK_SECRET`, it returns `503`
- with it, send `Authorization: Bearer <WEBHOOK_SECRET>`; a missing or wrong token returns `401`

```bash
curl -X POST "http://localhost:3005/api/webhook/trigger"   -H "Authorization: Bearer $WEBHOOK_SECRET"
```

When set, the same secret is also sent as a bearer token on outgoing pipeline and job-completed webhooks.

### CORS

Browser requests from another origin are allowed only from:

- the same origin as the app (including `X-Forwarded-Host` behind a proxy)
- `localhost`, `127.0.0.1`, or `[::1]` on ports `3000`, `3001`, `3005`, `4173`, `5173`, or the configured `PORT`
- the JobOps Chrome extension
- origins listed in `CORS_ORIGINS`, a comma-separated list such as `https://jobs.example.com,https://admin.example.com`

Write requests (`POST`, `PATCH`, `DELETE`, and so on) from any other origin are rejected with `403`.

## Environment variables reference

None of these are required to boot. Set them in `.env` next to `docker-compose.yml` (Compose loads it if present).

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3001` | Port the server listens on inside the container or process. |
| `HOST` | `127.0.0.1` (Docker image: `0.0.0.0`) | Interface the server binds to. |
| `BASIC_AUTH_USER`, `BASIC_AUTH_PASSWORD` | unset | Enable Basic Auth when both are set. Also protects `/pdfs/`. |
| `WEBHOOK_SECRET` | unset | Required for `POST /api/webhook/trigger` (returns `503` without it). Sent as a bearer token on outgoing webhooks. |
| `CORS_ORIGINS` | unset | Extra allowed cross-origin origins, comma-separated. |
| `TECTONIC_PATH` | `tectonic` on `PATH` | Path to the `tectonic` executable for local runs. Preferred over the legacy `TECTONIC_BIN`, which is still read when `TECTONIC_PATH` is unset. |
| `COVER_LETTER_TEMPLATE_ZIP` | `<data dir>/cover-letter-template.zip` | Zip containing `main.tex` used for cover letter PDFs. |
| `PIPELINE_EXTRACTOR_TIMEOUT_MINUTES` | `20` | Time limit for each extractor during a pipeline run. Positive number; fractions are allowed. Invalid values use the default. |
| `JOBOPS_PUBLIC_BASE_URL` | unset | Public URL used for tracer links in background runs. |
| `DEMO_MODE` | `false` | Run as a public sandbox (see below). |
| `GMAIL_OAUTH_CLIENT_ID`, `GMAIL_OAUTH_CLIENT_SECRET`, `GMAIL_OAUTH_REDIRECT_URI` | unset | Gmail tracking inbox (see above). |
| `Firecrawl_API`, `FIRECRAWL_RUN_BUDGET_USD` | unset | Firecrawl API key and per-run spend cap for the company careers extractor. |

Extractor-specific variables are listed on each [extractor page](/docs/next/extractors/overview).

## Updating

```bash
git pull
docker compose pull
docker compose up -d
```

### Upgrading from a root-container release

Older images ran as `root`, so files in `./data` may be owned by root. The container now runs as `node` (UID 1000) and needs to write to `./data`. Before starting the new image, fix ownership once:

```bash
sudo chown -R 1000:1000 ./data
```

If you skip this, the app can fail to write the database, backups, or generated PDFs.

## Local LaTeX PDF rendering

JobOps renders PDFs locally from your uploaded LaTeX resumes using `tectonic`.

- The Docker image installs `tectonic` for you.
- For non-Docker local runs, install `tectonic` yourself and set `TECTONIC_PATH` if it is not on your `PATH`.

See [Resumes and PDF Generation](/docs/next/features/resumes-and-pdfs) for uploading resumes and the optional cover letter template.
