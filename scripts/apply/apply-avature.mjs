/**
 * Standalone Avature ATS auto-filler for Intuit jobs.
 * Usage: node apply-avature.mjs [job-url] [resume-path]
 *   or:  node apply-avature.mjs --queue queue.json
 *
 * Requires: AVATURE_EMAIL and AVATURE_PASSWORD env vars (the script exits if either is missing)
 * Run with --dry-run to stop before Submit for manual review.
 */

import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'fs';
import { resolve } from 'path';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dir = dirname(fileURLToPath(import.meta.url));

// ── Credentials ──────────────────────────────────────────────────────────────
// Credentials must come from the environment. Never hardcode them here.
function loadCredentials() {
  const email = (process.env.AVATURE_EMAIL || '').trim();
  const password = process.env.AVATURE_PASSWORD || '';
  const missing = [];
  if (!email) missing.push('AVATURE_EMAIL');
  if (!password) missing.push('AVATURE_PASSWORD');
  if (missing.length > 0) {
    console.error(
      `[avature] Missing required environment variable(s): ${missing.join(', ')}. ` +
        'Set them in your shell or a local (uncommitted) .env before running this script.',
    );
    process.exit(1);
  }
  return { email, password };
}

const CREDENTIALS = loadCredentials();

// ── Helpers ───────────────────────────────────────────────────────────────────
async function fillReact(page, selector, value) {
  const el = page.locator(selector).first();
  await el.focus();
  await page.evaluate(
    ([sel, val]) => {
      const el = document.querySelector(sel);
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    },
    [selector, value]
  );
}

async function radioYesNo(page, questionText, answer) {
  const group = page.getByRole('radiogroup', { name: new RegExp(questionText, 'i') });
  await group.getByLabel(answer ? 'Yes' : 'No').click();
}

function log(msg) {
  console.log(`[avature] ${msg}`);
}

// ── Step 1: Upload resume ─────────────────────────────────────────────────────
async function step1Resume(page, resumePath) {
  log('Step 1: uploading resume...');
  const absPath = resolve(resumePath);
  const input = page.locator('input[type="file"]').first();
  await input.setInputFiles(absPath);
  await page.waitForTimeout(2000);
  // click Next
  await page.getByRole('button', { name: /next/i }).first().click();
  await page.waitForTimeout(2000);
  log('Step 1: done');
}

// ── Step 2: Personal info ─────────────────────────────────────────────────────
async function step2PersonalInfo(page, profile) {
  log('Step 2: filling personal info...');

  // Name — clear first to avoid pre-filled wrong values
  const firstInput = page.locator('input[name*="first" i], input[id*="first" i], input[placeholder*="first" i]').first();
  const lastInput = page.locator('input[name*="last" i], input[id*="last" i], input[placeholder*="last" i]').first();

  for (const [input, val] of [[firstInput, profile.firstName], [lastInput, profile.lastName]]) {
    await input.click({ clickCount: 3 });
    await input.fill(val);
    await input.dispatchEvent('change');
  }

  // Email / phone (may already be set from account)
  const emailInput = page.locator('input[type="email"], input[name*="email" i]').first();
  const phoneInput = page.locator('input[type="tel"], input[name*="phone" i]').first();
  if (await emailInput.count()) {
    await emailInput.click({ clickCount: 3 });
    await emailInput.fill(profile.email);
  }
  if (await phoneInput.count()) {
    await phoneInput.click({ clickCount: 3 });
    await phoneInput.fill(profile.phone);
  }

  await page.waitForTimeout(1000);
  await page.getByRole('button', { name: /next/i }).first().click();
  await page.waitForTimeout(2000);
  log('Step 2: done');
}

// ── Step 3: EEO / Legal ───────────────────────────────────────────────────────
async function step3EEO(page, answers) {
  log('Step 3: EEO/Legal...');
  await radioYesNo(page, 'legally authorized', answers.workAuthorized);
  await radioYesNo(page, 'sponsorship', !answers.needsSponsorship); // "No" = not needing sponsorship
  // "previously been employed at Intuit"
  const prevGroup = page.getByRole('radiogroup', { name: /previously been employed/i });
  if (await prevGroup.count()) {
    await prevGroup.getByLabel(answers.previouslyEmployed ? 'Yes' : 'No').click();
  }
  // 18+
  const ageGroup = page.getByRole('radiogroup', { name: /18 or older/i });
  if (await ageGroup.count()) {
    await ageGroup.getByLabel(answers.isAdult ? 'Yes' : 'No').click();
  }
  // text consent
  const consentGroup = page.getByRole('radiogroup').last();
  if (await consentGroup.count()) {
    await consentGroup.getByLabel(answers.textConsent ? 'Yes' : 'No').click();
  }
  log('Step 3: done — ready for submit');
}

// ── Login ─────────────────────────────────────────────────────────────────────
async function login(page, email, password) {
  log('Logging in...');
  const emailField = page.locator('input[type="email"], input[name*="email" i], input[placeholder*="email" i]').first();
  const passField = page.locator('input[type="password"]').first();
  if (await emailField.count() === 0) {
    log('Login page not detected, assuming already logged in');
    return;
  }
  await emailField.fill(email);
  await passField.fill(password);
  await page.getByRole('button', { name: /sign in|log in|continue/i }).first().click();
  await page.waitForTimeout(3000);
  log('Logged in');
}

// ── Main apply flow ───────────────────────────────────────────────────────────
async function applyToJob(browser, job, profile, dryRun) {
  log(`Starting: ${job.company} — ${job.role}`);
  const context = await browser.newContext();
  const page = await context.newPage();

  try {
    await page.goto(job.url, { waitUntil: 'networkidle', timeout: 30000 });
    await page.waitForTimeout(2000);

    // Click "Apply" button if on job description page
    const applyBtn = page.getByRole('button', { name: /apply/i }).first();
    if (await applyBtn.count()) {
      await applyBtn.click();
      await page.waitForTimeout(3000);
    }

    // Login if redirected
    await login(page, CREDENTIALS.email, CREDENTIALS.password);

    // Wait for Avature form to load
    await page.waitForSelector('input[type="file"], input[type="radio"]', { timeout: 15000 });

    const url = page.url();
    log(`On form page: ${url}`);

    // Detect which step we're on
    const stepText = await page.textContent('body');

    if (stepText.includes('Select your resume') || stepText.includes('resume')) {
      await step1Resume(page, job.resume);
    }

    if (stepText.includes('Personal info') || await page.locator('input[name*="first" i]').count()) {
      await step2PersonalInfo(page, profile);
    }

    // Re-read after navigation
    const bodyText = await page.textContent('body');
    if (bodyText.includes('EEO') || bodyText.includes('authorized to work')) {
      await step3EEO(page, profile.legalAnswers);
    }

    if (dryRun) {
      log(`DRY RUN — stopping before submit. Review: ${page.url()}`);
      await page.waitForTimeout(10000); // keep open for review
    } else {
      await page.getByRole('button', { name: /submit/i }).first().click();
      await page.waitForTimeout(3000);
      log(`SUBMITTED: ${job.company} — ${job.role}`);
      return 'applied';
    }
  } catch (err) {
    log(`ERROR: ${err.message}`);
    return 'error';
  } finally {
    await context.close();
  }
  return 'dry-run';
}

// ── Entry point ───────────────────────────────────────────────────────────────
async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const queueMode = args.includes('--queue');
  const profile = JSON.parse(readFileSync(join(__dir, 'profile.json'), 'utf8'));

  let jobs = [];

  if (queueMode) {
    const queueFile = args[args.indexOf('--queue') + 1] || join(__dir, 'queue.json');
    const queue = JSON.parse(readFileSync(queueFile, 'utf8'));
    jobs = queue.filter(j => j.status === 'pending' && j.ats === 'avature');
  } else if (args[0] && args[0].startsWith('http')) {
    jobs = [{
      id: 'manual',
      company: 'Unknown',
      role: 'Unknown',
      url: args[0],
      resume: args[1] || join(__dir, '../../cv-sumanth-pabba-intuit-2026-04-17.pdf'),
      ats: 'avature',
      status: 'pending',
    }];
  } else {
    console.log('Usage:');
    console.log('  node apply-avature.mjs <job-url> <resume-path> [--dry-run]');
    console.log('  node apply-avature.mjs --queue queue.json [--dry-run]');
    process.exit(0);
  }

  if (jobs.length === 0) {
    log('No pending Avature jobs in queue.');
    process.exit(0);
  }

  log(`Processing ${jobs.length} job(s). Dry run: ${dryRun}`);

  const browser = await chromium.launch({ headless: false }); // headless: true for fully automated

  for (const job of jobs) {
    const result = await applyToJob(browser, job, profile, dryRun);
    job.status = result;
    log(`Result for ${job.company}: ${result}`);
  }

  await browser.close();

  // Update queue file with results
  if (queueMode) {
    const queueFile = args[args.indexOf('--queue') + 1] || join(__dir, 'queue.json');
    const queue = JSON.parse(readFileSync(queueFile, 'utf8'));
    for (const job of jobs) {
      const q = queue.find(j => j.id === job.id);
      if (q) q.status = job.status;
    }
    writeFileSync(queueFile, JSON.stringify(queue, null, 2));
    log('Queue updated.');
  }

  log('Done.');
}

main().catch(console.error);
