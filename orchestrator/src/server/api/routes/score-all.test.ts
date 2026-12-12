import type { Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startServer, stopServer } from "./test-utils";

vi.mock("@server/services/score-all-runner", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@server/services/score-all-runner")>();
  return {
    ...actual,
    countEligibleJobs: vi.fn(),
    startScoreAll: vi.fn(),
    isScoreAllRunning: vi.fn(() => false),
    cancelScoreAll: vi.fn(() => false),
    getScoreAllStatus: vi.fn(),
  };
});

async function post(url: string, body?: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { res, body: await res.json() };
}

describe.sequential("Score-all API routes", () => {
  let server: Server;
  let baseUrl: string;
  let closeDb: () => void;
  let tempDir: string;

  async function runner() {
    return import("@server/services/score-all-runner");
  }

  async function boot(env?: Record<string, string | undefined>) {
    ({ server, baseUrl, closeDb, tempDir } = await startServer({ env }));
    const r = await runner();
    vi.mocked(r.isScoreAllRunning).mockReturnValue(false);
    vi.mocked(r.countEligibleJobs).mockResolvedValue(0);
    vi.mocked(r.startScoreAll).mockResolvedValue({ total: 0 });
  }

  beforeEach(() => {
    server = undefined as unknown as Server;
  });

  afterEach(async () => {
    await stopServer({ server, closeDb, tempDir });
  });

  it("dryRun returns counts without starting a run", async () => {
    await boot();
    const r = await runner();
    vi.mocked(r.countEligibleJobs).mockResolvedValue(250);

    const llm = await post(`${baseUrl}/api/jobs/score-all`, { dryRun: true });
    expect(llm.res.status).toBe(200);
    expect(llm.body.data).toEqual({
      eligibleCount: 250,
      willScore: 100,
      mode: "llm",
      apiKeyConfigured: false,
    });

    const heuristic = await post(`${baseUrl}/api/jobs/score-all`, {
      dryRun: true,
      mode: "heuristic",
      limit: 400,
    });
    expect(heuristic.body.data).toMatchObject({
      eligibleCount: 250,
      willScore: 250,
      mode: "heuristic",
    });
    expect(r.startScoreAll).not.toHaveBeenCalled();
  });

  it("reports apiKeyConfigured when a key is set", async () => {
    await boot({ LLM_API_KEY: "sk-test" });
    const { body } = await post(`${baseUrl}/api/jobs/score-all`, {
      dryRun: true,
    });
    expect(body.data.apiKeyConfigured).toBe(true);
  });

  it("validates the request body", async () => {
    await boot();
    const bad = await post(`${baseUrl}/api/jobs/score-all`, {
      mode: "magic",
    });
    expect(bad.res.status).toBe(400);
    const tooMany = await post(`${baseUrl}/api/jobs/score-all`, {
      limit: 501,
    });
    expect(tooMany.res.status).toBe(400);
  });

  it("returns 400 for llm mode without an API key, suggesting heuristic", async () => {
    await boot();
    const r = await runner();
    const { res, body } = await post(`${baseUrl}/api/jobs/score-all`, {});
    expect(res.status).toBe(400);
    expect(body.error.message).toMatch(/heuristic/);
    expect(r.startScoreAll).not.toHaveBeenCalled();
  });

  it("returns 409 when the pipeline is running", async () => {
    await boot();
    const { getPipelineStatus } = await import("@server/pipeline/index");
    vi.mocked(getPipelineStatus).mockReturnValue({ isRunning: true });
    const r = await runner();

    const { res, body } = await post(`${baseUrl}/api/jobs/score-all`, {
      mode: "heuristic",
    });
    expect(res.status).toBe(409);
    expect(body.error.code).toBe("CONFLICT");
    expect(r.startScoreAll).not.toHaveBeenCalled();
  });

  it("returns 409 when score-all is already running", async () => {
    await boot();
    const r = await runner();
    vi.mocked(r.isScoreAllRunning).mockReturnValue(true);
    const { res } = await post(`${baseUrl}/api/jobs/score-all`, {
      mode: "heuristic",
    });
    expect(res.status).toBe(409);
  });

  it("starts a run and returns 202", async () => {
    await boot({ LLM_API_KEY: "sk-test" });
    const r = await runner();
    vi.mocked(r.startScoreAll).mockResolvedValue({ total: 42 });

    const { res, body } = await post(`${baseUrl}/api/jobs/score-all`, {
      limit: 50,
    });
    expect(res.status).toBe(202);
    expect(body.data).toEqual({ started: true, total: 42 });
    expect(r.startScoreAll).toHaveBeenCalledWith({ mode: "llm", limit: 50 });

    const heuristic = await post(`${baseUrl}/api/jobs/score-all`, {
      mode: "heuristic",
    });
    expect(heuristic.res.status).toBe(202);
    expect(r.startScoreAll).toHaveBeenLastCalledWith({
      mode: "heuristic",
      limit: undefined,
    });
  });

  it("returns the status object", async () => {
    await boot();
    const r = await runner();
    const status = {
      running: true,
      mode: "llm" as const,
      total: 10,
      scored: 4,
      failed: 1,
      skipped: 0,
      startedAt: "2026-01-01T00:00:00.000Z",
      finishedAt: null,
      lastError: "boom",
      cancelled: false,
    };
    vi.mocked(r.getScoreAllStatus).mockReturnValue(status);
    const res = await fetch(`${baseUrl}/api/jobs/score-all/status`);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.data).toEqual(status);
  });

  it("cancels a running score-all, 409 when idle", async () => {
    await boot();
    const r = await runner();
    vi.mocked(r.cancelScoreAll).mockReturnValue(true);
    const accepted = await post(`${baseUrl}/api/jobs/score-all/cancel`);
    expect(accepted.res.status).toBe(200);
    expect(accepted.body.data).toEqual({ cancelled: true });

    vi.mocked(r.cancelScoreAll).mockReturnValue(false);
    const idle = await post(`${baseUrl}/api/jobs/score-all/cancel`);
    expect(idle.res.status).toBe(409);
  });

  it("pipeline /run returns 409 while score-all is running", async () => {
    await boot();
    const r = await runner();
    vi.mocked(r.isScoreAllRunning).mockReturnValue(true);
    const { runPipeline } = await import("@server/pipeline/index");

    const { res, body } = await post(`${baseUrl}/api/pipeline/run`, {
      topN: 5,
    });
    expect(res.status).toBe(409);
    expect(body.error.message).toMatch(/Score all/);
    expect(runPipeline).not.toHaveBeenCalled();
  });
});
