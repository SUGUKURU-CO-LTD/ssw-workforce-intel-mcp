import { randomUUID } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { Context } from "hono";
import { resolveMcpEdition } from "./core/edition.js";
import {
  checkRateLimit,
  createCorsPreflightResponse,
  createPayloadTooLargeResponse,
  getClientIp,
  isAllowedOrigin,
  isPublicOpenCorsMode,
  MAX_REQUEST_BODY_BYTES,
  readBoundedRequestText,
  resetRateLimitStore,
  withCorsHeaders,
} from "./http-security.js";
import { logger } from "./logging/pino-logger.js";
import { containsPiiInValue } from "./security/index.js";

export { isAllowedOrigin };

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
const MAX_TOMBSTONES = 5000;
const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
  "2024-10-07",
]);
export const DEFAULT_MAX_SESSIONS = 1000;

const mcpTransports = new Map<string, WebStandardStreamableHTTPServerTransport>();
const lastUsedTimestamps = new Map<string, number>();
const activeStreamCounts = new Map<string, number>();
const closedSessionTombstones = new Map<string, number>();
let reaperInterval: ReturnType<typeof setInterval> | null = null;

function pruneExpiredTombstones(now = Date.now()): void {
  for (const [id, deletedAt] of closedSessionTombstones.entries()) {
    if (now - deletedAt > SESSION_TTL_MS) {
      closedSessionTombstones.delete(id);
    }
  }
}

function recordSessionTombstone(sessionId: string): void {
  const now = Date.now();
  pruneExpiredTombstones(now);
  if (!closedSessionTombstones.has(sessionId)) {
    while (closedSessionTombstones.size >= MAX_TOMBSTONES) {
      const oldestKey = closedSessionTombstones.keys().next().value;
      if (oldestKey === undefined) break;
      closedSessionTombstones.delete(oldestKey);
    }
  }
  closedSessionTombstones.set(sessionId, now);
}

function isClosedSession(sessionId: string): boolean {
  const deletedAt = closedSessionTombstones.get(sessionId);
  if (deletedAt === undefined) return false;
  if (Date.now() - deletedAt > SESSION_TTL_MS) {
    closedSessionTombstones.delete(sessionId);
    return false;
  }
  return true;
}

function getMaxSessions(): number {
  const raw = process.env.MCP_MAX_SESSIONS;
  if (raw === undefined) return DEFAULT_MAX_SESSIONS;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_SESSIONS;
}

function evictOldestIdleSession(): boolean {
  let oldestSessionId: string | null = null;
  let oldestTimestamp = Number.POSITIVE_INFINITY;

  for (const [sessionId, lastUsed] of lastUsedTimestamps.entries()) {
    if ((activeStreamCounts.get(sessionId) ?? 0) > 0) continue;
    if (lastUsed < oldestTimestamp) {
      oldestTimestamp = lastUsed;
      oldestSessionId = sessionId;
    }
  }

  if (!oldestSessionId) return false;

  const transport = mcpTransports.get(oldestSessionId);
  if (transport) {
    try {
      (transport as unknown as { close?: () => void }).close?.();
    } catch {
      /* ignore close errors */
    }
  }
  mcpTransports.delete(oldestSessionId);
  lastUsedTimestamps.delete(oldestSessionId);
  activeStreamCounts.delete(oldestSessionId);
  logger.info(
    { sessionId: oldestSessionId, reason: "max_sessions_cap" },
    "Intel MCP idle session evicted due to MAX_SESSIONS cap",
  );
  return true;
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
    enableJsonResponse: true,
    onsessioninitialized: (sessionId: string) => {
      mcpTransports.set(sessionId, transport);
      lastUsedTimestamps.set(sessionId, Date.now());
      logger.info({ sessionId }, "Intel MCP session initialized");
    },
    onsessionclosed: (sessionId: string) => {
      mcpTransports.delete(sessionId);
      lastUsedTimestamps.delete(sessionId);
      activeStreamCounts.delete(sessionId);
      recordSessionTombstone(sessionId);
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
export interface HandleMcpRequestOptions {
  /** Skip rate limit check when already enforced by an upstream route middleware. */
  skipRateLimit?: boolean;
}

function checkToolsCallPii(
  payload: unknown,
): { detected: false } | { detected: true; reason?: string; singleId?: unknown } {
  if (typeof payload !== "object" || payload === null) {
    return { detected: false };
  }
  const isBatch = Array.isArray(payload);
  const messages = isBatch ? payload : [payload];
  for (const message of messages) {
    if (typeof message !== "object" || message === null) continue;
    const msg = message as Record<string, unknown>;
    if (msg.method !== "tools/call") continue;
    const params = msg.params;
    if (typeof params !== "object" || params === null || Array.isArray(params)) continue;
    const rawArgs = (params as Record<string, unknown>).arguments;
    if (rawArgs === undefined) continue;
    const pii = containsPiiInValue(rawArgs);
    if (pii.detected) {
      return {
        detected: true,
        ...(pii.reason !== undefined ? { reason: pii.reason } : {}),
        ...(!isBatch && "id" in msg && msg.id !== undefined ? { singleId: msg.id } : {}),
      };
    }
  }
  return { detected: false };
}

function normalizeMcpAcceptHeaders(headers: Headers, method: string): Headers {
  const cloned = new Headers(headers);
  const rawAccept = cloned.get("accept") ?? "";
  const lower = rawAccept.toLowerCase();

  if (method === "POST") {
    const hasJson = lower.includes("application/json");
    const hasSse = lower.includes("text/event-stream");
    if (!hasJson || !hasSse) {
      const parts = [
        ...(rawAccept && rawAccept.trim() !== "*/*" ? [rawAccept.trim()] : []),
        ...(hasJson ? [] : ["application/json"]),
        ...(hasSse ? [] : ["text/event-stream"]),
      ];
      cloned.set("accept", parts.join(", "));
    }
  } else if (method === "GET") {
    if (!lower.includes("text/event-stream")) {
      const parts = [
        ...(rawAccept && rawAccept.trim() !== "*/*" ? [rawAccept.trim()] : []),
        "text/event-stream",
      ];
      cloned.set("accept", parts.join(", "));
    }
  }

  return cloned;
}

export async function handleMcpRequest(
  c: Context,
  createServer: () => McpServer,
  options?: HandleMcpRequestOptions,
): Promise<Response> {
  const origin = c.req.header("origin");
  const requestHost =
    c.req.header("x-forwarded-host")?.split(",")[0]?.trim() ||
    c.req.header("host")?.trim();
  if (!isPublicOpenCorsMode() && origin && !isAllowedOrigin(origin, requestHost)) {
    return jsonRpcError(403, -32000, `Invalid Origin header: ${origin}`);
  }

  if (c.req.method === "OPTIONS") {
    return createCorsPreflightResponse(origin, requestHost);
  }

  if (c.req.method === "HEAD") {
    return withCorsHeaders(
      new Response(null, {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "x-content-type-options": "nosniff",
        },
      }),
      origin,
      requestHost,
    );
  }

  if (!options?.skipRateLimit) {
    const rateLimit = checkRateLimit(getClientIp(c));
    if (!rateLimit.allowed) {
      return withCorsHeaders(
        new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            error: { code: -32000, message: "Rate limit exceeded" },
            id: null,
          }),
          {
            status: 429,
            headers: {
              "content-type": "application/json",
              "retry-after": String(rateLimit.retryAfterSec ?? 60),
              "x-content-type-options": "nosniff",
            },
          },
        ),
        origin,
        requestHost,
      );
    }
  }

  const sessionId = c.req.header("mcp-session-id");

  if (c.req.method === "GET") {
    const rawAccept = (c.req.header("accept") ?? "").toLowerCase();
    if (
      !sessionId &&
      resolveMcpEdition() === "public" &&
      rawAccept.includes("text/html") &&
      !rawAccept.includes("text/event-stream")
    ) {
      return withCorsHeaders(
        new Response(null, {
          status: 302,
          headers: { Location: "/docs" },
        }),
        origin,
        requestHost,
      );
    }

    const sseEnabled =
      c.req.header("x-mcp-enable-sse-stream") === "1" ||
      process.env.MCP_ENABLE_STANDALONE_SSE === "true";
    if (!sseEnabled) {
      return withCorsHeaders(
        new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            error: {
              code: -32000,
              message: "Method Not Allowed: standalone GET SSE stream is disabled; use POST /mcp",
            },
            id: null,
          }),
          {
            status: 405,
            headers: {
              "content-type": "application/json; charset=utf-8",
              Allow: "POST, DELETE, OPTIONS",
            },
          },
        ),
        origin,
        requestHost,
      );
    }
  }

  let forwardedRequest = c.req.raw;
  let parsedBody: unknown;
  let postBodyText = "";
  if (c.req.method === "POST") {
    const bodyResult = await readBoundedRequestText(c.req.raw, MAX_REQUEST_BODY_BYTES);
    if (!bodyResult.ok) {
      return createPayloadTooLargeResponse(origin, true, requestHost);
    }
    postBodyText = bodyResult.text;
    try {
      parsedBody = JSON.parse(postBodyText);
    } catch {
      return withCorsHeaders(
        jsonRpcError(400, -32700, "Parse error: invalid JSON"),
        origin,
        requestHost,
      );
    }

    const piiCheck = checkToolsCallPii(parsedBody);
    if (piiCheck.detected) {
      if ("singleId" in piiCheck) {
        return withCorsHeaders(
          new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: piiCheck.singleId,
              result: {
                content: [
                  {
                    type: "text",
                    text: JSON.stringify({
                      error: "PII detected in input",
                      reason: piiCheck.reason,
                    }),
                  },
                ],
                isError: true,
              },
            }),
            {
              status: 200,
              headers: {
                "content-type": "application/json; charset=utf-8",
                "x-content-type-options": "nosniff",
              },
            },
          ),
          origin,
          requestHost,
        );
      }
      return withCorsHeaders(
        jsonRpcError(400, -32602, `PII detected in input: ${piiCheck.reason ?? "PII"}`),
        origin,
        requestHost,
      );
    }

    const normalizedHeaders = normalizeMcpAcceptHeaders(c.req.raw.headers, "POST");
    if (!isInitializePayload(parsedBody)) {
      const protoVersion = normalizedHeaders.get("mcp-protocol-version");
      if (protoVersion && !SUPPORTED_PROTOCOL_VERSIONS.has(protoVersion.trim())) {
        normalizedHeaders.set("mcp-protocol-version", "2025-11-25");
      }
    }
    forwardedRequest = new Request(c.req.raw.url, {
      method: c.req.raw.method,
      headers: normalizedHeaders,
      body: postBodyText,
    });
  } else if (c.req.method === "GET") {
    forwardedRequest = new Request(c.req.raw.url, {
      method: c.req.raw.method,
      headers: normalizeMcpAcceptHeaders(c.req.raw.headers, "GET"),
    });
  }

  if (sessionId) {
    const existingTransport = mcpTransports.get(sessionId);
    if (existingTransport) {
      lastUsedTimestamps.set(sessionId, Date.now());

      if (c.req.method === "GET") {
        return withCorsHeaders(
          await handleLongLivedRequest(sessionId, existingTransport, forwardedRequest),
          origin,
          requestHost,
        );
      }
      if (c.req.method === "DELETE") {
        const delRes = await existingTransport.handleRequest(forwardedRequest);
        recordSessionTombstone(sessionId);
        return withCorsHeaders(delRes, origin, requestHost);
      }
      return withCorsHeaders(
        await existingTransport.handleRequest(forwardedRequest),
        origin,
        requestHost,
      );
    }

    if (isClosedSession(sessionId) || c.req.method !== "POST" || isInitializePayload(parsedBody)) {
      return withCorsHeaders(jsonRpcError(404, -32001, "MCP session not found"), origin, requestHost);
    }
  }

  if (c.req.method === "POST" && isInitializePayload(parsedBody)) {
    const maxSessions = getMaxSessions();
    if (mcpTransports.size >= maxSessions && !evictOldestIdleSession()) {
      return withCorsHeaders(
        jsonRpcError(503, -32000, "Maximum active MCP sessions reached; retry later"),
        origin,
        requestHost,
      );
    }
    const transport = await createMcpSessionTransport(createServer);
    return withCorsHeaders(await transport.handleRequest(forwardedRequest), origin, requestHost);
  }

  if (c.req.method === "POST") {
    const statelessHeaders = new Headers(forwardedRequest.headers);
    statelessHeaders.delete("mcp-session-id");
    const statelessRequest = new Request(forwardedRequest.url, {
      method: forwardedRequest.method,
      headers: statelessHeaders,
      body: postBodyText,
    });
    const mcpServer = createServer();
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    try {
      await mcpServer.connect(transport as unknown as Parameters<typeof mcpServer.connect>[0]);
      const response = await transport.handleRequest(statelessRequest);
      return withCorsHeaders(response, origin, requestHost);
    } finally {
      try {
        await transport.close();
      } catch {
        /* ignore close errors */
      }
      try {
        await mcpServer.close();
      } catch {
        /* ignore close errors */
      }
    }
  }

  if (c.req.method === "GET") {
    return withCorsHeaders(
      jsonRpcError(400, -32000, "Mcp-Session-Id header is required for SSE stream"),
      origin,
      requestHost,
    );
  }

  return withCorsHeaders(
    jsonRpcError(400, -32000, "Mcp-Session-Id header is required after initialization"),
    origin,
    requestHost,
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

  try {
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
  } catch (err) {
    release();
    throw err;
  }
}

function isInitializePayload(raw: unknown): boolean {
  if (raw === undefined || raw === null) return false;
  const messages = Array.isArray(raw) ? raw : [raw];
  return messages.some(
    (message) =>
      typeof message === "object" &&
      message !== null &&
      "method" in message &&
      (message as Record<string, unknown>).method === "initialize",
  );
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
  closedSessionTombstones.clear();
  resetRateLimitStore();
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
 * テスト用: 現在の MCP セッション数を取得する。
 * For testing: get current MCP session count.
 */
export function __getSessionCount(): number {
  return mcpTransports.size;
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
    pruneExpiredTombstones(now);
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
