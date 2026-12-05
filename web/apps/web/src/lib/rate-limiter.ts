/**
 * Per-IP Token-Bucket Rate Limiter, Bounded Body Reader, and Allowlisted CORS Helpers
 * for `@sugukuru/agentic-web` BFF routes.
 *
 * Policies:
 * - Mode 2 SSE (`/api/agent/a2ui`): `12 req / 60s` per client IP -> `429` + `Retry-After` (NO CAPTCHAs)
 * - Mode 1 A2UI (`/api/a2ui/surface`, `/api/a2ui/action`): `120 req / 60s` per client IP (slider-safe)
 * - Zone 1 Leads (`/api/leads`): `20 req / 60s` per client IP
 * - Hard FIFO bucket cap (`MAX_BUCKETS = 2000`) enforced regardless of allow/deny to prevent O(N^2) / memory DoS
 * - Rightmost untrusted proxy hop IP extraction (`TRUST_PROXY_HOPS`, default `1`) validated via `net.isIP`
 */

import { isIP } from "node:net";

export interface TokenBucketEntry {
  tokens: number;
  lastRefillMs: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSec: number;
}

const DEFAULT_MAX_TOKENS = 12;
const DEFAULT_WINDOW_MS = 60_000;
export const MAX_BUCKETS = 2_000;
export const MAX_BFF_BODY_BYTES = 32_768;

const bucketStore = new Map<string, TokenBucketEntry>();

export function resetAgentRateLimitStore(): void {
  bucketStore.clear();
}

export function getRateLimitBucketCount(): number {
  return bucketStore.size;
}

function getTrustProxyHops(): number {
  const raw = process.env.TRUST_PROXY_HOPS;
  if (!raw) return 1;
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 1;
  return Math.min(10, parsed);
}

function normalizeCandidateIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let candidate = raw.trim();
  if (!candidate) return null;
  // Strip IPv6 brackets and optional port (e.g. "[::1]:443" -> "::1", "203.0.113.1:8080" -> "203.0.113.1")
  if (candidate.startsWith("[")) {
    const closeIdx = candidate.indexOf("]");
    if (closeIdx > 1) {
      candidate = candidate.slice(1, closeIdx);
    }
  } else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(candidate)) {
    candidate = candidate.slice(0, candidate.lastIndexOf(":"));
  }
  return isIP(candidate) !== 0 ? candidate : null;
}

/**
 * Extracts the client IP from the rightmost untrusted proxy hop in `x-forwarded-for`
 * (controlled by `TRUST_PROXY_HOPS`, default `1` for Cloud Run GFE / reverse proxy),
 * preventing leftmost XFF spoofing. Falls back to validated `x-real-ip` / `cf-connecting-ip`.
 */
export function extractClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const validHops = forwarded
      .split(",")
      .map((part) => normalizeCandidateIp(part))
      .filter((ip): ip is string => ip !== null);
    if (validHops.length > 0) {
      const hops = getTrustProxyHops();
      const idx = Math.max(0, validHops.length - hops);
      return validHops[idx]!;
    }
  }
  const realIp = normalizeCandidateIp(request.headers.get("x-real-ip"));
  if (realIp) return realIp;
  const cfIp = normalizeCandidateIp(request.headers.get("cf-connecting-ip"));
  if (cfIp) return cfIp;
  return "127.0.0.1";
}

function upsertBoundedBucket(key: string, entry: TokenBucketEntry): void {
  if (bucketStore.has(key)) {
    bucketStore.delete(key);
  }
  bucketStore.set(key, entry);
  while (bucketStore.size > MAX_BUCKETS) {
    const oldestKey = bucketStore.keys().next().value;
    if (oldestKey === undefined) break;
    bucketStore.delete(oldestKey);
  }
}

export function checkRouteRateLimit(
  routeKey: string,
  ip: string,
  options?: {
    nowMs?: number;
    maxTokens?: number;
    windowMs?: number;
  },
): RateLimitDecision {
  const nowMs = options?.nowMs ?? Date.now();
  const maxTokens = options?.maxTokens ?? DEFAULT_MAX_TOKENS;
  const windowMs = options?.windowMs ?? DEFAULT_WINDOW_MS;
  const storeKey = `${routeKey}:${ip}`;
  const refillRatePerMs = maxTokens / windowMs;
  const existing = bucketStore.get(storeKey);

  let tokens = maxTokens;
  let lastRefillMs = nowMs;

  if (existing) {
    const elapsed = Math.max(0, nowMs - existing.lastRefillMs);
    tokens = Math.min(maxTokens, existing.tokens + elapsed * refillRatePerMs);
    lastRefillMs = nowMs;
  }

  if (tokens < 1) {
    upsertBoundedBucket(storeKey, { tokens, lastRefillMs });
    const deficit = 1 - tokens;
    const waitMs = Math.ceil(deficit / refillRatePerMs);
    const retryAfterSec = Math.max(1, Math.min(60, Math.ceil(waitMs / 1000)));
    return {
      allowed: false,
      limit: maxTokens,
      remaining: 0,
      retryAfterSec,
    };
  }

  const nextTokens = tokens - 1;
  upsertBoundedBucket(storeKey, { tokens: nextTokens, lastRefillMs });

  return {
    allowed: true,
    limit: maxTokens,
    remaining: Math.floor(nextTokens),
    retryAfterSec: 0,
  };
}

export function checkAgentTokenBucket(
  ip: string,
  nowMs = Date.now(),
  maxTokens = DEFAULT_MAX_TOKENS,
  windowMs = DEFAULT_WINDOW_MS,
): RateLimitDecision {
  return checkRouteRateLimit("agent", ip, { nowMs, maxTokens, windowMs });
}

export type ReadLimitedJsonResult =
  | { ok: true; data: unknown; rawText: string }
  | { ok: false; status: 400 | 413; error: string; message: string };

/**
 * Reads and parses a JSON request body while strictly enforcing a byte-size limit
 * (`32 KB` by default -> HTTP `413 Payload Too Large`).
 */
export async function readLimitedJsonBody(
  request: Request,
  maxBytes: number = MAX_BFF_BODY_BYTES,
): Promise<ReadLimitedJsonResult> {
  const contentLengthRaw = request.headers.get("content-length");
  if (contentLengthRaw) {
    const declaredLen = Number.parseInt(contentLengthRaw.trim(), 10);
    if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
      return {
        ok: false,
        status: 413,
        error: "payload_too_large",
        message: `Request payload exceeds ${Math.round(maxBytes / 1024)}KB limit.`,
      };
    }
  }

  let rawText = "";
  try {
    if (request.body && typeof request.body.getReader === "function") {
      const reader = request.body.getReader();
      const chunks: Uint8Array[] = [];
      let totalBytes = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => undefined);
            return {
              ok: false,
              status: 413,
              error: "payload_too_large",
              message: `Request payload exceeds ${Math.round(maxBytes / 1024)}KB limit.`,
            };
          }
          chunks.push(value);
        }
      }

      const merged = new Uint8Array(totalBytes);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      rawText = new TextDecoder().decode(merged);
    } else {
      rawText = await request.text();
      if (new TextEncoder().encode(rawText).byteLength > maxBytes) {
        return {
          ok: false,
          status: 413,
          error: "payload_too_large",
          message: `Request payload exceeds ${Math.round(maxBytes / 1024)}KB limit.`,
        };
      }
    }
  } catch {
    return {
      ok: false,
      status: 400,
      error: "invalid_body",
      message: "Unable to read request body.",
    };
  }

  try {
    const data = JSON.parse(rawText) as unknown;
    return { ok: true, data, rawText };
  } catch {
    return {
      ok: false,
      status: 400,
      error: "invalid_json",
      message: "Request body must be valid JSON.",
    };
  }
}

const DEFAULT_ALLOWED_EXACT_ORIGINS = new Set([
  "https://sugu-kuru.co.jp",
  "https://www.sugu-kuru.co.jp",
]);

function isOriginAllowed(origin: string): boolean {
  const configured = (process.env.WORKFORCE_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);

  if (configured.includes("*")) return true;
  if (configured.includes(origin)) return true;
  if (DEFAULT_ALLOWED_EXACT_ORIGINS.has(origin)) return true;

  try {
    const parsed = new URL(origin);
    if (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return true;
    }
    if (parsed.protocol === "https:" && parsed.hostname.endsWith(".sugu-kuru.co.jp")) {
      return true;
    }
  } catch {
    return false;
  }

  return false;
}

/**
 * Builds allowlisted CORS response headers for BFF A2UI endpoints.
 * Never reflects untrusted arbitrary origins.
 */
export function buildBffCorsHeaders(
  request: Request,
  allowedMethods = "POST, OPTIONS",
): Record<string, string> {
  const origin = request.headers.get("origin")?.trim();
  const headers: Record<string, string> = {
    Vary: "Origin",
  };

  if (origin && isOriginAllowed(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Methods"] = allowedMethods;
    headers["Access-Control-Allow-Headers"] = "Content-Type, Accept, Authorization";
    headers["Access-Control-Max-Age"] = "600";
  }

  return headers;
}

/**
 * Handles CORS preflight `OPTIONS` requests with strict origin allowlisting.
 */
export function handleBffCorsPreflight(
  request: Request,
  allowedMethods = "POST, OPTIONS",
): Response {
  const origin = request.headers.get("origin")?.trim();
  const corsHeaders = buildBffCorsHeaders(request, allowedMethods);
  if (origin && !corsHeaders["Access-Control-Allow-Origin"]) {
    return new Response(null, {
      status: 403,
      headers: {
        ...corsHeaders,
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  return new Response(null, {
    status: 204,
    headers: {
      ...corsHeaders,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
