// Every Firecrawl cost assumption lives in this file.
//
// Credits follow Firecrawl's per-page pricing: a markdown scrape costs 1
// credit, and a scrape that asks for a JSON format costs 5 in total (1 base
// plus 4 for the JSON step). USD_PER_CREDIT is an estimate from the paid plan
// rate, using the higher (more conservative) per-credit price. Check both
// against the Firecrawl dashboard before relying on the budget.

export const FIRECRAWL_USD_PER_CREDIT = 0.0053;
export const MARKDOWN_SCRAPE_CREDITS = 1;
export const JSON_EXTRACT_CREDITS = 5;

// Per run: one watchlist scheduler tick. Enough for many unchanged pages, and
// enough for several changed pages to be extracted in one tick.
export const DEFAULT_RUN_BUDGET_USD = 0.5;

export function creditsToUsd(credits: number): number {
  return credits * FIRECRAWL_USD_PER_CREDIT;
}
