/**
 * /mcp エンドポイントの integration テスト。
 * Integration tests for the /mcp endpoint (Streamable HTTP, tools/call, prompts/get, resources/read, DELETE, Bearer auth, Origin).
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/index.js";
import { __clearSessions, __getActiveStreamCount, isAllowedOrigin } from "../src/mcp-http.js";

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

function parseSseOrJson(text: string, contentType: string | null): Record<string, unknown> {
  if (contentType?.includes("application/json")) {
    return JSON.parse(text) as Record<string, unknown>;
  }
  const dataLines = text
    .split("\n")
    .filter((l) => l.startsWith("data: "))
    .map((l) => l.slice(6).trim())
    .filter(Boolean);
  const last = dataLines[dataLines.length - 1];
  if (!last) {
    throw new Error(`Expected SSE data line in response: ${text}`);
  }
  return JSON.parse(last) as Record<string, unknown>;
}

async function initializeSession(
  targetApp = app,
  extraHeaders: Record<string, string> = {},
): Promise<{ sessionId: string; response: Response }> {
  const res = await targetApp.request("/mcp", {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      ...extraHeaders,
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

async function postMcp(
  sessionId: string,
  method: string,
  params?: unknown,
  id: number | string = 2,
  targetApp = app,
  extraHeaders: Record<string, string> = {},
) {
  const res = await targetApp.request("/mcp", {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      "mcp-session-id": sessionId,
      ...extraHeaders,
    },
    body: JSON.stringify(jsonRpcRequest(method, params, id)),
  });
  const bodyText = await res.text();
  return {
    res,
    body: bodyText ? parseSseOrJson(bodyText, res.headers.get("content-type")) : null,
  };
}

describe("/mcp Streamable HTTP", () => {
  it("initialize でセッション ID を返す", async () => {
    const { sessionId, response } = await initializeSession();
    expect(response.status).toBe(200);
    expect(sessionId).toBeTruthy();
  });

  it("initialize 後に tools/list で全 29 ツールを返し、tools/call が実行できる", async () => {
    const { sessionId } = await initializeSession();

    const { res: listRes, body: listBody } = await postMcp(sessionId, "tools/list", undefined, 2);
    expect(listRes.status).toBe(200);
    const tools = (listBody?.result as { tools: Array<{ name: string }> })?.tools;
    expect(tools).toBeDefined();
    expect(tools).toHaveLength(29);
    expect(tools.map((t) => t.name)).toContain("intel_simulate_dispatch_unit_economics");

    const { res: callRes, body: callBody } = await postMcp(
      sessionId,
      "tools/call",
      {
        name: "intel_simulate_dispatch_unit_economics",
        arguments: {
          prefecture: "鹿児島県",
          cropTypes: ["さつまいも"],
          hourlyRateYen: 1200,
        },
      },
      3,
    );
    expect(callRes.status).toBe(200);
    const callResult = callBody?.result as {
      structuredContent?: { prefecture: string; recommendedBillingRateYen: number };
      isError?: boolean;
    };
    expect(callResult?.isError).toBeUndefined();
    expect(callResult?.structuredContent?.prefecture).toBe("鹿児島県");
    expect(callResult?.structuredContent?.recommendedBillingRateYen).toBeGreaterThan(1200);
  });

  it("prompts/get で workforce_briefing プロンプトを取得できる", async () => {
    const { sessionId } = await initializeSession();
    const { res, body } = await postMcp(
      sessionId,
      "prompts/get",
      { name: "workforce_briefing", arguments: { industry: "農業", prefecture: "熊本県" } },
      4,
    );
    expect(res.status).toBe(200);
    const promptResult = body?.result as {
      messages: Array<{ content: { text: string } }>;
    };
    expect(promptResult?.messages?.[0]?.content?.text).toContain("熊本県");
    expect(promptResult?.messages?.[0]?.content?.text).toContain("Zero-PII");
  });

  it("resources/read で都道府県サマリーと UI HTML リソースを取得できる", async () => {
    const { sessionId } = await initializeSession();

    const { res: prefRes, body: prefBody } = await postMcp(
      sessionId,
      "resources/read",
      { uri: "intel://workforce/prefecture/46" },
      5,
    );
    expect(prefRes.status).toBe(200);
    const prefContents = (prefBody?.result as { contents: Array<{ text: string }> })?.contents;
    expect(prefContents?.[0]?.text).toContain("鹿児島県");

    const { res: uiRes, body: uiBody } = await postMcp(
      sessionId,
      "resources/read",
      { uri: "ui://ssw-workforce-intel-mcp/intel-command.html" },
      6,
    );
    expect(uiRes.status).toBe(200);
    const uiContents = (uiBody?.result as { contents: Array<{ text: string; mimeType: string }> })
      ?.contents;
    expect(uiContents?.[0]?.text).toContain("<!DOCTYPE html>");
    expect(uiContents?.[0]?.mimeType).toContain("text/html");
  });

  it("DELETE /mcp でセッションを破棄し、以後の同セッション呼び出しは 404 を返す", async () => {
    const { sessionId } = await initializeSession();

    const delRes = await app.request("/mcp", {
      method: "DELETE",
      headers: {
        "mcp-session-id": sessionId,
      },
    });
    expect([200, 204]).toContain(delRes.status);

    const afterRes = await app.request("/mcp", {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        "mcp-session-id": sessionId,
      },
      body: JSON.stringify(jsonRpcRequest("tools/list", undefined, 7)),
    });
    expect(afterRes.status).toBe(404);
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

  it("Origin チェック: 許可オリジンは通過し、不正な Origin は 403 を返す", async () => {
    expect(isAllowedOrigin("http://localhost:3000")).toBe(true);
    expect(isAllowedOrigin("https://claude.ai")).toBe(true);
    expect(isAllowedOrigin("https://evil.example.com")).toBe(false);

    const blockedRes = await app.request("/mcp", {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        origin: "https://evil.example.com",
      },
      body: JSON.stringify(
        jsonRpcRequest("initialize", {
          protocolVersion: "2025-11-25",
          capabilities: {},
          clientInfo: { name: "vitest", version: "0.0.0" },
        }),
      ),
    });
    expect(blockedRes.status).toBe(403);
  });

  it("INTEL_MCP_BEARER_TOKEN 設定時は不正/未指定トークンを 401 で拒否し、正しいトークンは 200 を返す", async () => {
    const prevToken = process.env.INTEL_MCP_BEARER_TOKEN;
    process.env.INTEL_MCP_BEARER_TOKEN = "super-secret-test-token";
    try {
      vi.resetModules();
      const { app: authedApp } = await import("../src/index.js");

      const unauth = await authedApp.request("/mcp", {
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
      expect(unauth.status).toBe(401);

      const wrongToken = await authedApp.request("/mcp", {
        method: "POST",
        headers: {
          accept: "application/json, text/event-stream",
          "content-type": "application/json",
          authorization: "Bearer wrong-token",
        },
        body: JSON.stringify(
          jsonRpcRequest("initialize", {
            protocolVersion: "2025-11-25",
            capabilities: {},
            clientInfo: { name: "vitest", version: "0.0.0" },
          }),
        ),
      });
      expect(wrongToken.status).toBe(401);

      const { sessionId, response } = await initializeSession(authedApp, {
        authorization: "Bearer super-secret-test-token",
      });
      expect(response.status).toBe(200);
      expect(sessionId).toBeTruthy();
    } finally {
      if (prevToken === undefined) {
        delete process.env.INTEL_MCP_BEARER_TOKEN;
      } else {
        process.env.INTEL_MCP_BEARER_TOKEN = prevToken;
      }
      vi.resetModules();
    }
  });

  it("/health は正常応答を返す", async () => {
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.service).toBe("ssw-workforce-intel-mcp");
    expect(body.version).toBe("1.0.0");
    expect(body.mcpReady).toBe(true);
  });

  it("/.well-known/mcp.json が正しい構造を返す", async () => {
    const res = await app.request("/.well-known/mcp.json");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.name).toBe("ssw-workforce-intel-mcp");
    expect(body.title).toBe("Sugukuru Workforce & Dispatch Intelligence");
    expect(body.title_en).toBe("Sugukuru Workforce & Dispatch Intelligence");
    expect(body.privacy_policy).toBe("/privacy");
    expect(body.terms_of_service).toBe("/terms");
    expect(body.transports).toBeDefined();
    expect(body.capabilities.tools).toBe(true);
  });

  it("/.well-known/openai-apps-challenge は未設定時に 404、設定時に 200 でトークンを返す", async () => {
    const prevToken = process.env.OPENAI_APPS_CHALLENGE;
    try {
      delete process.env.OPENAI_APPS_CHALLENGE;
      const notSetRes = await app.request("/.well-known/openai-apps-challenge");
      expect(notSetRes.status).toBe(404);
      expect(await notSetRes.json()).toEqual({ error: "not_configured" });

      process.env.OPENAI_APPS_CHALLENGE = "  openai-verify-token-abc123  ";
      const setRes = await app.request("/.well-known/openai-apps-challenge");
      expect(setRes.status).toBe(200);
      expect(await setRes.text()).toBe("openai-verify-token-abc123");
    } finally {
      if (prevToken === undefined) {
        delete process.env.OPENAI_APPS_CHALLENGE;
      } else {
        process.env.OPENAI_APPS_CHALLENGE = prevToken;
      }
    }
  });

  it("GET /privacy および GET /terms が HTTP 200 HTML（日本語優先）を返す", async () => {
    const privacyRes = await app.request("/privacy");
    expect(privacyRes.status).toBe(200);
    expect(privacyRes.headers.get("content-type")).toContain("text/html");
    const privacyHtml = await privacyRes.text();
    expect(privacyHtml).toContain("<!DOCTYPE html>");
    expect(privacyHtml).toContain('<html lang="ja">');
    expect(privacyHtml).toContain("Privacy Policy");
    expect(privacyHtml.indexOf("<h2>日本語</h2>")).toBeLessThan(privacyHtml.indexOf("<h2>English"));

    const termsRes = await app.request("/terms");
    expect(termsRes.status).toBe(200);
    expect(termsRes.headers.get("content-type")).toContain("text/html");
    const termsHtml = await termsRes.text();
    expect(termsHtml).toContain("<!DOCTYPE html>");
    expect(termsHtml).toContain('<html lang="ja">');
    expect(termsHtml).toContain("Terms of Use");
    expect(termsHtml.indexOf("<h2>日本語</h2>")).toBeLessThan(termsHtml.indexOf("<h2>English"));
  });

  it("MCP_EDITION=public で GET /docs, /favicon.ico, /assets/app-icon-512.png が HTTP 200 を返す", async () => {
    const prevEdition = process.env.MCP_EDITION;
    process.env.MCP_EDITION = "public";
    try {
      vi.resetModules();
      const { app: publicApp } = await import("../src/index.js");

      const docsRes = await publicApp.request("/docs");
      expect(docsRes.status).toBe(200);
      expect(docsRes.headers.get("content-type")).toContain("text/html");
      const docsHtml = await docsRes.text();
      expect(docsHtml.toLowerCase()).toContain("<!doctype html>");

      const faviconRes = await publicApp.request("/favicon.ico");
      expect(faviconRes.status).toBe(200);
      expect(faviconRes.headers.get("content-type")).toContain("image/png");
      expect((await faviconRes.arrayBuffer()).byteLength).toBeGreaterThan(0);

      const iconRes = await publicApp.request("/assets/app-icon-512.png");
      expect(iconRes.status).toBe(200);
      expect(iconRes.headers.get("content-type")).toContain("image/png");
      expect((await iconRes.arrayBuffer()).byteLength).toBeGreaterThan(0);
    } finally {
      if (prevEdition === undefined) {
        delete process.env.MCP_EDITION;
      } else {
        process.env.MCP_EDITION = prevEdition;
      }
      vi.resetModules();
    }
  });

  it("OPTIONS /mcp CORS preflight が https://claude.ai と https://chatgpt.com に 204 と必要ヘッダーを返す", async () => {
    for (const origin of ["https://claude.ai", "https://chatgpt.com"] as const) {
      const res = await app.request("/mcp", {
        method: "OPTIONS",
        headers: { origin },
      });
      expect(res.status).toBe(204);
      expect(res.headers.get("access-control-allow-origin")).toBe(origin);
      expect(res.headers.get("access-control-allow-methods")).toContain("POST");
      expect(res.headers.get("access-control-expose-headers")).toContain("Mcp-Session-Id");
    }
  });

  it("許可された Origin での POST /mcp 応答に Access-Control-Allow-Origin が付与される", async () => {
    for (const origin of ["https://claude.ai", "https://chatgpt.com"] as const) {
      const { sessionId, response } = await initializeSession(app, { origin });
      expect(response.status).toBe(200);
      expect(sessionId).toBeTruthy();
      expect(response.headers.get("access-control-allow-origin")).toBe(origin);
      expect(response.headers.get("access-control-expose-headers")).toContain("Mcp-Session-Id");
    }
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
