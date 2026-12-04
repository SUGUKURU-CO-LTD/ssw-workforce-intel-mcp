/**
 * Per-IP Token-Bucket Rate Limiter for Mode 2 Natural-Language SSE Endpoint (`/api/agent/a2ui`).
 *
 * Policy:
 * - Capacity: 12 requests per 60 seconds per client IP (`12 req / 60s`)
 * - Returns HTTP `429` + `Retry-After` seconds (strictly NO CAPTCHAs!)
 */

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

const bucketStore = new Map<string, TokenBucketEntry>();

export function resetAgentRateLimitStore(): void {
  bucketStore.clear();
}

export function extractClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  return "127.0.0.1";
}

export function checkAgentTokenBucket(
  ip: string,
  nowMs = Date.now(),
  maxTokens = DEFAULT_MAX_TOKENS,
  windowMs = DEFAULT_WINDOW_MS,
): RateLimitDecision {
  const refillRatePerMs = maxTokens / windowMs;
  const existing = bucketStore.get(ip);

  let tokens = maxTokens;
  let lastRefillMs = nowMs;

  if (existing) {
    const elapsed = Math.max(0, nowMs - existing.lastRefillMs);
    tokens = Math.min(maxTokens, existing.tokens + elapsed * refillRatePerMs);
    lastRefillMs = nowMs;
  }

  if (tokens < 1) {
    bucketStore.set(ip, { tokens, lastRefillMs });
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
  bucketStore.set(ip, { tokens: nextTokens, lastRefillMs });

  // Evict stale entries when map grows large
  if (bucketStore.size > 2_000) {
    const cutoff = nowMs - windowMs * 2;
    for (const [key, val] of bucketStore.entries()) {
      if (val.lastRefillMs < cutoff) {
        bucketStore.delete(key);
      }
    }
  }

  return {
    allowed: true,
    limit: maxTokens,
    remaining: Math.floor(nextTokens),
    retryAfterSec: 0,
  };
}
