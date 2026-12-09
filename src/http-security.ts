import { createHash, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import type { Context } from "hono";
import { resolveMcpEdition } from "./core/edition.js";

/**
 * 公開エディションかつ Bearer トークン未設定時に、全 Origin を許可するオープン CORS モードか判定する。
 * Returns true when running in public edition without Bearer auth, allowing open CORS.
 */
export function isPublicOpenCorsMode(): boolean {
  return resolveMcpEdition() === "public" && !(process.env.INTEL_MCP_BEARER_TOKEN ?? "").trim();
}

/**
 * 既定で許可する CORS オリジン一覧。
 * Default allowed CORS origins (AI hosts + Sugukuru web portals).
 * Daftar origin CORS yang diizinkan secara default.
 */
export const DEFAULT_ALLOWED_ORIGINS = [
  "https://claude.ai",
  "https://claude.com",
  "https://console.anthropic.com",
  "https://platform.claude.com",
  "https://chatgpt.com",
  "https://chat.openai.com",
  "https://platform.openai.com",
  "https://gemini.google.com",
  "https://aistudio.google.com",
  "https://idx.google.com",
  "https://studio.firebase.google.com",
  "https://antigravity.google",
  "https://cursor.com",
  "https://www.cursor.com",
  "https://app.cursor.com",
  "https://vscode.dev",
  "https://insiders.vscode.dev",
  "https://github.dev",
  "https://github.com",
  "https://inspector.modelcontextprotocol.io",
  "https://modelcontextprotocol.io",
  "https://registry.modelcontextprotocol.io",
  "https://smithery.ai",
  "https://www.smithery.ai",
  "https://app.smithery.ai",
  "https://glama.ai",
  "https://www.glama.ai",
  "https://mcp.so",
  "https://www.mcp.so",
  "https://pulsemcp.com",
  "https://www.pulsemcp.com",
  "https://mcp.run",
  "https://www.mcp.run",
  "https://mcpmarket.com",
  "https://www.mcpmarket.com",
  "https://mcpservers.org",
  "https://www.mcpservers.org",
  "https://perplexity.ai",
  "https://www.perplexity.ai",
  "https://poe.com",
  "https://copilot.microsoft.com",
  "https://huggingface.co",
  "https://sugu-kuru.co.jp",
  "https://www.sugu-kuru.co.jp",
  "https://portal.sugu-kuru.co.jp",
  "https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app",
] as const;

export const CORS_ALLOW_METHODS = "GET, POST, DELETE, HEAD, OPTIONS";
export const CORS_ALLOW_HEADERS =
  "Content-Type, Accept, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID, Cache-Control, Pragma, X-Requested-With";
export const CORS_EXPOSE_HEADERS = "Mcp-Session-Id, MCP-Protocol-Version";
export const CORS_MAX_AGE = "86400";

const LOCAL_ORIGIN_REGEX = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
const DEFAULT_RATE_LIMIT_MAX = 120;
const DEFAULT_TRUST_PROXY_HOPS = 1;
export const MAX_TRACKED_IPS = 10_000;
export const MAX_REQUEST_BODY_BYTES = 256 * 1024;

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
export function isAllowedOrigin(origin: string, requestHost?: string): boolean {
  if (LOCAL_ORIGIN_REGEX.test(origin)) return true;
  if (requestHost) {
    const normalizedHost = requestHost.trim().toLowerCase();
    if (
      normalizedHost &&
      (origin.toLowerCase() === `https://${normalizedHost}` ||
        origin.toLowerCase() === `http://${normalizedHost}`)
    ) {
      return true;
    }
  }
  return getConfiguredAllowedOrigins().includes(origin);
}

function normalizeValidIp(raw: string | undefined): string | null {
  if (!raw) return null;
  let candidate = raw.trim();
  if (!candidate) return null;
  // Strip optional brackets around IPv6 literal (e.g. "[::1]")
  if (candidate.startsWith("[") && candidate.endsWith("]")) {
    candidate = candidate.slice(1, -1);
  }
  return isIP(candidate) !== 0 ? candidate : null;
}

/**
 * リクエストヘッダーからクライアント IP を抽出する。
 * Extracts the client IP address from the rightmost trusted proxy hop in X-Forwarded-For
 * (`TRUST_PROXY_HOPS`, default 1 for Cloud Run GFE), validated via `net.isIP`.
 */
export function getClientIp(c: Context): string {
  const hopsRaw = process.env.TRUST_PROXY_HOPS;
  const parsedHops =
    hopsRaw !== undefined ? Number.parseInt(hopsRaw, 10) : DEFAULT_TRUST_PROXY_HOPS;
  const trustHops =
    Number.isFinite(parsedHops) && parsedHops >= 0 ? parsedHops : DEFAULT_TRUST_PROXY_HOPS;

  const xff = c.req.header("x-forwarded-for");
  if (xff && trustHops > 0) {
    const parts = xff
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 0) {
      const targetIdx = Math.max(0, parts.length - trustHops);
      const valid = normalizeValidIp(parts[targetIdx]);
      if (valid) return valid;
    }
  }

  const realIp = normalizeValidIp(c.req.header("x-real-ip"));
  if (realIp) return realIp;

  return "unknown";
}

/**
 * IP 単位のスライディングウィンドウ・レート制限を判定する。
 * Evaluates per-IP sliding-window rate limits (configurable via MCP_RATE_LIMIT_MAX / MCP_RATE_LIMIT_WINDOW_MS)
 * with O(1) FIFO eviction capped at `MAX_TRACKED_IPS`.
 */
export function checkRateLimit(ip: string): { allowed: boolean; retryAfterSec?: number } {
  const maxRaw = process.env.MCP_RATE_LIMIT_MAX;
  const windowRaw = process.env.MCP_RATE_LIMIT_WINDOW_MS;
  const maxIpsRaw = process.env.MCP_RATE_LIMIT_MAX_IPS;
  const maxRequests = maxRaw !== undefined ? Number.parseInt(maxRaw, 10) : DEFAULT_RATE_LIMIT_MAX;
  const windowMs =
    windowRaw !== undefined ? Number.parseInt(windowRaw, 10) : DEFAULT_RATE_LIMIT_WINDOW_MS;
  const parsedMaxIps = maxIpsRaw !== undefined ? Number.parseInt(maxIpsRaw, 10) : MAX_TRACKED_IPS;
  const maxTrackedIps =
    Number.isFinite(parsedMaxIps) && parsedMaxIps > 0 ? parsedMaxIps : MAX_TRACKED_IPS;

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

  const existing = ipRequestTimestamps.get(ip);
  const active = existing ? existing.filter((t) => t > cutoff) : [];

  if (active.length >= maxRequests) {
    const oldest = active[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    ipRequestTimestamps.set(ip, active);
    return { allowed: false, retryAfterSec };
  }

  // O(1) hard FIFO cap so the tracked-IP map can never grow unbounded or degrade to O(N^2)
  if (!ipRequestTimestamps.has(ip)) {
    while (ipRequestTimestamps.size >= maxTrackedIps) {
      const oldestKey = ipRequestTimestamps.keys().next().value;
      if (oldestKey === undefined) break;
      ipRequestTimestamps.delete(oldestKey);
    }
  }

  active.push(now);
  ipRequestTimestamps.set(ip, active);
  return { allowed: true };
}

/**
 * テスト用: 現在追跡中の IP 数を返す。
 * Returns the number of currently tracked IPs (for testing FIFO eviction cap).
 */
export function __getTrackedIpCount(): number {
  return ipRequestTimestamps.size;
}

/**
 * リクエストボディを最大バイト数上限（既定 256 KB）以内で読み込む。
 * Reads request body text enforcing a strict maximum byte size (default 256 KB).
 */
export async function readBoundedRequestText(
  request: Request,
  maxBytes: number = MAX_REQUEST_BODY_BYTES,
): Promise<{ ok: true; text: string } | { ok: false; status: 413 }> {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const parsedLength = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      return { ok: false, status: 413 };
    }
  }

  if (!request.body) {
    return { ok: true, text: "" };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          /* ignore cancel errors */
        }
        return { ok: false, status: 413 };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return { ok: true, text: new TextDecoder("utf-8").decode(merged) };
}

/**
 * 413 Payload Too Large レスポンスを生成する（CORS + nosniff 付き）。
 * Creates a 413 Payload Too Large response with CORS and X-Content-Type-Options headers.
 */
export function createPayloadTooLargeResponse(
  origin: string | undefined,
  jsonRpc = false,
  requestHost?: string,
  forcePublicOpenCors?: boolean,
): Response {
  const payload = jsonRpc
    ? {
        jsonrpc: "2.0",
        error: {
          code: -32000,
          message: `Request body exceeds maximum allowed size (${MAX_REQUEST_BODY_BYTES} bytes)`,
        },
        id: null,
      }
    : {
        error: "payload_too_large",
        message: `Request body exceeds maximum allowed size (${MAX_REQUEST_BODY_BYTES} bytes).`,
      };

  return withCorsHeaders(
    new Response(JSON.stringify(payload), {
      status: 413,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "x-content-type-options": "nosniff",
      },
    }),
    origin,
    requestHost,
    forcePublicOpenCors,
  );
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
export function withCorsHeaders(
  response: Response,
  origin: string | undefined,
  requestHost?: string,
  forcePublicOpenCors?: boolean,
): Response {
  const publicOpen = forcePublicOpenCors ?? isPublicOpenCorsMode();
  if (!publicOpen && (!origin || !isAllowedOrigin(origin, requestHost))) {
    return response;
  }
  const headers = new Headers(response.headers);
  if (publicOpen) {
    const allowOrigin = origin && origin.toLowerCase() !== "null" ? origin : "*";
    headers.set("Access-Control-Allow-Origin", allowOrigin);
    if (allowOrigin !== "*") {
      appendVaryOrigin(headers);
    }
  } else if (origin) {
    headers.set("Access-Control-Allow-Origin", origin);
    appendVaryOrigin(headers);
  }
  headers.set("Access-Control-Expose-Headers", CORS_EXPOSE_HEADERS);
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
export function createCorsPreflightResponse(
  origin: string | undefined,
  requestHost?: string,
  forcePublicOpenCors?: boolean,
): Response {
  const publicOpen = forcePublicOpenCors ?? isPublicOpenCorsMode();
  const headers = new Headers({
    "Access-Control-Allow-Methods": CORS_ALLOW_METHODS,
    "Access-Control-Allow-Headers": CORS_ALLOW_HEADERS,
    "Access-Control-Expose-Headers": CORS_EXPOSE_HEADERS,
    "Access-Control-Max-Age": CORS_MAX_AGE,
  });
  if (publicOpen) {
    const allowOrigin = origin && origin.toLowerCase() !== "null" ? origin : "*";
    headers.set("Access-Control-Allow-Origin", allowOrigin);
    if (allowOrigin !== "*") {
      appendVaryOrigin(headers);
    }
  } else if (origin && isAllowedOrigin(origin, requestHost)) {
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
