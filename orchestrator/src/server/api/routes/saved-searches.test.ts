import type { Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  hasPositiveCriteria,
  parseSavedSearchCreate,
  parseSavedSearchUpdate,
} from "./saved-searches";
import { startServer, stopServer } from "./test-utils";

const VALID = {
  name: "Ontario software",
  provinces: ["on"],
  cities: [" Waterloo ", "waterloo", ""],
  remoteOk: false,
  categories: ["Software"],
  keywords: ["typescript"],
  excludeWords: ["intern"],
};

describe("saved search input validation", () => {
  it("normalises provinces, trims and dedupes terms, and applies defaults", () => {
    const parsed = parseSavedSearchCreate({
      name: "  Ontario software  ",
      provinces: ["on"],
      cities: [" Waterloo ", "waterloo", ""],
      categories: ["Software"],
    });

    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data).toEqual({
      name: "Ontario software",
      provinces: ["ON"],
      cities: ["Waterloo"],
      remoteOk: false,
      categories: ["Software"],
      keywords: [],
      excludeWords: [],
      enabled: true,
    });
  });

  it("rejects an unknown province code", () => {
    const parsed = parseSavedSearchCreate({ ...VALID, provinces: ["XX"] });
    expect(parsed.success).toBe(false);
  });

  it("rejects a blank name", () => {
    const parsed = parseSavedSearchCreate({ ...VALID, name: "   " });
    expect(parsed.success).toBe(false);
  });

  it("rejects a search with no place, category, or keyword", () => {
    const parsed = parseSavedSearchCreate({
      name: "Everything",
      provinces: [],
      cities: [],
      remoteOk: false,
      categories: [],
      keywords: [],
    });
    expect(parsed.success).toBe(false);
  });

  it("accepts a remote-only search", () => {
    const parsed = parseSavedSearchCreate({
      name: "Remote",
      remoteOk: true,
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects unknown fields", () => {
    const parsed = parseSavedSearchCreate({ ...VALID, id: "forced-id" });
    expect(parsed.success).toBe(false);
  });

  it("rejects too many terms", () => {
    const keywords = Array.from({ length: 51 }, (_, i) => `k${i}`);
    expect(parseSavedSearchCreate({ ...VALID, keywords }).success).toBe(false);
  });

  it("validates update fields without requiring the others", () => {
    expect(parseSavedSearchUpdate({ enabled: false }).success).toBe(true);
    expect(parseSavedSearchUpdate({ provinces: ["ZZ"] }).success).toBe(false);
    expect(parseSavedSearchUpdate({ foo: 1 }).success).toBe(false);
  });

  it("reports whether a search has any positive criteria", () => {
    expect(
      hasPositiveCriteria({
        provinces: [],
        cities: [],
        remoteOk: false,
        categories: [],
        keywords: [],
      }),
    ).toBe(false);
    expect(
      hasPositiveCriteria({
        provinces: [],
        cities: [],
        remoteOk: true,
        categories: [],
        keywords: [],
      }),
    ).toBe(true);
  });
});

describe.sequential("Saved searches routes", () => {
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

  async function send(method: string, path: string, body?: unknown) {
    const res = await fetch(`${baseUrl}/api/saved-searches${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as any };
  }

  it("creates, lists, updates, and deletes a search", async () => {
    const created = await send("POST", "", VALID);
    expect(created.status).toBe(201);
    const id = created.json.data.id as string;
    expect(created.json.data.provinces).toEqual(["ON"]);

    const listed = await send("GET", "");
    expect(listed.json.data.searches.map((s: { id: string }) => s.id)).toEqual([
      id,
    ]);

    const updated = await send("PATCH", `/${id}`, { enabled: false });
    expect(updated.status).toBe(200);
    expect(updated.json.data.enabled).toBe(false);

    const deleted = await send("DELETE", `/${id}`);
    expect(deleted.status).toBe(200);
    expect(deleted.json.data).toEqual({ deleted: true });
  });

  it("backfills matches on create, re-matches on update, and clears on delete", async () => {
    const { createJob } = await import("@server/repositories/jobs");
    const { listMatchedJobIds } = await import(
      "@server/repositories/search-matches"
    );
    const engineer = await createJob({
      source: "manual",
      title: "Software Engineer",
      employer: "Acme",
      jobUrl: "https://example.com/jobs/engineer",
      location: "Toronto, ON",
    } as never);
    const designer = await createJob({
      source: "manual",
      title: "Product Designer",
      employer: "Acme",
      jobUrl: "https://example.com/jobs/designer",
      location: "Toronto, ON",
    } as never);

    const created = await send("POST", "", {
      name: "Engineers",
      keywords: ["engineer"],
    });
    expect(created.status).toBe(201);
    const id = created.json.data.id as string;
    expect([...(await listMatchedJobIds())]).toEqual([engineer.id]);

    const updated = await send("PATCH", `/${id}`, { keywords: ["designer"] });
    expect(updated.status).toBe(200);
    expect([...(await listMatchedJobIds())]).toEqual([designer.id]);

    await send("DELETE", `/${id}`);
    expect((await listMatchedJobIds()).size).toBe(0);
  });

  it("returns 400 for invalid create input", async () => {
    const res = await send("POST", "", { ...VALID, provinces: ["XX"] });
    expect(res.status).toBe(400);
    expect(res.json.ok).toBe(false);
  });

  it("returns 400 when an update would leave no criteria", async () => {
    const created = await send("POST", "", VALID);
    const id = created.json.data.id as string;

    const res = await send("PATCH", `/${id}`, {
      provinces: [],
      cities: [],
      categories: [],
      keywords: [],
    });
    expect(res.status).toBe(400);
  });

  it("returns 404 for a missing search", async () => {
    expect((await send("PATCH", "/missing", { enabled: true })).status).toBe(
      404,
    );
    expect((await send("DELETE", "/missing")).status).toBe(404);
  });
});
