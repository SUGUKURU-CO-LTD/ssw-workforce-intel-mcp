/**
 * /mcp エンドポイントの integration テスト。
 * Integration tests for the /mcp endpoint.
 * Pengujian integrasi untuk endpoint /mcp.
 */

import { afterEach, describe, expect, it } from "vitest";
import { app } from "../src/index.js";
import { __clearSessions, __getActiveStreamCount } from "../src/mcp-http.js";

afterEach(() => {
  __clearSessions();
});

function jsonRpcRequest(method: string, params?: unknown, id: number | string = 1) {
  return {
    jsonrpc: "2.0",
    method,
    ...(params ? { params } : {}),
    id,
  };
}

async function initializeSession(): Promise<{ sessionId: string; response: Response }> {
  const res = await app.request("/mcp", {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
    },
    body: JSON.stringify(
      jsonRpcRequest("initialize", {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "vitest", version: "0.0.0" },
      }),
    ),
  });
  const sessionId = res.headers.get("mcp-session-id") ?? "";
  return { sessionId, response: res };
}

describe("/mcp Streamable HTTP", () => {
  it("initialize でセッション ID を返す", async () => {
    const { sessionId, response } = await initializeSession();
    expect(response.status).toBe(200);
    expect(sessionId).toBeTruthy();
  });

  it("initialize 後に tools/list を呼べる", async () => {
    const { sessionId } = await initializeSession();

    const listRes = await app.request("/mcp", {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        "mcp-session-id": sessionId,
      },
      body: JSON.stringify(jsonRpcRequest("tools/list", undefined, 2)),
    });
    expect(listRes.status).toBe(200);
    const text = await listRes.text();
    const dataLine = text.split("\n").find((l) => l.startsWith("data: "));
    expect(dataLine).toBeDefined();
    if (!dataLine) throw new Error("expected SSE data line");
    const body = JSON.parse(dataLine.slice(6));
    expect(body.result?.tools).toBeDefined();
    expect(body.result.tools.length).toBeGreaterThan(0);
  });

  it("unknown session ID は 404 を返す", async () => {
    const res = await app.request("/mcp", {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        "mcp-session-id": "nonexistent-session-id",
      },
      body: JSON.stringify(jsonRpcRequest("tools/list")),
    });
    expect(res.status).toBe(404);
  });

  it("session 未指定の非 initialize は 400 を返す", async () => {
    const res = await app.request("/mcp", {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
      },
      body: JSON.stringify(jsonRpcRequest("tools/list")),
    });
    expect(res.status).toBe(400);
  });

  it("/health は正常応答を返す", async () => {
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.service).toBe("ssw-workforce-intel-mcp");
    expect(body.mcpReady).toBe(true);
  });

  it("/.well-known/mcp.json が正しい構造を返す", async () => {
    const res = await app.request("/.well-known/mcp.json");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.name).toBe("ssw-workforce-intel-mcp");
    expect(body.transports).toBeDefined();
    expect(body.capabilities.tools).toBe(true);
  });

  it("GET /mcp（standalone SSE）はアクティブストリームをカウントし、切断で減算する / GET tracks active streams and decrements on disconnect", async () => {
    const { sessionId } = await initializeSession();

    expect(__getActiveStreamCount(sessionId)).toBe(0);

    const controller = new AbortController();
    const sseResPromise = app.request("/mcp", {
      method: "GET",
      headers: {
        accept: "text/event-stream",
        "mcp-session-id": sessionId,
      },
      signal: controller.signal,
    });

    const sseRes = await sseResPromise;
    expect(sseRes.status).toBe(200);

    // SSE 接続中はカウンタが 1 / SSE in flight: count is 1
    expect(__getActiveStreamCount(sessionId)).toBeGreaterThanOrEqual(1);

    // ボディの reader を獲得して即 cancel → release が呼ばれカウンタが 0 に戻る
    // Acquire body reader and cancel → release fires and count returns to 0
    expect(sseRes.body).not.toBeNull();
    const reader = sseRes.body?.getReader();
    await reader?.cancel();
    controller.abort();

    // マイクロタスクで release が走るのを待つ / Wait a tick for release to run
    await new Promise((r) => setTimeout(r, 10));

    expect(__getActiveStreamCount(sessionId)).toBe(0);
  });
});
