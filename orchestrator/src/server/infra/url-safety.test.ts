import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  isBlockedIpAddress,
  ResponseTooLargeError,
  safeFetchText,
  UnsafeUrlError,
  validateOutboundUrl,
} from "./url-safety";

describe("isBlockedIpAddress", () => {
  it.each([
    "127.0.0.1",
    "127.1.2.3",
    "0.0.0.0",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "224.0.0.1",
    "255.255.255.255",
    "::1",
    "::",
    "[::1]",
    "fd00::1",
    "fc00::1",
    "fe80::1",
    "fe80::1%eth0",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:169.254.169.254",
    "64:ff9b::7f00:1",
    "ff02::1",
    "not-an-ip",
  ])("blocks %s", (ip) => {
    expect(isBlockedIpAddress(ip)).toBe(true);
  });

  it.each([
    "8.8.8.8",
    "1.1.1.1",
    "172.32.0.1",
    "93.184.216.34",
    "2606:4700:4700::1111",
  ])("allows %s", (ip) => {
    expect(isBlockedIpAddress(ip)).toBe(false);
  });
});

describe("validateOutboundUrl", () => {
  it.each([
    "file:///etc/passwd",
    "ftp://example.com/x",
    "javascript:alert(1)",
    "data:text/html,hi",
    "gopher://example.com",
    "http://user:pass@example.com/",
    "http://127.0.0.1/",
    "http://127.0.0.1:3001/api/settings",
    "http://0x7f000001/",
    "http://2130706433/",
    "http://[::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://169.254.169.254/latest/meta-data/",
    "http://10.0.0.5/",
    "http://localhost:3001/",
    "http://foo.localhost/",
    "not a url",
  ])("rejects %s", (url) => {
    expect(() => validateOutboundUrl(url)).toThrow(UnsafeUrlError);
  });

  it.each([
    "https://example.com/jobs/1",
    "http://boards.greenhouse.io/acme/jobs/1",
    "https://8.8.8.8/",
  ])("accepts %s", (url) => {
    expect(validateOutboundUrl(url).toString()).toContain(new URL(url).host);
  });
});

describe("safeFetchText", () => {
  it("refuses hostnames that resolve to private addresses", async () => {
    const lookup = ((
      _host: string,
      _opts: unknown,
      cb: (err: null, addrs: { address: string; family: number }[]) => void,
    ) => cb(null, [{ address: "127.0.0.1", family: 4 }])) as never;

    await expect(
      safeFetchText("http://rebind.example.test:9/", { lookup }),
    ).rejects.toThrow(UnsafeUrlError);
  });

  it("refuses hostnames when any resolved address is private", async () => {
    const lookup = ((
      _host: string,
      _opts: unknown,
      cb: (err: null, addrs: { address: string; family: number }[]) => void,
    ) =>
      cb(null, [
        { address: "8.8.8.8", family: 4 },
        { address: "10.0.0.1", family: 4 },
      ])) as never;

    await expect(
      safeFetchText("http://mixed.example.test:9/", { lookup }),
    ).rejects.toThrow(/disallowed/);
  });

  describe("against a local test server", () => {
    let server: Server;
    let base: string;
    // Only the loopback test server is permitted; everything else uses the
    // default policy semantics.
    const allowTestServer = (ip: string) =>
      ip === "127.0.0.1" || !isBlockedIpAddress(ip);

    beforeAll(async () => {
      server = createServer((req, res) => {
        const url = new URL(req.url ?? "/", "http://127.0.0.1");
        switch (url.pathname) {
          case "/ok":
            res.writeHead(200, { "content-type": "text/html" });
            res.end("<html><title>Job</title></html>");
            return;
          case "/gzip":
            res.writeHead(200, { "content-encoding": "gzip" });
            res.end(gzipSync(Buffer.from("compressed body")));
            return;
          case "/redirect-ok":
            res.writeHead(302, { location: "/ok" });
            res.end();
            return;
          case "/redirect-private":
            res.writeHead(302, { location: "http://10.0.0.1/admin" });
            res.end();
            return;
          case "/redirect-metadata":
            res.writeHead(301, {
              location: "http://169.254.169.254/latest/meta-data/",
            });
            res.end();
            return;
          case "/redirect-file":
            res.writeHead(307, { location: "file:///etc/passwd" });
            res.end();
            return;
          case "/loop":
            res.writeHead(302, { location: "/loop" });
            res.end();
            return;
          case "/big":
            res.writeHead(200, { "content-type": "text/plain" });
            res.end("x".repeat(10_000));
            return;
          case "/big-gzip":
            res.writeHead(200, { "content-encoding": "gzip" });
            res.end(gzipSync(Buffer.from("y".repeat(100_000))));
            return;
          default:
            res.writeHead(404);
            res.end("nope");
        }
      });
      await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", () => resolve()),
      );
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    afterAll(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    it("blocks the loopback server under the default policy", async () => {
      await expect(safeFetchText(`${base}/ok`)).rejects.toThrow(UnsafeUrlError);
    });

    it("fetches allowed URLs", async () => {
      const result = await safeFetchText(`${base}/ok`, {
        isAddressAllowed: allowTestServer,
      });
      expect(result.ok).toBe(true);
      expect(result.body).toContain("<title>Job</title>");
    });

    it("decompresses gzip bodies", async () => {
      const result = await safeFetchText(`${base}/gzip`, {
        isAddressAllowed: allowTestServer,
      });
      expect(result.body).toBe("compressed body");
    });

    it("follows safe redirects", async () => {
      const result = await safeFetchText(`${base}/redirect-ok`, {
        isAddressAllowed: allowTestServer,
      });
      expect(result.status).toBe(200);
      expect(result.url).toBe(`${base}/ok`);
    });

    it.each([
      "/redirect-private",
      "/redirect-metadata",
      "/redirect-file",
    ])("re-validates redirect targets (%s)", async (path) => {
      await expect(
        safeFetchText(`${base}${path}`, {
          isAddressAllowed: allowTestServer,
        }),
      ).rejects.toThrow(UnsafeUrlError);
    });

    it("caps the number of redirects", async () => {
      await expect(
        safeFetchText(`${base}/loop`, {
          isAddressAllowed: allowTestServer,
          maxRedirects: 3,
        }),
      ).rejects.toThrow(/Too many redirects/);
    });

    it("caps the response size", async () => {
      await expect(
        safeFetchText(`${base}/big`, {
          isAddressAllowed: allowTestServer,
          maxBytes: 1_000,
        }),
      ).rejects.toThrow(ResponseTooLargeError);
    });

    it("caps the decompressed response size", async () => {
      await expect(
        safeFetchText(`${base}/big-gzip`, {
          isAddressAllowed: allowTestServer,
          maxBytes: 1_000,
        }),
      ).rejects.toThrow(ResponseTooLargeError);
    });
  });
});
