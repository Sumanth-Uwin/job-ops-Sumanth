/**
 * Outbound URL safety helpers (SSRF protection).
 *
 * Use `safeFetchText` whenever the server fetches a URL that came from a
 * user / client request. It:
 * - only allows http/https URLs without embedded credentials
 * - rejects IP literals and DNS answers that point at loopback, private,
 *   link-local (incl. cloud metadata), CGNAT, ULA, multicast or reserved ranges
 * - validates the resolved address at connect time (pinned via a guarded DNS
 *   lookup), so DNS rebinding between "check" and "connect" is not possible
 * - follows redirects manually, re-validating every hop (bounded)
 * - caps the (decompressed) response body size
 */

import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import type { Readable } from "node:stream";
import zlib from "node:zlib";

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

export class ResponseTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`Response exceeded the maximum allowed size of ${maxBytes} bytes`);
    this.name = "ResponseTooLargeError";
  }
}

export type AddressPolicy = (ip: string) => boolean;

type BaseLookup = (
  hostname: string,
  options: { all: true; family?: number; hints?: number },
  callback: (
    err: NodeJS.ErrnoException | null,
    addresses: LookupAddress[],
  ) => void,
) => void;

const blockedRanges = new BlockList();

// IPv4
for (const [net, prefix] of [
  ["0.0.0.0", 8], // "this" network
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // CGNAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local (incl. 169.254.169.254 metadata)
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // TEST-NET-1
  ["192.88.99.0", 24], // 6to4 relay anycast
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // TEST-NET-2
  ["203.0.113.0", 24], // TEST-NET-3
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved + broadcast
] as const) {
  blockedRanges.addSubnet(net, prefix, "ipv4");
}

// IPv6. IPv4-mapped / IPv4-compatible forms (::ffff:a.b.c.d, ::a.b.c.d) are
// handled in isBlockedIpAddress: adding ::ffff:0:0/96 here would make
// BlockList treat every plain IPv4 address as blocked.
for (const [net, prefix] of [
  ["::", 128], // unspecified
  ["::1", 128], // loopback
  ["64:ff9b::", 96], // NAT64 (can reach internal IPv4)
  ["64:ff9b:1::", 48], // local-use NAT64
  ["100::", 64], // discard
  ["2001:db8::", 32], // documentation
  ["2002::", 16], // 6to4 (embeds IPv4)
  ["fc00::", 7], // unique local (ULA)
  ["fe80::", 10], // link-local
  ["fec0::", 10], // site-local (deprecated)
  ["ff00::", 8], // multicast
] as const) {
  blockedRanges.addSubnet(net, prefix, "ipv6");
}

function stripIpDecorations(ip: string): string {
  let value = ip.trim();
  if (value.startsWith("[") && value.endsWith("]")) {
    value = value.slice(1, -1);
  }
  const zoneIndex = value.indexOf("%");
  if (zoneIndex !== -1) value = value.slice(0, zoneIndex);
  return value;
}

/**
 * For IPv4-mapped (::ffff:0:0/96) and IPv4-compatible (::/96) IPv6 addresses,
 * return the embedded IPv4 address so it is checked against the IPv4 rules.
 */
function extractEmbeddedIpv4(ipv6: string): string | null {
  const lower = ipv6.toLowerCase();
  const dotted = lower.match(
    /^(?:0{0,4}:){0,5}(?:ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/,
  );
  if (dotted?.[1] && lower.startsWith("::")) return dotted[1];

  // Expand to 8 hextets to inspect hex forms like ::ffff:7f00:1.
  const [head, tail] = lower.includes("::") ? lower.split("::") : [lower, ""];
  const headParts = head ? head.split(":") : [];
  const tailParts = tail ? tail.split(":") : [];
  if (
    headParts.some((p) => p.includes(".")) ||
    tailParts.some((p) => p.includes("."))
  ) {
    return null;
  }
  const missing = 8 - headParts.length - tailParts.length;
  if (missing < 0) return null;
  const parts = [...headParts, ...Array(missing).fill("0"), ...tailParts].map(
    (p) => Number.parseInt(p || "0", 16),
  );
  if (parts.length !== 8 || parts.some((n) => Number.isNaN(n))) return null;
  const prefixZero = parts.slice(0, 5).every((n) => n === 0);
  const isMapped = prefixZero && parts[5] === 0xffff;
  const isCompatible =
    prefixZero && parts[5] === 0 && (parts[6] !== 0 || parts[7] > 1);
  if (!isMapped && !isCompatible) return null;
  return [parts[6] >> 8, parts[6] & 0xff, parts[7] >> 8, parts[7] & 0xff].join(
    ".",
  );
}

/**
 * True when the address must never be contacted by server-side fetches.
 * Unparseable input is treated as blocked.
 */
export function isBlockedIpAddress(ip: string): boolean {
  const address = stripIpDecorations(ip);
  const family = isIP(address);
  if (family === 4) return blockedRanges.check(address, "ipv4");
  if (family === 6) {
    const embedded = extractEmbeddedIpv4(address);
    if (embedded) return isBlockedIpAddress(embedded);
    return blockedRanges.check(address, "ipv6");
  }
  return true;
}

export const defaultAddressPolicy: AddressPolicy = (ip) =>
  !isBlockedIpAddress(ip);

/**
 * Parse and validate a user-supplied URL for outbound fetching.
 * Hostnames are validated later, at connect time, by the guarded lookup.
 */
export function validateOutboundUrl(
  input: string | URL,
  isAddressAllowed: AddressPolicy = defaultAddressPolicy,
): URL {
  let url: URL;
  try {
    url = new URL(input.toString());
  } catch {
    throw new UnsafeUrlError("Invalid URL");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UnsafeUrlError("Only http and https URLs are allowed");
  }
  if (url.username || url.password) {
    throw new UnsafeUrlError("URLs with embedded credentials are not allowed");
  }

  const hostname = stripIpDecorations(url.hostname).toLowerCase();
  if (!hostname) {
    throw new UnsafeUrlError("URL must include a hostname");
  }
  if (isIP(hostname) !== 0) {
    if (!isAddressAllowed(hostname)) {
      throw new UnsafeUrlError("URL points to a disallowed network address");
    }
  } else if (hostname === "localhost" || hostname.endsWith(".localhost")) {
    throw new UnsafeUrlError("URL points to a disallowed network address");
  }

  return url;
}

/**
 * Build a `lookup` function for http(s).request that refuses to connect when
 * any resolved address is disallowed.
 */
export function createGuardedLookup(
  isAddressAllowed: AddressPolicy = defaultAddressPolicy,
  baseLookup: BaseLookup = dnsLookup as unknown as BaseLookup,
): LookupFunction {
  const guarded = (
    hostname: string,
    options: { all?: boolean; family?: number; hints?: number },
    callback: (...args: unknown[]) => void,
  ) => {
    baseLookup(
      hostname,
      { family: options?.family, hints: options?.hints, all: true },
      (err, addresses) => {
        if (err) {
          callback(err);
          return;
        }
        if (!addresses || addresses.length === 0) {
          callback(new UnsafeUrlError(`Could not resolve host ${hostname}`));
          return;
        }
        if (addresses.some((entry) => !isAddressAllowed(entry.address))) {
          callback(
            new UnsafeUrlError(
              `Host ${hostname} resolves to a disallowed network address`,
            ),
          );
          return;
        }
        if (options?.all) {
          callback(null, addresses);
          return;
        }
        callback(null, addresses[0].address, addresses[0].family);
      },
    );
  };
  return guarded as unknown as LookupFunction;
}

export interface SafeFetchOptions {
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** Maximum number of redirects to follow (default 5). */
  maxRedirects?: number;
  /** Maximum decompressed body size in bytes (default 5 MiB). */
  maxBytes?: number;
  /** Override the address policy (tests only). */
  isAddressAllowed?: AddressPolicy;
  /** Override DNS resolution (tests only). */
  lookup?: BaseLookup;
}

export interface SafeFetchResult {
  url: string;
  status: number;
  statusText: string;
  ok: boolean;
  headers: http.IncomingHttpHeaders;
  body: string;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
const DEFAULT_MAX_REDIRECTS = 5;

function requestOnce(
  url: URL,
  options: SafeFetchOptions,
  lookup: LookupFunction,
): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    const client = url.protocol === "https:" ? https : http;
    const req = client.request(
      url,
      {
        method: "GET",
        headers: {
          ...(options.headers ?? {}),
          "Accept-Encoding": "gzip, deflate, br",
        },
        lookup,
        agent: false,
        signal: options.signal,
      },
      resolve,
    );
    req.on("error", reject);
    req.end();
  });
}

function readBodyWithLimit(
  res: http.IncomingMessage,
  maxBytes: number,
): Promise<string> {
  const declaredLength = Number(res.headers["content-length"]);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    res.destroy();
    return Promise.reject(new ResponseTooLargeError(maxBytes));
  }

  const encoding = String(res.headers["content-encoding"] ?? "")
    .trim()
    .toLowerCase();
  let stream: Readable = res;
  if (encoding === "gzip" || encoding === "x-gzip") {
    stream = res.pipe(zlib.createGunzip());
  } else if (encoding === "deflate") {
    stream = res.pipe(zlib.createInflate());
  } else if (encoding === "br") {
    stream = res.pipe(zlib.createBrotliDecompress());
  }

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    const finish = (error: Error | null, value?: string) => {
      if (settled) return;
      settled = true;
      if (error) {
        res.destroy();
        if (stream !== res) stream.destroy();
        reject(error);
      } else {
        resolve(value ?? "");
      }
    };

    stream.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        finish(new ResponseTooLargeError(maxBytes));
        return;
      }
      chunks.push(chunk);
    });
    stream.on("end", () =>
      finish(null, new TextDecoder("utf-8").decode(Buffer.concat(chunks))),
    );
    stream.on("error", (error) => finish(error));
    if (stream !== res) res.on("error", (error) => finish(error));
  });
}

/**
 * Fetch a user-supplied URL as text with SSRF protections applied on every hop.
 */
export async function safeFetchText(
  input: string | URL,
  options: SafeFetchOptions = {},
): Promise<SafeFetchResult> {
  const isAddressAllowed = options.isAddressAllowed ?? defaultAddressPolicy;
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const lookup = createGuardedLookup(isAddressAllowed, options.lookup);

  let current = validateOutboundUrl(input, isAddressAllowed);

  for (let hop = 0; ; hop++) {
    const res = await requestOnce(current, options, lookup);
    const status = res.statusCode ?? 0;
    const location = res.headers.location;

    if (REDIRECT_STATUSES.has(status) && location) {
      res.resume();
      if (hop >= maxRedirects) {
        throw new UnsafeUrlError(`Too many redirects (max ${maxRedirects})`);
      }
      current = validateOutboundUrl(
        new URL(location, current),
        isAddressAllowed,
      );
      continue;
    }

    const body = await readBodyWithLimit(res, maxBytes);
    return {
      url: current.toString(),
      status,
      statusText: res.statusMessage ?? "",
      ok: status >= 200 && status < 300,
      headers: res.headers,
      body,
    };
  }
}
