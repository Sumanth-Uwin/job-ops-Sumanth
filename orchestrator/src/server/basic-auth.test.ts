import type { NextFunction, Request, Response } from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createBasicAuthGuard } from "./app";

const originalEnv = { ...process.env };

function buildAuthHeader(user: string, pass: string): string {
  const token = Buffer.from(`${user}:${pass}`).toString("base64");
  return `Basic ${token}`;
}

function createMockRequest(input: {
  method: string;
  path: string;
  authorization?: string;
}): Request {
  return {
    method: input.method,
    path: input.path,
    headers: input.authorization ? { authorization: input.authorization } : {},
  } as Request;
}

function createMockResponse(): Response & {
  statusCode: number;
  jsonBody: unknown;
} {
  return {
    statusCode: 200,
    jsonBody: null,
    getHeader: vi.fn(() => undefined),
    setHeader: vi.fn(),
    status: vi.fn(function status(
      this: Response & { statusCode: number },
      code: number,
    ) {
      this.statusCode = code;
      return this;
    }),
    json: vi.fn(function json(
      this: Response & { jsonBody: unknown },
      body: unknown,
    ) {
      this.jsonBody = body;
      return this;
    }),
  } as unknown as Response & { statusCode: number; jsonBody: unknown };
}

describe.sequential("Basic Auth read-only enforcement", () => {
  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("allows non-API GETs without auth when Basic Auth is enabled", () => {
    process.env.BASIC_AUTH_USER = "user";
    process.env.BASIC_AUTH_PASSWORD = "pass";

    const { middleware } = createBasicAuthGuard();
    const req = createMockRequest({ method: "GET", path: "/health" });
    const res = createMockResponse();
    const next = vi.fn() as NextFunction;

    middleware(req, res, next);

    expect(next).toHaveBeenCalledOnce();
    expect(res.status).not.toHaveBeenCalled();
  });

  it("blocks GET /api/* without auth when Basic Auth is enabled", () => {
    process.env.BASIC_AUTH_USER = "user";
    process.env.BASIC_AUTH_PASSWORD = "pass";

    const { middleware } = createBasicAuthGuard();
    const req = createMockRequest({ method: "GET", path: "/api/jobs" });
    const res = createMockResponse();
    const next = vi.fn() as NextFunction;

    middleware(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
  });

  it("allows OPTIONS preflight without auth even for API routes", () => {
    process.env.BASIC_AUTH_USER = "user";
    process.env.BASIC_AUTH_PASSWORD = "pass";

    const { middleware } = createBasicAuthGuard();
    const req = createMockRequest({ method: "OPTIONS", path: "/api/jobs" });
    const res = createMockResponse();
    const next = vi.fn() as NextFunction;

    middleware(req, res, next);

    expect(next).toHaveBeenCalledOnce();
    expect(res.status).not.toHaveBeenCalled();
  });

  it("blocks POST/PATCH/DELETE without auth when Basic Auth is enabled", () => {
    process.env.BASIC_AUTH_USER = "user";
    process.env.BASIC_AUTH_PASSWORD = "pass";

    const { middleware } = createBasicAuthGuard();

    for (const request of [
      createMockRequest({ method: "POST", path: "/api/jobs/actions" }),
      createMockRequest({ method: "PATCH", path: "/api/jobs/123" }),
      createMockRequest({ method: "DELETE", path: "/api/jobs/status/skipped" }),
    ]) {
      const res = createMockResponse();
      const next = vi.fn() as NextFunction;

      middleware(request, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(res.statusCode).toBe(401);
      expect(res.jsonBody).toMatchObject({
        ok: false,
        error: {
          code: "UNAUTHORIZED",
          message: "Authentication required",
        },
      });
    }
  });

  it("allows API GETs with valid Basic Auth when enabled", () => {
    process.env.BASIC_AUTH_USER = "user";
    process.env.BASIC_AUTH_PASSWORD = "pass";

    const { middleware } = createBasicAuthGuard();
    const req = createMockRequest({
      method: "GET",
      path: "/api/jobs",
      authorization: buildAuthHeader("user", "pass"),
    });
    const res = createMockResponse();
    const next = vi.fn() as NextFunction;

    middleware(req, res, next);

    expect(next).toHaveBeenCalledOnce();
    expect(res.status).not.toHaveBeenCalled();
  });

  it("does not require auth when Basic Auth is disabled", () => {
    delete process.env.BASIC_AUTH_USER;
    delete process.env.BASIC_AUTH_PASSWORD;

    const { middleware } = createBasicAuthGuard();
    const req = createMockRequest({
      method: "POST",
      path: "/api/jobs/actions",
    });
    const res = createMockResponse();
    const next = vi.fn() as NextFunction;

    middleware(req, res, next);

    expect(next).toHaveBeenCalledOnce();
    expect(res.status).not.toHaveBeenCalled();
  });
  it("requires auth for /pdfs and asks the browser to prompt", () => {
    process.env.BASIC_AUTH_USER = "user";
    process.env.BASIC_AUTH_PASSWORD = "pass";

    const { middleware } = createBasicAuthGuard();
    const req = createMockRequest({
      method: "GET",
      path: "/pdfs/resume_job-1.pdf",
    });
    const res = createMockResponse();
    const next = vi.fn() as NextFunction;

    middleware(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
    expect(res.setHeader).toHaveBeenCalledWith(
      "WWW-Authenticate",
      expect.stringContaining("Basic"),
    );

    const authedReq = createMockRequest({
      method: "GET",
      path: "/pdfs/resume_job-1.pdf",
      authorization: buildAuthHeader("user", "pass"),
    });
    const authedNext = vi.fn() as NextFunction;
    middleware(authedReq, createMockResponse(), authedNext);
    expect(authedNext).toHaveBeenCalledOnce();
  });

  it("rejects wrong credentials", () => {
    process.env.BASIC_AUTH_USER = "user";
    process.env.BASIC_AUTH_PASSWORD = "pass";

    const { middleware } = createBasicAuthGuard();
    for (const authorization of [
      buildAuthHeader("user", "pas"),
      buildAuthHeader("user", "pass2"),
      buildAuthHeader("usr", "pass"),
      buildAuthHeader("", ""),
      "Basic !!!",
      "Bearer pass",
    ]) {
      const res = createMockResponse();
      const next = vi.fn() as NextFunction;
      middleware(
        createMockRequest({ method: "GET", path: "/api/jobs", authorization }),
        res,
        next,
      );
      expect(next).not.toHaveBeenCalled();
      expect(res.statusCode).toBe(401);
    }
  });

  it("exempts the webhook trigger (it has its own bearer secret)", () => {
    process.env.BASIC_AUTH_USER = "user";
    process.env.BASIC_AUTH_PASSWORD = "pass";

    const { middleware } = createBasicAuthGuard();
    const req = createMockRequest({
      method: "POST",
      path: "/api/webhook/trigger",
    });
    const res = createMockResponse();
    const next = vi.fn() as NextFunction;

    middleware(req, res, next);

    expect(next).toHaveBeenCalledOnce();
  });
});
