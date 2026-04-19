/**
 * Apply Queue Orchestrator
 * Reads ready jobs from job-ops API, applies to each using ATS-specific JS injection.
 *
 * Token-efficient approach:
 *   navigate → evaluate(detect ATS) → evaluate(fill form) → screenshot(verify) → click(submit) → mark applied
 *   ~1,000 tokens per job vs ~100,000 with snapshot-based approach
 *
 * Usage:
 *   node apply-queue.mjs [--dry-run] [--limit N] [--api http://localhost:3000]
 */

import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dir = dirname(fileURLToPath(import.meta.url));

const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const LIMIT = (() => { const i = args.indexOf('--limit'); return i !== -1 ? parseInt(args[i + 1], 10) : 50; })();
const API_BASE = (() => { const i = args.indexOf('--api'); return i !== -1 ? args[i + 1] : 'http://localhost:3000'; })();

const profile = JSON.parse(readFileSync(join(__dir, 'profile.json'), 'utf8'));

// Load ATS fill scripts
const FILL_SCRIPTS = {
  avature: readFileSync(join(__dir, 'fill-avature.js'), 'utf8'),
  greenhouse: readFileSync(join(__dir, 'fill-greenhouse.js'), 'utf8'),
  workday: readFileSync(join(__dir, 'fill-workday.js'), 'utf8'),
  lever: readFileSync(join(__dir, 'fill-lever.js'), 'utf8'),
};

const ATS_DETECT = readFileSync(join(__dir, 'ats-detect.js'), 'utf8');

function log(msg) { console.log(`[apply-queue] ${msg}`); }

async function getReadyJobs() {
  const res = await fetch(`${API_BASE}/api/jobs?status=ready&view=full`);
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  const data = await res.json();
  return (data.jobs || []).slice(0, LIMIT);
}

async function markApplied(jobId) {
  const res = await fetch(`${API_BASE}/api/jobs/${jobId}/apply`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
  if (!res.ok) throw new Error(`Failed to mark applied: ${res.status}`);
  return res.json();
}

async function applyToJob(page, job) {
  const url = job.applicationLink || job.jobUrl;
  if (!url) { log(`SKIP ${job.employer} — no URL`); return 'skipped'; }

  log(`Navigating: ${job.employer} — ${job.title}`);
  await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForTimeout(2000);

  // Detect ATS
  const atsType = await page.evaluate(ATS_DETECT);
  log(`ATS detected: ${atsType}`);

  const fillScript = FILL_SCRIPTS[atsType];
  if (!fillScript) {
    log(`SKIP — no fill script for ATS type: ${atsType}`);
    return 'unsupported-ats';
  }

  // Inject fill script + execute
  const fillResults = await page.evaluate(
    ([script, prof]) => {
      eval(script); // defines fillFn
      const fnName = Object.keys(window).find(k => k.startsWith('fill') && k !== 'fill');
      // Call the fill function by ATS type
      if (typeof fillAvature === 'function') return fillAvature(prof);
      if (typeof fillGreenhouse === 'function') return fillGreenhouse(prof);
      if (typeof fillWorkday === 'function') return fillWorkday(prof);
      if (typeof fillLever === 'function') return fillLever(prof);
      return { error: 'fill function not found' };
    },
    [fillScript, profile]
  );
  log(`Fill results: ${JSON.stringify(fillResults.filled?.length)} fields filled, ${JSON.stringify(fillResults.skipped?.length)} skipped`);

  // Screenshot for verification
  await page.screenshot({ path: join(__dir, `screenshots/${job.id}-${atsType}.png`) });
  log(`Screenshot saved`);

  if (DRY_RUN) {
    log(`DRY RUN — skipping submit for ${job.employer}`);
    return 'dry-run';
  }

  // Find and click submit
  const submitBtn = page.getByRole('button', { name: /submit|apply now/i }).first();
  if (await submitBtn.count() === 0) {
    log(`WARN — no submit button found`);
    return 'no-submit-button';
  }
  await submitBtn.click();
  await page.waitForTimeout(3000);

  // Mark applied in job-ops
  await markApplied(job.id);
  log(`APPLIED: ${job.employer} — ${job.title}`);
  return 'applied';
}

async function main() {
  log(`Starting apply queue. Dry run: ${DRY_RUN}, limit: ${LIMIT}`);

  // Ensure screenshots dir
  const { mkdirSync } = await import('fs');
  mkdirSync(join(__dir, 'screenshots'), { recursive: true });

  const jobs = await getReadyJobs();
  log(`Found ${jobs.length} ready jobs`);

  if (jobs.length === 0) { log('Nothing to apply. Done.'); return; }

  const browser = await chromium.launch({ headless: false });
  const results = [];

  for (const job of jobs) {
    const page = await browser.newPage();
    try {
      const status = await applyToJob(page, job);
      results.push({ id: job.id, employer: job.employer, title: job.title, status });
    } catch (err) {
      log(`ERROR ${job.employer}: ${err.message}`);
      results.push({ id: job.id, employer: job.employer, title: job.title, status: 'error', error: err.message });
    } finally {
      await page.close();
    }
  }

  await browser.close();

  const summary = results.reduce((acc, r) => { acc[r.status] = (acc[r.status] || 0) + 1; return acc; }, {});
  log(`Done. Summary: ${JSON.stringify(summary)}`);
  writeFileSync(join(__dir, 'apply-results.json'), JSON.stringify(results, null, 2));
  log('Results saved to apply-results.json');
}

main().catch(console.error);
