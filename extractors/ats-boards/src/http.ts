// Small JSON client for public job-board endpoints. Retries only on rate
// limiting and server errors, honours Retry-After, and paces requests so the
// boards are never hit faster than one request per interval.

export interface PacedFetchOptions {
  timeoutMs?: number;
  maxRetries?: number;
  minIntervalMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

const USER_AGENT = "JobOps-ats-boards/1.0 (personal job search; read-only)";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export function createPacedJsonFetcher(options: PacedFetchOptions = {}) {
  const timeoutMs = options.timeoutMs ?? 15_000;
  const maxRetries = options.maxRetries ?? 3;
  const minIntervalMs = options.minIntervalMs ?? 1_000;
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  let lastRequestAt = 0;

  async function pace(): Promise<void> {
    const wait = lastRequestAt + minIntervalMs - Date.now();
    if (wait > 0) await sleep(wait);
    lastRequestAt = Date.now();
  }

  // `init` lets callers send POST bodies and extra headers (Workday needs
  // both). Caller headers override the defaults.
  return async function fetchJson(
    url: string,
    init: RequestInit = {},
  ): Promise<unknown> {
    for (let attempt = 0; ; attempt += 1) {
      await pace();
      const response = await fetchImpl(url, {
        ...init,
        headers: {
          Accept: "application/json",
          "User-Agent": USER_AGENT,
          ...(init.headers as Record<string, string> | undefined),
        },
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (response.ok) return response.json();

      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt >= maxRetries) {
        throw new HttpError(
          response.status,
          `HTTP ${response.status} for ${url}`,
        );
      }

      const retryAfter = Number.parseInt(
        response.headers.get("retry-after") ?? "",
        10,
      );
      const backoffMs = Number.isFinite(retryAfter)
        ? retryAfter * 1000
        : 2 ** (attempt + 1) * 1000;
      await sleep(backoffMs);
    }
  };
}
