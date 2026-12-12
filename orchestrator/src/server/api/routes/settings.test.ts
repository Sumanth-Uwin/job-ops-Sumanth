import type { Server } from "node:http";
import { getDefaultPromptTemplate } from "@shared/prompt-template-definitions.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startServer, stopServer } from "./test-utils";

describe.sequential("Settings API routes", () => {
  let server: Server;
  let baseUrl: string;
  let closeDb: () => void;
  let tempDir: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    ({ server, baseUrl, closeDb, tempDir } = await startServer({
      env: {
        LLM_API_KEY: "secret-key",
      },
    }));
  });

  afterEach(async () => {
    await stopServer({ server, closeDb, tempDir });
  });

  it("returns settings with defaults", async () => {
    const res = await fetch(`${baseUrl}/api/settings`);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.data.model.default).toBe("test-model");
    expect(Array.isArray(body.data.searchTerms.value)).toBe(true);
    expect(body.data.pdfRenderer.value).toBe("latex");
    expect(body.data.pdfRenderer.default).toBe("latex");
    expect(body.data.llmApiKeyHint).toBe("****");
    expect(body.data.basicAuthActive).toBe(false);
    expect(body.data.ghostwriterSystemPromptTemplate.value).toBe(
      getDefaultPromptTemplate("ghostwriterSystemPromptTemplate"),
    );
    expect(body.data.tailoringPromptTemplate.value).toBe(
      getDefaultPromptTemplate("tailoringPromptTemplate"),
    );
    expect(body.data.scoringPromptTemplate.value).toBe(
      getDefaultPromptTemplate("scoringPromptTemplate"),
    );
  });

  it("normalizes hyphenated openai-compatible env defaults", async () => {
    const hyphenated = await startServer({
      env: {
        LLM_API_KEY: "secret-key",
        LLM_PROVIDER: "openai-compatible",
      },
    });

    try {
      const res = await fetch(`${hyphenated.baseUrl}/api/settings`);
      const body = await res.json();

      expect(body.ok).toBe(true);
      expect(body.data.llmProvider.default).toBe("openai_compatible");
      expect(body.data.llmProvider.value).toBe("openai_compatible");
      expect(body.data.llmBaseUrl.default).toBe("https://api.openai.com");
    } finally {
      await stopServer(hyphenated);
    }
  });

  it("uses the provider default model when MODEL is unset", async () => {
    const openAiDefaults = await startServer({
      env: {
        MODEL: undefined,
        LLM_API_KEY: "secret-key",
        LLM_PROVIDER: "openai",
      },
    });

    try {
      const res = await fetch(`${openAiDefaults.baseUrl}/api/settings`);
      const body = await res.json();

      expect(body.ok).toBe(true);
      expect(body.data.model.default).toBe("gpt-5.4-mini");
      expect(body.data.model.value).toBe("gpt-5.4-mini");
    } finally {
      await stopServer(openAiDefaults);
    }
  });

  it("updates the effective default model when llmProvider changes", async () => {
    const providerAware = await startServer({
      env: {
        MODEL: undefined,
        LLM_API_KEY: "secret-key",
      },
    });

    try {
      const patchRes = await fetch(`${providerAware.baseUrl}/api/settings`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          llmProvider: "openai",
        }),
      });
      const patchBody = await patchRes.json();

      expect(patchRes.status).toBe(200);
      expect(patchBody.ok).toBe(true);
      expect(patchBody.data.llmProvider.value).toBe("openai");
      expect(patchBody.data.model.default).toBe("gpt-5.4-mini");
      expect(patchBody.data.model.value).toBe("gpt-5.4-mini");
    } finally {
      await stopServer(providerAware);
    }
  });

  it("ignores incompatible model overrides when the provider changes", async () => {
    const providerAware = await startServer({
      env: {
        MODEL: undefined,
        LLM_API_KEY: "secret-key",
      },
    });

    try {
      const patchRes = await fetch(`${providerAware.baseUrl}/api/settings`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          llmProvider: "openai",
          modelTailoring: "google/gemini-3-flash-preview",
        }),
      });
      const patchBody = await patchRes.json();

      expect(patchRes.status).toBe(200);
      expect(patchBody.ok).toBe(true);
      expect(patchBody.data.model.default).toBe("gpt-5.4-mini");
      expect(patchBody.data.modelTailoring.value).toBe("gpt-5.4-mini");
      expect(patchBody.data.modelTailoring.override).toBeNull();
    } finally {
      await stopServer(providerAware);
    }
  });

  it("rejects invalid settings updates and persists overrides", async () => {
    const badPatch = await fetch(`${baseUrl}/api/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jobspyResultsWanted: 9999 }),
    });
    expect(badPatch.status).toBe(400);

    const patchRes = await fetch(`${baseUrl}/api/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        pdfRenderer: "latex",
        searchTerms: ["engineer"],
        llmApiKey: "updated-secret",
        ghostwriterSystemPromptTemplate: "Custom Ghostwriter {{tone}}",
      }),
    });
    const patchBody = await patchRes.json();
    expect(patchBody.ok).toBe(true);
    expect(patchBody.data.pdfRenderer.value).toBe("latex");
    expect(patchBody.data.pdfRenderer.override).toBe("latex");
    expect(patchBody.data.searchTerms.value).toEqual(["engineer"]);
    expect(patchBody.data.searchTerms.override).toEqual(["engineer"]);
    expect(patchBody.data.llmApiKeyHint).toBe("****");
    expect(patchBody.data.ghostwriterSystemPromptTemplate.override).toBe(
      "Custom Ghostwriter {{tone}}",
    );
  });

  it("validates basic auth requirements", async () => {
    const res = await fetch(`${baseUrl}/api/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        enableBasicAuth: true,
        basicAuthUser: "",
      }),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.error.message).toContain("Username is required");
  });

  it("handles salary penalty settings with validation", async () => {
    // Get initial settings
    const initialRes = await fetch(`${baseUrl}/api/settings`);
    const initialBody = await initialRes.json();
    expect(initialBody.ok).toBe(true);
    expect(initialBody.data.penalizeMissingSalary.value).toBe(false);
    expect(initialBody.data.missingSalaryPenalty.value).toBe(10);

    // Test invalid penalty values
    const invalidRes = await fetch(`${baseUrl}/api/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ missingSalaryPenalty: 150 }),
    });
    expect(invalidRes.status).toBe(400);

    const negativeRes = await fetch(`${baseUrl}/api/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ missingSalaryPenalty: -10 }),
    });
    expect(negativeRes.status).toBe(400);

    // Test valid settings update
    const validRes = await fetch(`${baseUrl}/api/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        penalizeMissingSalary: true,
        missingSalaryPenalty: 20,
      }),
    });
    const validBody = await validRes.json();
    expect(validBody.ok).toBe(true);
    expect(validBody.data.penalizeMissingSalary.value).toBe(true);
    expect(validBody.data.penalizeMissingSalary.override).toBe(true);
    expect(validBody.data.missingSalaryPenalty.value).toBe(20);
    expect(validBody.data.missingSalaryPenalty.override).toBe(20);

    // Verify persistence
    const getRes = await fetch(`${baseUrl}/api/settings`);
    const getBody = await getRes.json();
    expect(getBody.ok).toBe(true);
    expect(getBody.data.penalizeMissingSalary.value).toBe(true);
    expect(getBody.data.missingSalaryPenalty.value).toBe(20);
  });

  it("masks secret hints, revealing at most the last 4 chars of long secrets", async () => {
    const longKey = await startServer({
      env: { LLM_API_KEY: "sk-live-abcdefghijklmnop-WXYZ" },
    });
    try {
      const res = await fetch(`${longKey.baseUrl}/api/settings`);
      const body = await res.json();
      expect(body.data.llmApiKeyHint).toBe("****WXYZ");
      expect(JSON.stringify(body)).not.toContain("sk-live");
    } finally {
      await stopServer(longKey);
    }
  });

  describe("POST /api/settings/llm-models key handling", () => {
    const STORED_KEY = "stored-secret-key-123456";
    let llm: Awaited<ReturnType<typeof startServer>>;
    let outbound: { url: string; authorization: string | null }[];

    beforeEach(async () => {
      llm = await startServer({
        env: {
          LLM_PROVIDER: "openai_compatible",
          LLM_BASE_URL: "https://llm.stored.example",
          LLM_API_KEY: STORED_KEY,
        },
      });
      outbound = [];
      const realFetch = global.fetch;
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input instanceof Request ? input.url : input);
          if (url.startsWith(llm.baseUrl)) return realFetch(input, init);
          const headers = new Headers(init?.headers);
          outbound.push({ url, authorization: headers.get("authorization") });
          return new Response(JSON.stringify({ data: [{ id: "m1" }] }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }),
      );
    });

    afterEach(async () => {
      await stopServer(llm);
    });

    const post = (body: Record<string, unknown>) =>
      fetch(`${llm.baseUrl}/api/settings/llm-models`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

    // openai_compatible model discovery makes no network call, but it fails
    // with "API key is missing" when no key is available — which proves
    // whether the stored key was handed to the overridden endpoint.
    it("uses the stored key with the stored base URL", async () => {
      const res = await post({ provider: "openai_compatible" });
      expect(res.status).toBe(200);

      const sameBase = await post({
        provider: "openai_compatible",
        baseUrl: "https://llm.stored.example/",
      });
      expect(sameBase.status).toBe(200);
    });

    it("does not use the stored key for an overridden base URL", async () => {
      const res = await post({
        provider: "openai_compatible",
        baseUrl: "https://attacker.example",
      });
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error.message).toMatch(/api key is missing/i);
    });

    it("never sends the stored key to an overridden ollama base URL", async () => {
      await post({ provider: "ollama", baseUrl: "https://attacker.example" });
      expect(outbound.length).toBeGreaterThan(0);
      for (const call of outbound) {
        expect(call.url).toContain("attacker.example");
        expect(call.authorization ?? "").not.toContain(STORED_KEY);
      }
    });

    it("accepts a request-supplied key with an overridden base URL", async () => {
      const res = await post({
        provider: "openai_compatible",
        baseUrl: "https://other.example",
        apiKey: "request-key",
      });
      expect(res.status).toBe(200);
    });

    it("rejects non-http base URLs", async () => {
      const res = await post({
        provider: "openai_compatible",
        baseUrl: "file:///etc/passwd",
        apiKey: "k",
      });
      expect(res.status).toBe(400);
      expect(outbound).toHaveLength(0);
    });
  });
});
