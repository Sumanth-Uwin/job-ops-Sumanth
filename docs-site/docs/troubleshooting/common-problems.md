---
id: common-problems
title: Common Problems
description: Quick fixes for the most frequent setup and runtime issues.
sidebar_position: 1
---

## Docs site not loading at `/docs`

- Confirm docs build exists:

```bash
npm --workspace docs-site run build
```

- In production, ensure container includes docs build artifact.

## Deep links under `/docs/*` return 404

- Confirm Express is serving docs static mount before app SPA fallback.
- Confirm docs base URL is `/docs/` in `docs-site/docusaurus.config.ts`.

## Gmail OAuth callback fails

- Verify `GMAIL_OAUTH_CLIENT_ID`, `GMAIL_OAUTH_CLIENT_SECRET`.
- Ensure authorized redirect URI exactly matches deployment callback URL.

## No job scoring or AI inference

- Validate `LLM_API_KEY` and provider settings.
- Check settings page and API connectivity.

## Resume tailoring or scoring says the model does not exist

- Root cause: the selected provider and model do not match.
- Open **Settings -> Model** and check both the provider and the current model preview.
- If you recently switched providers, leave the model fields blank to use the provider default, or select a provider-compatible model and save again.
- For `openai`, JobOps defaults to `gpt-5.4-mini` when the model field is blank.
- For `gemini`, JobOps defaults to `google/gemini-3-flash-preview` when the model field is blank.

## PDF generation fails

- Confirm at least one LaTeX resume is uploaded in **Settings → Resumes** and its preview compiles.
- For non-Docker runs, confirm `tectonic` is on `PATH` or `TECTONIC_PATH` points to it.
- See [Resumes and PDF Generation](/docs/next/features/resumes-and-pdfs).

## Container cannot write to `./data` after upgrading

- Root cause: older images ran as `root`; the container now runs as `node` (UID 1000).
- Fix ownership once on the host, then restart:

```bash
sudo chown -R 1000:1000 ./data
docker compose up -d
```

## Cannot reach JobOps from another machine

- `docker-compose.yml` publishes the port on `127.0.0.1:3005` only, and non-Docker runs bind `HOST=127.0.0.1` by default.
- Put a reverse proxy in front of JobOps, or change the binding, and enable Basic Auth. See [Self-Hosting](/docs/next/getting-started/self-hosting#network-exposure-and-security).

## Webhook trigger returns `503` or `401`

- `503`: `WEBHOOK_SECRET` is not set on the server. The trigger is disabled until it is.
- `401`: send `Authorization: Bearer <WEBHOOK_SECRET>` with the exact secret.

## Pipeline run or Score all returns `409`

- A pipeline run and Score all both write job scores, so only one can run at a time.
- Wait for the running one to finish (or cancel it), then try again.

## Extractor stops with a timeout during a pipeline run

- Each extractor has a 20-minute limit per pipeline run by default.
- Raise it with `PIPELINE_EXTRACTOR_TIMEOUT_MINUTES` (for example `30`) if a slow source needs more time.
