import { createHash, timingSafeEqual } from "node:crypto";
import type { Context } from "hono";

/**
 * 既定で許可する CORS オリジン一覧。
 * Default allowed CORS origins (AI hosts + Sugukuru web portals).
 * Daftar origin CORS yang diizinkan secara default.
 */
export const DEFAULT_ALLOWED_ORIGINS = [
  "https://claude.ai",
  "https://claude.com",
  "https://chatgpt.com",
  "https://chat.openai.com",
  "https://platform.openai.com",
  "https://gemini.google.com",
  "https://sugu-kuru.co.jp",
  "https://portal.sugu-kuru.co.jp",
] as const;

export const CORS_ALLOW_METHODS = "GET, POST, DELETE, OPTIONS";
export const CORS_ALLOW_HEADERS =
  "Content-Type, Accept, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID";
export const CORS_EXPOSE_HEADERS = "Mcp-Session-Id";
export const CORS_MAX_AGE = "86400";

const LOCAL_ORIGIN_REGEX = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
const DEFAULT_RATE_LIMIT_MAX = 120;
const MAX_TRACKED_IPS = 10_000;

const ipRequestTimestamps = new Map<string, number[]>();

/**
 * 環境変数 ALLOWED_ORIGINS と既定値を統合した許可オリジン一覧を返す。
 * Returns the merged list of allowed origins from defaults and ALLOWED_ORIGINS env var.
 */
export function getConfiguredAllowedOrigins(): string[] {
  const fromEnv = (process.env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return [
    ...new Set([
      ...DEFAULT_ALLOWED_ORIGINS,
      "http://localhost",
      "http://127.0.0.1",
      "https://localhost",
      "https://127.0.0.1",
      ...fromEnv,
    ]),
  ];
}

/**
 * リクエストの Origin ヘッダーが許可リストまたはローカル開発オリジンに一致するか判定する。
 * Checks whether the given Origin header is permitted.
 */
export function isAllowedOrigin(origin: string): boolean {
  if (LOCAL_ORIGIN_REGEX.test(origin)) return true;
  return getConfiguredAllowedOrigins().includes(origin);
}

/**
 * リクエストヘッダーからクライアント IP を抽出する。
 * Extracts the client IP address from X-Forwarded-For or X-Real-IP headers.
 */
export function getClientIp(c: Context): string {
  const xff = c.req.header("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  return c.req.header("x-real-ip")?.trim() || "unknown";
}

/**
 * IP 単位のスライディングウィンドウ・レート制限を判定する。
 * Evaluates per-IP sliding-window rate limits (configurable via MCP_RATE_LIMIT_MAX / MCP_RATE_LIMIT_WINDOW_MS).
 */
export function checkRateLimit(ip: string): { allowed: boolean; retryAfterSec?: number } {
  const maxRaw = process.env.MCP_RATE_LIMIT_MAX;
  const windowRaw = process.env.MCP_RATE_LIMIT_WINDOW_MS;
  const maxRequests = maxRaw !== undefined ? Number.parseInt(maxRaw, 10) : DEFAULT_RATE_LIMIT_MAX;
  const windowMs =
    windowRaw !== undefined ? Number.parseInt(windowRaw, 10) : DEFAULT_RATE_LIMIT_WINDOW_MS;

  if (
    !Number.isFinite(maxRequests) ||
    maxRequests <= 0 ||
    !Number.isFinite(windowMs) ||
    windowMs <= 0
  ) {
    return { allowed: true };
  }

  const now = Date.now();
  const cutoff = now - windowMs;

  if (ipRequestTimestamps.size > MAX_TRACKED_IPS) {
    for (const [trackedIp, stamps] of ipRequestTimestamps.entries()) {
      const fresh = stamps.filter((t) => t > cutoff);
      if (fresh.length === 0) {
        ipRequestTimestamps.delete(trackedIp);
      } else {
        ipRequestTimestamps.set(trackedIp, fresh);
      }
    }
  }

  const existing = ipRequestTimestamps.get(ip) ?? [];
  const active = existing.filter((t) => t > cutoff);

  if (active.length >= maxRequests) {
    const oldest = active[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    ipRequestTimestamps.set(ip, active);
    return { allowed: false, retryAfterSec };
  }

  active.push(now);
  ipRequestTimestamps.set(ip, active);
  return { allowed: true };
}

/**
 * テスト分離用: レート制限ストアを初期化する。
 * Resets the in-memory rate limit store (for clean test isolation).
 */
export function resetRateLimitStore(): void {
  ipRequestTimestamps.clear();
}

/**
 * Vary ヘッダーに Origin を重複なく追加する。
 * Appends "Origin" to the Vary response header if not already present.
 */
export function appendVaryOrigin(headers: Headers): void {
  const existingVary = headers.get("Vary");
  if (!existingVary) {
    headers.set("Vary", "Origin");
  } else if (!existingVary.toLowerCase().includes("origin")) {
    headers.set("Vary", `${existingVary}, Origin`);
  }
}

/**
 * 許可された Origin の場合のみレスポンスに CORS ヘッダーを付与する。
 * Clones the response with CORS headers when origin is allowed.
 */
export function withCorsHeaders(response: Response, origin: string | undefined): Response {
  if (!origin || !isAllowedOrigin(origin)) {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Access-Control-Expose-Headers", CORS_EXPOSE_HEADERS);
  appendVaryOrigin(headers);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * CORS プリフライト（OPTIONS）用の 204 レスポンスを生成する。
 * Creates a 204 No Content response with CORS preflight headers.
 */
export function createCorsPreflightResponse(origin: string | undefined): Response {
  const headers = new Headers({
    "Access-Control-Allow-Methods": CORS_ALLOW_METHODS,
    "Access-Control-Allow-Headers": CORS_ALLOW_HEADERS,
    "Access-Control-Expose-Headers": CORS_EXPOSE_HEADERS,
    "Access-Control-Max-Age": CORS_MAX_AGE,
  });
  if (origin && isAllowedOrigin(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    appendVaryOrigin(headers);
  }
  return new Response(null, { status: 204, headers });
}

/**
 * 長さ情報漏洩を防ぐ定数時間 Bearer トークン検証（SHA-256 ダイジェスト比較）。
 * Constant-time Bearer token verification via SHA-256 digest comparison.
 */
export function verifyBearerToken(authorization: string, expectedToken: string): boolean {
  if (!expectedToken) {
    return false;
  }
  const expected = `Bearer ${expectedToken}`;
  const actualDigest = createHash("sha256").update(authorization).digest();
  const expectedDigest = createHash("sha256").update(expected).digest();
  return timingSafeEqual(actualDigest, expectedDigest);
}
