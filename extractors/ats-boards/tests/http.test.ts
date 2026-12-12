import { describe, expect, it } from "vitest";
import { createPacedJsonFetcher, HttpError } from "../src/http";

const fast = { minIntervalMs: 0 };

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("createPacedJsonFetcher", () => {
  it("sends the POST body and merges caller headers over the defaults", async () => {
    const seen: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return jsonResponse({ ok: true });
    }) as typeof fetch;

    const fetchJson = createPacedJsonFetcher({ fetchImpl, ...fast });
    const result = await fetchJson("https://example.com/jobs", {
      method: "POST",
      body: '{"limit":20}',
      headers: { Origin: "https://example.com", "User-Agent": "Browser/1.0" },
    });

    expect(result).toEqual({ ok: true });
    const [call] = seen;
    expect(call?.init.method).toBe("POST");
    expect(call?.init.body).toBe('{"limit":20}');
    const headers = call?.init.headers as Record<string, string>;
    expect(headers.Origin).toBe("https://example.com");
    expect(headers["User-Agent"]).toBe("Browser/1.0");
    expect(headers.Accept).toBe("application/json");
  });

  it("waits for Retry-After seconds before retrying a 429", async () => {
    const waits: number[] = [];
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return calls === 1
        ? jsonResponse({}, 429, { "retry-after": "7" })
        : jsonResponse({ ok: true });
    }) as typeof fetch;

    const fetchJson = createPacedJsonFetcher({
      fetchImpl,
      ...fast,
      sleep: async (ms) => {
        waits.push(ms);
      },
    });

    await expect(fetchJson("https://example.com/jobs")).resolves.toEqual({
      ok: true,
    });
    expect(calls).toBe(2);
    expect(waits).toContain(7_000);
  });

  it("does not retry a 403 and reports it as an HttpError", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return jsonResponse({}, 403);
    }) as typeof fetch;

    const fetchJson = createPacedJsonFetcher({ fetchImpl, ...fast });

    await expect(fetchJson("https://example.com/jobs")).rejects.toMatchObject({
      status: 403,
    });
    await expect(fetchJson("https://example.com/jobs")).rejects.toBeInstanceOf(
      HttpError,
    );
    expect(calls).toBe(2);
  });
});
