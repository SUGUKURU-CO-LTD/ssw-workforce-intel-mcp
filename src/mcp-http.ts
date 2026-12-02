import { randomUUID } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { Context } from "hono";
import { logger } from "./logging/pino-logger.js";

// セッション管理パターン（標準的なMCPサーバーと同一パターン）
// Session management pattern (same pattern as standard MCP servers)
// Pola manajemen sesi (pola yang sama dengan server MCP standar)

// セッション TTL（4 時間）— アイドル状態が続くと自動削除してメモリリークを防ぐ
// Session TTL (4 hours) — auto-evict idle sessions to prevent memory leaks
// TTL sesi (4 jam) — hapus otomatis sesi idle untuk mencegah memory leak
//
// SSE ストリームを開いている間（GET /mcp の long-poll が active）はアイドルとみなさず、
// `activeStreamCounts` のカウンタが 0 のセッションのみが TTL 対象になる。
// While an SSE stream is open (GET /mcp long-poll active), the session is treated as
// in-use; only sessions with `activeStreamCounts === 0` are considered for TTL eviction.
// Selama SSE stream terbuka (long-poll GET /mcp aktif), sesi dianggap sedang dipakai;
// hanya sesi dengan `activeStreamCounts === 0` yang menjadi target TTL.
const SESSION_TTL_MS = 4 * 60 * 60 * 1000;
const REAPER_INTERVAL_MS = 5 * 60 * 1000;

const DEFAULT_ALLOWED_ORIGINS = [
  "https://claude.ai",
  "https://claude.com",
  "https://chatgpt.com",
  "https://chat.openai.com",
  "https://platform.openai.com",
  "https://gemini.google.com",
] as const;

const LOCAL_ORIGIN_REGEX = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
const DEFAULT_RATE_LIMIT_MAX = 120;
const MAX_TRACKED_IPS = 10_000;

const mcpTransports = new Map<string, WebStandardStreamableHTTPServerTransport>();
const lastUsedTimestamps = new Map<string, number>();
const activeStreamCounts = new Map<string, number>();
const ipRequestTimestamps = new Map<string, number[]>();
let reaperInterval: ReturnType<typeof setInterval> | null = null;

function getConfiguredAllowedOrigins(): string[] {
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

export function isAllowedOrigin(origin: string): boolean {
  if (LOCAL_ORIGIN_REGEX.test(origin)) return true;
  return getConfiguredAllowedOrigins().includes(origin);
}

function getClientIp(c: Context): string {
  const xff = c.req.header("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  return c.req.header("x-real-ip")?.trim() || "unknown";
}

function checkRateLimit(ip: string): { allowed: boolean; retryAfterSec?: number } {
  const maxRaw = process.env.MCP_RATE_LIMIT_MAX;
  const windowRaw = process.env.MCP_RATE_LIMIT_WINDOW_MS;
  const maxRequests = maxRaw !== undefined ? Number.parseInt(maxRaw, 10) : DEFAULT_RATE_LIMIT_MAX;
  const windowMs =
    windowRaw !== undefined ? Number.parseInt(windowRaw, 10) : DEFAULT_RATE_LIMIT_WINDOW_MS;

  if (!Number.isFinite(maxRequests) || maxRequests <= 0 || !Number.isFinite(windowMs) || windowMs <= 0) {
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

function incrementActiveStream(sessionId: string): void {
  activeStreamCounts.set(sessionId, (activeStreamCounts.get(sessionId) ?? 0) + 1);
}

function decrementActiveStream(sessionId: string): void {
  const next = (activeStreamCounts.get(sessionId) ?? 0) - 1;
  if (next <= 0) {
    activeStreamCounts.delete(sessionId);
    lastUsedTimestamps.set(sessionId, Date.now());
  } else {
    activeStreamCounts.set(sessionId, next);
  }
}

/**
 * MCP セッション用 Transport を生成する。
 * Creates a new Transport for an MCP session.
 * Membuat Transport baru untuk sesi MCP.
 *
 * @param createServer - McpServer インスタンスを生成するファクトリ
 */
export async function createMcpSessionTransport(
  createServer: () => McpServer,
  _extraOrigins?: string[],
): Promise<WebStandardStreamableHTTPServerTransport> {
  const mcpServer = createServer();
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: () => randomUUID(),
    onsessioninitialized: (sessionId: string) => {
      mcpTransports.set(sessionId, transport);
      lastUsedTimestamps.set(sessionId, Date.now());
      logger.info({ sessionId }, "Intel MCP session initialized");
    },
    onsessionclosed: (sessionId: string) => {
      mcpTransports.delete(sessionId);
      lastUsedTimestamps.delete(sessionId);
      activeStreamCounts.delete(sessionId);
      logger.info({ sessionId }, "Intel MCP session closed");
    },
  });
  try {
    await mcpServer.connect(transport as unknown as Parameters<typeof mcpServer.connect>[0]);
  } catch (err) {
    logger.error({ err }, "Intel MCP server connect failed");
    throw err;
  }
  return transport;
}

const CORS_ALLOW_METHODS = "GET, POST, DELETE, OPTIONS";
const CORS_ALLOW_HEADERS =
  "Content-Type, Accept, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID";
const CORS_EXPOSE_HEADERS = "Mcp-Session-Id";
const CORS_MAX_AGE = "86400";

function appendVaryOrigin(headers: Headers): void {
  const existingVary = headers.get("Vary");
  if (!existingVary) {
    headers.set("Vary", "Origin");
  } else if (!existingVary.toLowerCase().includes("origin")) {
    headers.set("Vary", `${existingVary}, Origin`);
  }
}

function withCorsHeaders(response: Response, origin: string | undefined): Response {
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
 * Hono /mcp ルートハンドラ。セッション管理付き Streamable HTTP。
 * Hono /mcp route handler with session-aware Streamable HTTP.
 * Handler rute Hono /mcp dengan Streamable HTTP yang mengelola sesi.
 *
 * GET（standalone SSE）の場合は `activeStreamCounts` を増減し、reaper による idle 判定から
 * 接続中のセッションを除外する。AbortSignal が無い環境でも、レスポンスボディの
 * ReadableStream を tee して cancel ハンドラを設置することで切断検知を行う。
 *
 * For GET (standalone SSE), increment/decrement `activeStreamCounts` so the reaper does not
 * treat an actively-connected session as idle. Disconnection is detected via the request's
 * AbortSignal and the response body stream's cancel handler.
 *
 * Untuk GET (SSE standalone), naikkan/turunkan `activeStreamCounts` agar reaper tidak
 * menganggap sesi yang sedang terhubung sebagai idle. Pemutusan dideteksi melalui
 * AbortSignal permintaan dan handler cancel pada stream body.
 */
export async function handleMcpRequest(
  c: Context,
  createServer: () => McpServer,
): Promise<Response> {
  const origin = c.req.header("origin");
  if (origin && !isAllowedOrigin(origin)) {
    return jsonRpcError(403, -32000, `Invalid Origin header: ${origin}`);
  }

  if (c.req.method === "OPTIONS") {
    const headers = new Headers({
      "Access-Control-Allow-Methods": CORS_ALLOW_METHODS,
      "Access-Control-Allow-Headers": CORS_ALLOW_HEADERS,
      "Access-Control-Expose-Headers": CORS_EXPOSE_HEADERS,
      "Access-Control-Max-Age": CORS_MAX_AGE,
    });
    if (origin) {
      headers.set("Access-Control-Allow-Origin", origin);
      appendVaryOrigin(headers);
    }
    return new Response(null, { status: 204, headers });
  }

  const rateLimit = checkRateLimit(getClientIp(c));
  if (!rateLimit.allowed) {
    return withCorsHeaders(
      new Response(
        JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "Rate limit exceeded" }, id: null }),
        {
          status: 429,
          headers: {
            "content-type": "application/json",
            "retry-after": String(rateLimit.retryAfterSec ?? 60),
          },
        },
      ),
      origin,
    );
  }

  const sessionId = c.req.header("mcp-session-id");

  if (sessionId) {
    const existingTransport = mcpTransports.get(sessionId);
    if (!existingTransport) {
      return withCorsHeaders(jsonRpcError(404, -32001, "MCP session not found"), origin);
    }
    lastUsedTimestamps.set(sessionId, Date.now());

    if (c.req.method === "GET") {
      return withCorsHeaders(
        await handleLongLivedRequest(sessionId, existingTransport, c.req.raw),
        origin,
      );
    }
    return withCorsHeaders(await existingTransport.handleRequest(c.req.raw), origin);
  }

  if (c.req.method === "POST" && (await isInitializeRequest(c.req.raw))) {
    const transport = await createMcpSessionTransport(createServer);
    return withCorsHeaders(await transport.handleRequest(c.req.raw), origin);
  }

  return withCorsHeaders(
    jsonRpcError(400, -32000, "Mcp-Session-Id header is required after initialization"),
    origin,
  );
}

/**
 * GET /mcp（standalone SSE long-poll）を処理し、接続中はセッションを「使用中」として扱う。
 * Handle GET /mcp (standalone SSE long-poll), tracking the session as in-use while connected.
 * Menangani GET /mcp (long-poll SSE standalone), melacak sesi sebagai sedang dipakai.
 */
async function handleLongLivedRequest(
  sessionId: string,
  transport: WebStandardStreamableHTTPServerTransport,
  request: Request,
): Promise<Response> {
  incrementActiveStream(sessionId);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    decrementActiveStream(sessionId);
  };

  // クライアント切断時の AbortSignal を購読（@hono/node-server が提供）
  // Subscribe to AbortSignal fired on client disconnect (provided by @hono/node-server)
  // Berlangganan AbortSignal saat klien memutus koneksi (disediakan @hono/node-server)
  const signal = request.signal;
  if (signal.aborted) {
    release();
  } else {
    signal.addEventListener("abort", release, { once: true });
  }

  const response = await transport.handleRequest(request);

  // SSE のレスポンスボディを wrap して cancel/close を検知（AbortSignal の冗長な保険）
  // Wrap the SSE response body to detect cancel/close (defensive fallback for AbortSignal)
  // Bungkus body respons SSE untuk mendeteksi cancel/close (fallback untuk AbortSignal)
  const sourceBody = response.body;
  if (!sourceBody || !response.headers.get("content-type")?.includes("event-stream")) {
    release();
    return response;
  }

  let sourceReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  const wrappedBody = new ReadableStream<Uint8Array>({
    start(controller) {
      const reader = sourceBody.getReader();
      sourceReader = reader;
      const pump = async () => {
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) {
              controller.close();
              return;
            }
            controller.enqueue(value);
          }
        } catch (err) {
          // 下流が cancel した後の enqueue 失敗は正常終了として扱う
          // After downstream cancel, enqueue failures are expected and not an error
          // Setelah cancel di hilir, enqueue gagal adalah hal normal, bukan error
          try {
            controller.error(err);
          } catch {
            /* controller may already be closed */
          }
        } finally {
          release();
        }
      };
      void pump();
    },
    async cancel(reason) {
      release();
      // 下流（Hono / Node）からの cancel を SDK の SSE source にも伝搬し、
      // SDK 側の `_streamMapping` をクリーンアップさせる。
      // Propagate downstream cancel to the SDK's SSE source so that SDK's
      // `_streamMapping` cleanup runs and the reader is released.
      // Teruskan cancel dari hilir ke source SSE SDK agar pembersihan
      // `_streamMapping` SDK berjalan dan reader dilepas.
      try {
        await sourceReader?.cancel(reason);
      } catch {
        /* ignore cancellation errors */
      }
    },
  });

  return new Response(wrappedBody, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

async function isInitializeRequest(request: Request): Promise<boolean> {
  try {
    const raw = await request.clone().json();
    const messages = Array.isArray(raw) ? raw : [raw];
    return messages.some(
      (message) =>
        typeof message === "object" &&
        message !== null &&
        "method" in message &&
        message.method === "initialize",
    );
  } catch {
    return false;
  }
}

function jsonRpcError(status: number, code: number, message: string): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", error: { code, message }, id: null }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/**
 * テスト用: セッション Map をクリアする。
 * For testing: clear the session Map.
 * Untuk pengujian: bersihkan Map sesi.
 */
export function __clearSessions(): void {
  if (reaperInterval) {
    clearInterval(reaperInterval);
    reaperInterval = null;
  }
  mcpTransports.clear();
  lastUsedTimestamps.clear();
  activeStreamCounts.clear();
  ipRequestTimestamps.clear();
}

/**
 * テスト用: アクティブストリーム数を取得する。
 * For testing: get active stream count for a session.
 * Untuk pengujian: dapatkan jumlah stream aktif untuk sesi.
 */
export function __getActiveStreamCount(sessionId: string): number {
  return activeStreamCounts.get(sessionId) ?? 0;
}

/**
 * セッション再利用期限切れ（reaper）を開始する。
 * Starts a background reaper that evicts idle sessions after TTL.
 * Memulai reaper latar belakang yang menghapus sesi idle setelah TTL.
 *
 * @returns interval ID（停止時に使用） / interval ID (use to stop)
 */
export function startSessionReaper(): ReturnType<typeof setInterval> {
  if (reaperInterval) return reaperInterval;

  reaperInterval = setInterval(() => {
    const now = Date.now();
    const expired: string[] = [];
    for (const [sessionId, lastUsed] of lastUsedTimestamps.entries()) {
      // SSE 接続が active なセッションは reaper の対象から除外
      // Skip sessions with active SSE streams (still in use by the client)
      // Lewati sesi dengan SSE stream aktif (masih dipakai oleh klien)
      if ((activeStreamCounts.get(sessionId) ?? 0) > 0) continue;
      if (now - lastUsed > SESSION_TTL_MS) {
        expired.push(sessionId);
      }
    }
    for (const sessionId of expired) {
      const transport = mcpTransports.get(sessionId);
      if (transport) {
        // SDK の内部 close を呼ぶ（可能なら）
        // Call internal close on SDK transport if possible
        try {
          (transport as unknown as { close?: () => void }).close?.();
        } catch {
          /* ignore */
        }
      }
      mcpTransports.delete(sessionId);
      lastUsedTimestamps.delete(sessionId);
      activeStreamCounts.delete(sessionId);
      logger.info({ sessionId, reason: "ttl_expired" }, "Intel MCP session evicted by reaper");
    }
    if (expired.length > 0) {
      logger.info({ evicted: expired.length }, "Intel MCP session reaper completed");
    }
  }, REAPER_INTERVAL_MS);
  reaperInterval.unref();

  return reaperInterval;
}

/**
 * reaper を停止する（graceful shutdown 用）。
 * Stops the reaper (for graceful shutdown).
 * Menghentikan reaper (untuk graceful shutdown).
 */
export function stopSessionReaper(): void {
  if (reaperInterval) {
    clearInterval(reaperInterval);
    reaperInterval = null;
  }
}
