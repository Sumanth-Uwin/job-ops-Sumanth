import type { Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startServer, stopServer } from "./api/routes/test-utils";
import { isAllowedCorsOrigin } from "./app";

const originalEnv = { ...process.env };
const EXTENSION_ORIGIN = `chrome-extension://${"a".repeat(32)}`;

describe("isAllowedCorsOrigin", () => {
  afterEach(() => {
    process.env = { ...originalEnv };
  });

  const headers = { host: "localhost:3005" };

  it.each([
    "http://localhost:3005", // same-origin
    "http://localhost:5173", // vite dev
    "http://127.0.0.1:5173",
    "http://localhost:3001",
    EXTENSION_ORIGIN,
  ])("allows %s", (origin) => {
    expect(isAllowedCorsOrigin(origin, headers)).toBe(true);
  });

  it.each([
    "https://evil.example",
    "http://localhost.evil.example:5173",
    "http://localhost:8080",
    "null",
    "chrome-extension://not-an-id",
    "file://",
  ])("rejects %s", (origin) => {
    expect(isAllowedCorsOrigin(origin, headers)).toBe(false);
  });

  it("honours X-Forwarded-Host for reverse proxies", () => {
    expect(
      isAllowedCorsOrigin("https://jobs.example.com", {
        host: "127.0.0.1:3001",
        "x-forwarded-host": "jobs.example.com",
      }),
    ).toBe(true);
  });

  it("allows origins listed in CORS_ORIGINS", () => {
    process.env.CORS_ORIGINS =
      "https://jobs.example.com, http://10.0.0.5:8080/";
    expect(isAllowedCorsOrigin("https://jobs.example.com", headers)).toBe(true);
    expect(isAllowedCorsOrigin("http://10.0.0.5:8080", headers)).toBe(true);
    expect(isAllowedCorsOrigin("https://other.example.com", headers)).toBe(
      false,
    );
  });
});

describe.sequential("CORS + cross-origin write guard (integration)", () => {
  let server: Server;
  let baseUrl: string;
  let closeDb: () => void;
  let tempDir: string;

  beforeEach(async () => {
    ({ server, baseUrl, closeDb, tempDir } = await startServer());
  });

  afterEach(async () => {
    await stopServer({ server, closeDb, tempDir });
  });

  it("does not reflect disallowed origins", async () => {
    const res = await fetch(`${baseUrl}/health`, {
      headers: { origin: "https://evil.example" },
    });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("reflects allowed origins", async () => {
    const res = await fetch(`${baseUrl}/health`, {
      headers: { origin: EXTENSION_ORIGIN },
    });
    expect(res.headers.get("access-control-allow-origin")).toBe(
      EXTENSION_ORIGIN,
    );
  });

  it("blocks state-changing requests from disallowed origins", async () => {
    const res = await fetch(`${baseUrl}/api/settings`, {
      method: "PATCH",
      headers: {
        origin: "https://evil.example",
        "content-type": "application/json",
      },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.code).toBe("FORBIDDEN");
  });

  it("allows state-changing requests without an Origin header", async () => {
    const res = await fetch(`${baseUrl}/api/manual-jobs/fetch`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    // Reaches the route (validation error), not blocked by the guard.
    expect(res.status).toBe(400);
  });
});
