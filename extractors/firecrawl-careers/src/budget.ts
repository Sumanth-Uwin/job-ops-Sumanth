import { creditsToUsd, DEFAULT_RUN_BUDGET_USD } from "./costs";

// Tracks estimated Firecrawl spend for one run. A call is made only when its
// estimated cost still fits the remaining budget.
export interface RunBudget {
  readonly limitUsd: number;
  readonly spentUsd: number;
  canAfford(credits: number): boolean;
  spend(credits: number): void;
}

const EPSILON_USD = 1e-9;

export function createRunBudget(limitUsd: number): RunBudget {
  let spentUsd = 0;
  return {
    limitUsd,
    get spentUsd() {
      return spentUsd;
    },
    canAfford(credits: number): boolean {
      return spentUsd + creditsToUsd(credits) <= limitUsd + EPSILON_USD;
    },
    spend(credits: number): void {
      spentUsd += creditsToUsd(credits);
    },
  };
}

export interface FirecrawlEnv {
  // Read only from process.env.Firecrawl_API. The value is never logged.
  apiKey: string | undefined;
  runBudgetUsd: number;
}

export function readFirecrawlEnv(
  env: NodeJS.ProcessEnv = process.env,
): FirecrawlEnv {
  const budget = Number(env.FIRECRAWL_RUN_BUDGET_USD ?? DEFAULT_RUN_BUDGET_USD);
  return {
    apiKey: env.Firecrawl_API?.trim() || undefined,
    runBudgetUsd:
      Number.isFinite(budget) && budget > 0 ? budget : DEFAULT_RUN_BUDGET_USD,
  };
}
