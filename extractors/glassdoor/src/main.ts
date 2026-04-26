import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-extra";
import StealthPlugin from "puppeteer-extra-plugin-stealth";
import type { Browser, Page } from "playwright";

chromium.use(StealthPlugin());
import { normalizeCountryKey } from "@shared/location-support.js";
import {
  matchesRequestedCity,
  resolveSearchCities,
} from "@shared/search-cities.js";
import type { CreateJobInput } from "@shared/types/jobs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const JOBOPS_PROGRESS_PREFIX = "JOBOPS_PROGRESS ";
const DEFAULT_SEARCH_TERM = "software engineer";
const DEFAULT_MAX_JOBS_PER_TERM = 30;
const SEARCH_CARD_SELECTOR = 'li[class*="JobsList_jobListItem"]';
const SEARCH_TITLE_SELECTOR = 'a[class*="JobCard_jobTitle"]';
const SHOW_MORE_BUTTON_SELECTOR =
  'button:has-text("Show more jobs"), button:has-text("Show more")';
const DETAIL_DESCRIPTION_SELECTOR = 'div[class*="JobDetails_jobDescription"]';

type WorkplaceType = "remote" | "hybrid" | "onsite";

interface SearchCard {
  title: string;
  employer: string;
  jobUrl: string;
  location?: string;
  salary?: string;
  datePosted?: string;
  snippet?: string;
  skills?: string;
  isEasyApply?: boolean;
}

function emitProgress(payload: Record<string, unknown>): void {
  if (process.env.JOBOPS_EMIT_PROGRESS !== "1") return;
  console.log(`${JOBOPS_PROGRESS_PREFIX}${JSON.stringify(payload)}`);
}

function parsePositiveInt(input: string | undefined, fallback: number): number {
  const parsed = input ? Number.parseInt(input, 10) : Number.NaN;
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return parsed;
}

function parseSearchTerms(raw: string | undefined): string[] {
  if (!raw) return [DEFAULT_SEARCH_TERM];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      const values = parsed
        .map((value) => (typeof value === "string" ? value.trim() : ""))
        .filter(Boolean);
      return values.length > 0 ? values : [DEFAULT_SEARCH_TERM];
    }
  } catch {
    // ignore
  }
  return [DEFAULT_SEARCH_TERM];
}

function parseWorkplaceTypes(raw: string | undefined): WorkplaceType[] {
  if (!raw) return ["remote", "hybrid", "onsite"];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return ["remote", "hybrid", "onsite"];
    const values = parsed.filter(
      (value): value is WorkplaceType =>
        value === "remote" || value === "hybrid" || value === "onsite",
    );
    return values.length > 0 ? values : ["remote", "hybrid", "onsite"];
  } catch {
    return ["remote", "hybrid", "onsite"];
  }
}

function parseLocations(raw: string | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return resolveSearchCities({
      list: parsed.filter((value): value is string => typeof value === "string"),
    });
  } catch {
    return [];
  }
}

function slugifyTerm(term: string): string {
  return term
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function supportedCountryBaseUrl(country: string): string | null {
  const normalized = normalizeCountryKey(country);
  if (normalized === "canada") return "https://www.glassdoor.ca";
  return null;
}

function buildSearchUrl(country: string, searchTerm: string): string {
  const baseUrl = supportedCountryBaseUrl(country);
  if (!baseUrl) {
    throw new Error(
      `Dedicated Glassdoor extractor currently supports Canada only (received: ${country}).`,
    );
  }

  const countrySlug = "canada";
  const termSlug = slugifyTerm(searchTerm);
  const koStart = countrySlug.length + 1;
  const koEnd = koStart + searchTerm.length;
  return `${baseUrl}/Job/${countrySlug}-${termSlug}-jobs-SRCH_IL.0,6_KO${koStart},${koEnd}.htm`;
}

function shouldKeepCard(args: {
  card: SearchCard;
  requestedLocations: string[];
  workplaceTypes: WorkplaceType[];
}): boolean {
  const { card, requestedLocations, workplaceTypes } = args;
  const haystack = `${card.location ?? ""} ${card.snippet ?? ""} ${card.title}`;
  const normalized = haystack.toLowerCase();

  if (requestedLocations.length > 0) {
    const matchesLocation = requestedLocations.some((location) =>
      matchesRequestedCity(card.location ?? card.snippet ?? "", location),
    );
    if (!matchesLocation) return false;
  }

  const allowsRemote = workplaceTypes.includes("remote");
  const allowsHybrid = workplaceTypes.includes("hybrid");
  const allowsOnsite = workplaceTypes.includes("onsite");
  const mentionsRemote = /\bremote\b/i.test(normalized);
  const mentionsHybrid = /\bhybrid\b/i.test(normalized);

  if (mentionsRemote) return allowsRemote;
  if (mentionsHybrid) return allowsHybrid;
  return allowsOnsite || (allowsRemote && allowsHybrid);
}

function inferJobType(text: string): string | undefined {
  const patterns: Array<[RegExp, string]> = [
    [/\bfull[\s-]?time\b/i, "Full-time"],
    [/\bpart[\s-]?time\b/i, "Part-time"],
    [/\bcontract(or)?\b/i, "Contract"],
    [/\bintern(ship)?\b/i, "Internship"],
    [/\btemporary\b/i, "Temporary"],
  ];

  for (const [pattern, label] of patterns) {
    if (pattern.test(text)) return label;
  }

  return undefined;
}

function parseSourceJobId(jobUrl: string): string | undefined {
  const parsed = new URL(jobUrl);
  const fromQuery = parsed.searchParams.get("jl");
  if (fromQuery) return fromQuery;
  const match = parsed.pathname.match(/JV_[^?]*?_(\d+)/i);
  return match?.[1];
}

function cleanText(value: string | null | undefined): string | undefined {
  const trimmed = value
    ?.replace(/&hellip;|&#8230;/gi, "...")
    .replace(/â€¦/g, "...")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
  return trimmed ? trimmed : undefined;
}

async function resolveExecutablePaths(): Promise<Array<string | undefined>> {
  const configured = process.env.GLASSDOOR_BROWSER_PATH?.trim();
  const candidates: Array<string | undefined> = [];
  const seen = new Set<string>();

  const push = (value: string | undefined) => {
    const key = value ?? "__bundled__";
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(value);
  };

  push(configured || undefined);
  push(undefined);

  for (const candidate of [
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
  ]) {
    try {
      await import("node:fs/promises").then(({ access }) => access(candidate));
      push(candidate);
    } catch {
      // continue
    }
  }

  return candidates;
}

async function launchBrowser(): Promise<Browser> {
  const executablePaths = await resolveExecutablePaths();
  const errors: string[] = [];

  for (const executablePath of executablePaths) {
    try {
      return await chromium.launch({
        headless: process.env.GLASSDOOR_HEADLESS !== "false",
        executablePath,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(
        `${executablePath ?? "bundled-chromium"}: ${message.split("\n")[0]}`,
      );
    }
  }

  throw new Error(`Unable to launch browser. ${errors.join(" | ")}`);
}

async function collectSearchCards(
  page: Page,
  searchUrl: string,
  target: number,
  termIndex: number,
  termTotal: number,
  searchTerm: string,
): Promise<SearchCard[]> {
  await page.goto(searchUrl, {
    waitUntil: "domcontentloaded",
    timeout: 90_000,
  });
  await page.waitForTimeout(3_500);

  const cardsReady = async (): Promise<boolean> => {
    const [cardCount, titleCount] = await Promise.all([
      page.locator(SEARCH_CARD_SELECTOR).count(),
      page.locator(SEARCH_TITLE_SELECTOR).count(),
    ]);
    return cardCount > 0 || titleCount > 0;
  };

  const start = Date.now();
  while (!(await cardsReady()) && Date.now() - start < 45_000) {
    const bodyText = await page.locator("body").innerText().catch(() => "");
    if (/help us protect glassdoor|sign in to continue|captcha/i.test(bodyText)) {
      throw new Error("Glassdoor search page was blocked by an interstitial.");
    }
    await page.waitForTimeout(1_000);
  }

  if (!(await cardsReady())) {
    throw new Error("Glassdoor search results did not render any job cards.");
  }

  let lastCount = 0;
  let sameCountAttempts = 0;
  while (lastCount < target && sameCountAttempts < 3) {
    const cardCount = Math.max(
      await page.locator(SEARCH_CARD_SELECTOR).count(),
      await page.locator(SEARCH_TITLE_SELECTOR).count(),
    );

    emitProgress({
      event: "page_fetched",
      termIndex,
      termTotal,
      searchTerm,
      pageNo: sameCountAttempts,
      totalCollected: cardCount,
    });

    if (cardCount >= target) break;
    if (cardCount === lastCount) {
      sameCountAttempts += 1;
    } else {
      sameCountAttempts = 0;
    }
    lastCount = cardCount;

    const showMore = page.locator(SHOW_MORE_BUTTON_SELECTOR).first();
    if ((await showMore.count()) === 0) break;
    if (!(await showMore.isVisible())) break;

    await showMore.scrollIntoViewIfNeeded();
    await showMore.click();
    await page.waitForTimeout(2_000);
  }

  const cardNodes = await page.$$(SEARCH_CARD_SELECTOR);
  if (cardNodes.length > 0) {
    return page.$$eval(SEARCH_CARD_SELECTOR, (nodes) =>
      nodes.map((node) => {
        const titleEl = node.querySelector('a[class*="JobCard_jobTitle"]');
        const employerEl = node.querySelector(
          '[class*="EmployerProfile_compactEmployerName"], [class*="EmployerProfile_employerNameHeading"]',
        );
        const locationEl = node.querySelector('[class*="JobCard_location"]');
        const salaryEl = node.querySelector('[class*="JobCard_salaryEstimate"]');
        const snippetEl = node.querySelector(
          '[class*="JobCard_jobDescriptionSnippet"]',
        );
        const ageEl = node.querySelector('[class*="JobCard_listingAge"]');
        const easyApplyEl = node.querySelector('[class*="JobCard_easyApplyTag"]');

        const text = (node.textContent ?? "").replace(/\s+/g, " ").trim();
        const skillsMatch = text.match(
          /Skills:\s*(.+?)(?:\s+\d+d\+|\s+Easy Apply|$)/i,
        );

        return {
          title: titleEl?.textContent?.replace(/\s+/g, " ").trim() ?? "",
          employer:
            employerEl?.textContent?.replace(/\s+/g, " ").trim() ?? "",
          jobUrl: titleEl?.getAttribute("href") ?? "",
          location:
            locationEl?.textContent?.replace(/\s+/g, " ").trim() ?? undefined,
          salary:
            salaryEl?.textContent?.replace(/\s+/g, " ").trim() ?? undefined,
          datePosted:
            ageEl?.textContent?.replace(/\s+/g, " ").trim() ?? undefined,
          snippet:
            snippetEl?.textContent?.replace(/\s+/g, " ").trim() ?? undefined,
          skills: skillsMatch?.[1]?.replace(/\s+/g, " ").trim() ?? undefined,
          isEasyApply: Boolean(easyApplyEl),
        };
      }),
    );
  }

  return page.$$eval(SEARCH_TITLE_SELECTOR, (titleNodes) =>
    titleNodes.map((titleNode) => {
      const node = titleNode.closest("li") ?? titleNode.parentElement ?? titleNode;
      const titleEl = node.querySelector('a[class*="JobCard_jobTitle"]');
      const employerEl = node.querySelector(
        '[class*="EmployerProfile_compactEmployerName"], [class*="EmployerProfile_employerNameHeading"]',
      );
      const locationEl = node.querySelector('[class*="JobCard_location"]');
      const salaryEl = node.querySelector('[class*="JobCard_salaryEstimate"]');
      const snippetEl = node.querySelector(
        '[class*="JobCard_jobDescriptionSnippet"]',
      );
      const ageEl = node.querySelector('[class*="JobCard_listingAge"]');
      const easyApplyEl = node.querySelector('[class*="JobCard_easyApplyTag"]');

      const text = (node.textContent ?? "").replace(/\s+/g, " ").trim();
      const skillsMatch = text.match(/Skills:\s*(.+?)(?:\s+\d+d\+|\s+Easy Apply|$)/i);

      return {
        title: titleEl?.textContent?.replace(/\s+/g, " ").trim() ?? "",
        employer:
          employerEl?.textContent?.replace(/\s+/g, " ").trim() ?? "",
        jobUrl: titleEl?.getAttribute("href") ?? "",
        location:
          locationEl?.textContent?.replace(/\s+/g, " ").trim() ?? undefined,
        salary:
          salaryEl?.textContent?.replace(/\s+/g, " ").trim() ?? undefined,
        datePosted:
          ageEl?.textContent?.replace(/\s+/g, " ").trim() ?? undefined,
        snippet:
          snippetEl?.textContent?.replace(/\s+/g, " ").trim() ?? undefined,
        skills: skillsMatch?.[1]?.replace(/\s+/g, " ").trim() ?? undefined,
        isEasyApply: Boolean(easyApplyEl),
      };
    }),
  );
}

async function enrichJobDetail(
  page: Page,
  card: SearchCard,
): Promise<CreateJobInput | null> {
  if (!card.jobUrl || !card.title || !card.employer) return null;

  await page.goto(card.jobUrl, {
    waitUntil: "domcontentloaded",
    timeout: 90_000,
  });
  await page.waitForTimeout(1_500);

  const detail = await page.evaluate((descriptionSelector) => {
    const pageTitle = document.title?.replace(/\s+/g, " ").trim() || undefined;
    const employer =
      document
        .querySelector('[class*="EmployerProfile_employerNameHeading"]')
        ?.textContent?.replace(/\s+/g, " ")
        .trim() ||
      document
        .querySelector('[class*="EmployerProfile_compactEmployerName"]')
        ?.textContent?.replace(/\s+/g, " ")
        .trim() ||
      undefined;

    const title =
      document.querySelector("h1")?.textContent?.replace(/\s+/g, " ").trim() ||
      undefined;

    const detailBadges = Array.from(
      document.querySelectorAll('[class*="JobDetails_badgeStyle"]'),
    )
      .map((el) => el.textContent?.replace(/\s+/g, " ").trim() ?? "")
      .filter(Boolean);

    const location =
      detailBadges.find((value) => !/[$£€]|per hour|per year|Employer provided/i.test(value)) ||
      undefined;
    const salary =
      detailBadges.find((value) => /[$£€]|per hour|per year|Employer provided/i.test(value)) ||
      undefined;

    const description =
      document
        .querySelector(descriptionSelector)
        ?.textContent?.replace(/\s+/g, " ")
        .trim() || undefined;

    const bodyText =
      document.body?.innerText?.replace(/\s+/g, " ").trim() || undefined;

    return {
      pageTitle,
      employer,
      title,
      location,
      salary,
      description,
      bodyText,
    };
  }, DETAIL_DESCRIPTION_SELECTOR);

  const blockedDetailPage =
    /help us protect glassdoor|sign in to continue/i.test(detail.pageTitle ?? "") ||
    /help us protect glassdoor|sign in to continue/i.test(detail.title ?? "");
  const description = cleanText(detail.description) ?? cleanText(card.snippet);
  const combinedText = [
    detail.bodyText,
    detail.description,
    card.snippet,
    card.skills,
    card.location,
  ]
    .filter(Boolean)
    .join("\n");

  return {
    source: "glassdoor",
    sourceJobId: parseSourceJobId(card.jobUrl),
    title:
      blockedDetailPage ? card.title : (cleanText(detail.title) ?? card.title),
    employer: cleanText(detail.employer) ?? card.employer,
    jobUrl: card.jobUrl,
    applicationLink: card.jobUrl,
    location: cleanText(detail.location) ?? cleanText(card.location),
    salary: cleanText(detail.salary) ?? cleanText(card.salary),
    datePosted: cleanText(card.datePosted),
    jobDescription: description,
    jobType: inferJobType(combinedText),
    skills: cleanText(card.skills),
    isRemote: /\bremote\b/i.test(combinedText) || undefined,
    listingType: card.isEasyApply ? "Easy Apply" : undefined,
  };
}

async function run(): Promise<void> {
  const searchTerms = parseSearchTerms(process.env.GLASSDOOR_SEARCH_TERMS);
  const country = normalizeCountryKey(process.env.GLASSDOOR_COUNTRY ?? "canada");
  const requestedLocations = parseLocations(process.env.GLASSDOOR_LOCATIONS);
  const workplaceTypes = parseWorkplaceTypes(
    process.env.GLASSDOOR_WORKPLACE_TYPES,
  );
  const maxJobsPerTerm = parsePositiveInt(
    process.env.GLASSDOOR_MAX_JOBS_PER_TERM,
    DEFAULT_MAX_JOBS_PER_TERM,
  );
  const outputPath =
    process.env.GLASSDOOR_OUTPUT_JSON ||
    join(__dirname, "../storage/datasets/default/jobs.json");

  const browser = await launchBrowser();
  const searchPage = await browser.newPage({
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36",
    locale: "en-CA",
  });
  const detailPage = await browser.newPage({
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36",
    locale: "en-CA",
  });

  const jobs: CreateJobInput[] = [];
  const seen = new Set<string>();

  try {
    for (const [index, searchTerm] of searchTerms.entries()) {
      emitProgress({
        event: "term_start",
        termIndex: index + 1,
        termTotal: searchTerms.length,
        searchTerm,
      });

      const cards = await collectSearchCards(
        searchPage,
        buildSearchUrl(country, searchTerm),
        maxJobsPerTerm * 2,
        index + 1,
        searchTerms.length,
        searchTerm,
      );

      let jobsFoundTerm = 0;
      for (const card of cards) {
        if (jobsFoundTerm >= maxJobsPerTerm) break;
        if (!shouldKeepCard({ card, requestedLocations, workplaceTypes })) {
          continue;
        }
        if (seen.has(card.jobUrl)) continue;

        const mapped = await enrichJobDetail(detailPage, card);
        if (!mapped) continue;

        seen.add(card.jobUrl);
        jobs.push(mapped);
        jobsFoundTerm += 1;
      }

      emitProgress({
        event: "term_complete",
        termIndex: index + 1,
        termTotal: searchTerms.length,
        searchTerm,
        jobsFoundTerm,
      });
    }
  } finally {
    await browser.close();
  }

  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(jobs, null, 2)}\n`, "utf-8");
  console.log(`Glassdoor extractor wrote ${jobs.length} jobs`);
}

run().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown error";
  console.error(`Glassdoor extractor failed: ${message}`);
  process.exitCode = 1;
});
