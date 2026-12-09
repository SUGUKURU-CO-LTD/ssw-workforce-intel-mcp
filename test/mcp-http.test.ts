/**
 * /mcp エンドポイントの integration テスト。
 * Integration tests for the /mcp endpoint (Streamable HTTP, tools/call, prompts/get, resources/read, DELETE, Bearer auth, Origin).
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { serve } from "@hono/node-server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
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

  it("unknown session ID はステートレス実行へフォールバックし 200 を返す（削除済みセッションは 404）", async () => {
    const res = await app.request("/mcp", {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        "mcp-session-id": "nonexistent-session-id",
      },
      body: JSON.stringify(jsonRpcRequest("tools/list")),
    });
    expect(res.status).toBe(200);
    const parsed = parseSseOrJson(await res.text(), res.headers.get("content-type")) as {
      result?: { tools?: unknown[] };
    };
    expect(Array.isArray(parsed.result?.tools)).toBe(true);
    expect(parsed.result?.tools?.length).toBe(29);
  });

  it("session 未指定の非 initialize はステートレス実行で 200 を返し、PII もHTTP層で遮断する", async () => {
    const res = await app.request("/mcp", {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
      },
      body: JSON.stringify(jsonRpcRequest("tools/list", undefined, 31)),
    });
    expect(res.status).toBe(200);
    const parsed = parseSseOrJson(await res.text(), res.headers.get("content-type")) as {
      result?: { tools?: unknown[] };
    };
    expect(parsed.result?.tools?.length).toBe(29);

    const piiRes = await app.request("/mcp", {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
      },
      body: JSON.stringify(
        jsonRpcRequest(
          "tools/call",
          {
            name: "intel_get_ssw_stats",
            arguments: { industry: "農業", prefecture: "090-1234-5678" },
          },
          32,
        ),
      ),
    });
    expect(piiRes.status).toBe(200);
    const piiBody = (await piiRes.json()) as {
      result?: { isError?: boolean; content?: Array<{ text?: string }> };
    };
    expect(piiBody.result?.isError).toBe(true);
    expect(piiBody.result?.content?.[0]?.text).toContain("PII detected");

    const batchPiiRes = await app.request("/mcp", {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
      },
      body: JSON.stringify([
        jsonRpcRequest(
          "tools/call",
          {
            name: "intel_get_ssw_stats",
            arguments: { industry: "農業", prefecture: "090-1234-5678" },
          },
          33,
        ),
      ]),
    });
    expect(batchPiiRes.status).toBe(400);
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

  it("GET /mcp（standalone SSE）は x-mcp-enable-sse-stream: 1 でアクティブストリームをカウントし、切断で減算する / GET tracks active streams and decrements on disconnect", async () => {
    const { sessionId } = await initializeSession();

    expect(__getActiveStreamCount(sessionId)).toBe(0);

    const controller = new AbortController();
    const sseResPromise = app.request("/mcp", {
      method: "GET",
      headers: {
        accept: "text/event-stream",
        "mcp-session-id": sessionId,
        "x-mcp-enable-sse-stream": "1",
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

  it("Directory compatibility: Accept が application/json / */* / 未指定でも 406 にならず初期化・tools/list が成功する", async () => {
    for (const acceptHeader of ["application/json", "*/*", undefined] as const) {
      const headers: Record<string, string> = {
        "content-type": "application/json",
      };
      if (acceptHeader !== undefined) {
        headers.accept = acceptHeader;
      }

      const initRes = await app.request("/mcp", {
        method: "POST",
        headers,
        body: JSON.stringify(
          jsonRpcRequest("initialize", {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "directory-probe", version: "1.0.0" },
          }),
        ),
      });
      expect(initRes.status).toBe(200);
      const sessionId = initRes.headers.get("mcp-session-id") ?? "";
      expect(sessionId).toBeTruthy();

      const listRes = await app.request("/mcp", {
        method: "POST",
        headers: {
          ...headers,
          "mcp-session-id": sessionId,
        },
        body: JSON.stringify(jsonRpcRequest("tools/list", {}, 2)),
      });
      expect(listRes.status).toBe(200);
      const listBody = JSON.parse(await listRes.text()) as {
        result?: { tools?: unknown[] };
      };
      expect(listRes.headers.get("content-type")).toContain("application/json");
      expect(listBody.result?.tools).toHaveLength(29);
    }
  });

  it("公開エンドポイント (/, /privacy, /terms, /.well-known/openai-apps-challenge) が ACAO: * を付与する", async () => {
    const rootRes = await app.request("/");
    expect(rootRes.status).toBe(200);
    expect(rootRes.headers.get("access-control-allow-origin")).toBe("*");

    const privacyRes = await app.request("/privacy");
    expect(privacyRes.status).toBe(200);
    expect(privacyRes.headers.get("access-control-allow-origin")).toBe("*");

    const termsRes = await app.request("/terms");
    expect(termsRes.status).toBe(200);
    expect(termsRes.headers.get("access-control-allow-origin")).toBe("*");

    const challengeRes = await app.request("/.well-known/openai-apps-challenge");
    expect(challengeRes.status).toBe(404);
    expect(challengeRes.headers.get("access-control-allow-origin")).toBe("*");

    for (const path of ["/privacy", "/terms", "/docs"] as const) {
      const optRes = await app.request(path, { method: "OPTIONS" });
      expect(optRes.status).toBe(204);
      expect(optRes.headers.get("access-control-allow-origin")).toBe("*");
    }
  });

  it("server.json が Official MCP Registry スキーマ制約（description <= 100文字等）を満たす", () => {
    const raw = readFileSync(resolve(process.cwd(), "server.json"), "utf8");
    const manifest = JSON.parse(raw) as {
      name: string;
      title?: string;
      description: string;
      version: string;
      icons?: Array<{ src: string; mimeType?: string; sizes?: string[] }>;
      remotes?: Array<{ type: string; url: string }>;
    };
    expect(manifest.name).toMatch(/^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/);
    expect(manifest.description.length).toBeGreaterThanOrEqual(1);
    expect(manifest.description.length).toBeLessThanOrEqual(100);
    expect((manifest.title ?? "").length).toBeLessThanOrEqual(100);
    expect(manifest.remotes?.[0]?.type).toBe("streamable-http");
    expect(manifest.remotes?.[0]?.url).toBe(
      "https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp",
    );
    expect(manifest.icons?.[0]?.src).toBe(
      "https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/assets/app-icon-512.png",
    );
  });

  it("公式 @modelcontextprotocol/sdk StreamableHTTPClientTransport で実 HTTP 接続・listTools・callTool が成功する", async () => {
    const server = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" });
    await new Promise<void>((resolveReady) => {
      server.once("listening", () => resolveReady());
    });
    const addr = server.address();
    if (!addr || typeof addr === "string") {
      server.close();
      throw new Error("Expected numeric server address");
    }
    const baseUrl = new URL(`http://127.0.0.1:${addr.port}/mcp`);
    const client = new Client({ name: "sdk-wire-test", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(baseUrl);
    try {
      await client.connect(transport);
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(29);
      const res = await client.callTool({
        name: "intel_get_quota_status",
        arguments: { includeNew2024: true },
      });
      expect(res.isError).toBeFalsy();
      await transport.terminateSession();
    } finally {
      await client.close();
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      });
    }
  });

  it("HEAD /mcp は 200 を返し、OPTIONS /.well-known/mcp.json と OPTIONS /health は 204 + ACAO:* を返す", async () => {
    const headRes = await app.request("/mcp", {
      method: "HEAD",
      headers: { origin: "https://smithery.ai" },
    });
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get("access-control-allow-origin")).toBe("https://smithery.ai");

    for (const path of ["/.well-known/mcp.json", "/health", "/", "/.well-known/openai-apps-challenge"] as const) {
      const optRes = await app.request(path, { method: "OPTIONS" });
      expect(optRes.status).toBe(204);
      expect(optRes.headers.get("access-control-allow-origin")).toBe("*");
    }
  });

  it("GET /.well-known/mcp.json は X-Forwarded-* ヘッダーに基づき絶対 URL の transports を返す", async () => {
    const res = await app.request("/.well-known/mcp.json", {
      headers: {
        "x-forwarded-proto": "https",
        "x-forwarded-host": "japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app",
      },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      transports: Array<{ type: string; url: string }>;
      endpoint?: string;
      privacy_policy_url?: string;
      terms_of_service_url?: string;
    };
    expect(body.transports[0]?.url).toBe(
      "https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp",
    );
    expect(body.endpoint).toBe(
      "https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp",
    );
    expect(body.privacy_policy_url).toBe(
      "https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/privacy",
    );
    expect(body.terms_of_service_url).toBe(
      "https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/terms",
    );
  });

  it("主要ディレクトリ・コンソール Origin および同一オリジン Host からの OPTIONS/POST /mcp を許可し、不正 Origin は引き続き 403 とする", async () => {
    for (const origin of [
      "https://console.anthropic.com",
      "https://smithery.ai",
      "https://glama.ai",
      "https://inspector.modelcontextprotocol.io",
      "https://cursor.com",
    ]) {
      const optRes = await app.request("/mcp", {
        method: "OPTIONS",
        headers: { origin },
      });
      expect(optRes.status).toBe(204);
      expect(optRes.headers.get("access-control-allow-origin")).toBe(origin);
    }

    const sameOriginRes = await app.request("/mcp", {
      method: "OPTIONS",
      headers: {
        origin: "https://custom-deploy.example.com",
        host: "custom-deploy.example.com",
      },
    });
    expect(sameOriginRes.status).toBe(204);
    expect(sameOriginRes.headers.get("access-control-allow-origin")).toBe(
      "https://custom-deploy.example.com",
    );

    const evilRes = await app.request("/mcp", {
      method: "OPTIONS",
      headers: {
        origin: "https://evil.example.com",
        host: "custom-deploy.example.com",
      },
    });
    expect(evilRes.status).toBe(403);
  });

  it("GET /mcp は既定で即座に 405 (Allow: POST, DELETE, OPTIONS) を返し、不正 JSON は 400 (-32700)、将来 MCP-Protocol-Version も正常受理する", async () => {
    const getRes = await app.request("/mcp", {
      method: "GET",
      headers: { accept: "text/event-stream" },
    });
    expect(getRes.status).toBe(405);
    expect(getRes.headers.get("allow")).toContain("POST");
    expect(getRes.headers.get("allow")).toContain("DELETE");

    const badJsonRes = await app.request("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: "{not-valid-json",
    });
    expect(badJsonRes.status).toBe(400);
    const badJsonBody = (await badJsonRes.json()) as { error?: { code?: number } };
    expect(badJsonBody.error?.code).toBe(-32700);

    const futureProtoRes = await app.request("/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "mcp-protocol-version": "2026-06-01",
      },
      body: JSON.stringify(jsonRpcRequest("tools/list", undefined, 40)),
    });
    expect(futureProtoRes.status).toBe(200);
  });

  it("MCP_EDITION=public（Bearer無）では任意 Origin を許可・反射し、Accept: text/html の GET /mcp は /docs へ 302 リダイレクトする", async () => {
    const prevEdition = process.env.MCP_EDITION;
    const prevBearer = process.env.INTEL_MCP_BEARER_TOKEN;
    process.env.MCP_EDITION = "public";
    delete process.env.INTEL_MCP_BEARER_TOKEN;
    try {
      const openOpt = await app.request("/mcp", {
        method: "OPTIONS",
        headers: { origin: "https://any-directory.example.com" },
      });
      expect(openOpt.status).toBe(204);
      expect(openOpt.headers.get("access-control-allow-origin")).toBe(
        "https://any-directory.example.com",
      );

      const openPost = await app.request("/mcp", {
        method: "POST",
        headers: {
          origin: "https://any-directory.example.com",
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify(jsonRpcRequest("tools/list", undefined, 41)),
      });
      expect(openPost.status).toBe(200);
      expect(openPost.headers.get("access-control-allow-origin")).toBe(
        "https://any-directory.example.com",
      );

      const docsRedirect = await app.request("/mcp", {
        method: "GET",
        headers: { accept: "text/html,application/xhtml+xml" },
      });
      expect(docsRedirect.status).toBe(302);
      expect(docsRedirect.headers.get("location")).toBe("/docs");

      // With Bearer token set, strict Origin check returns 403 for unknown origin
      process.env.INTEL_MCP_BEARER_TOKEN = "secret-token";
      const strictOpt = await app.request("/mcp", {
        method: "OPTIONS",
        headers: { origin: "https://any-directory.example.com" },
      });
      expect(strictOpt.status).toBe(403);
    } finally {
      if (prevEdition === undefined) delete process.env.MCP_EDITION;
      else process.env.MCP_EDITION = prevEdition;
      if (prevBearer === undefined) delete process.env.INTEL_MCP_BEARER_TOKEN;
      else process.env.INTEL_MCP_BEARER_TOKEN = prevBearer;
    }
  });

  it("省略可能引数を省いた tools/call が -32602 にならず正常応答する (3ツール)", async () => {
    const { sessionId } = await initializeSession();

    const compRes = await postMcp(
      sessionId,
      "tools/call",
      { name: "intel_get_competition_density", arguments: {} },
      50,
    );
    expect(compRes.res.status).toBe(200);
    expect(compRes.body?.error).toBeUndefined();
    const compResult = compRes.body?.result as {
      isError?: boolean;
      structuredContent?: { industry?: string; rows?: unknown[] };
    };
    expect(compResult.isError).not.toBe(true);
    expect(compResult.structuredContent?.industry).toBe("全分野");
    expect((compResult.structuredContent?.rows ?? []).length).toBeGreaterThan(0);

    const kyushuRes = await postMcp(
      sessionId,
      "tools/call",
      { name: "intel_compare_kyushu_prefectures", arguments: {} },
      51,
    );
    expect(kyushuRes.res.status).toBe(200);
    expect(kyushuRes.body?.error).toBeUndefined();
    const kyushuResult = kyushuRes.body?.result as {
      isError?: boolean;
      structuredContent?: { industry?: string; rows?: unknown[] };
    };
    expect(kyushuResult.isError).not.toBe(true);
    expect(kyushuResult.structuredContent?.industry).toBe("農業");
    expect(kyushuResult.structuredContent?.rows).toHaveLength(7);

    const pitchRes = await postMcp(
      sessionId,
      "tools/call",
      {
        name: "intel_generate_sales_pitch_pack",
        arguments: {
          prefecture: "茨城県",
          cropTypes: ["露地野菜"],
        },
      },
      52,
    );
    expect(pitchRes.res.status).toBe(200);
    expect(pitchRes.body?.error).toBeUndefined();
    const pitchResult = pitchRes.body?.result as {
      isError?: boolean;
      structuredContent?: { targetStartMonth?: string; prefecture?: string };
    };
    expect(pitchResult.isError).not.toBe(true);
    expect(pitchResult.structuredContent?.prefecture).toBe("茨城県");
    expect(pitchResult.structuredContent?.targetStartMonth).toMatch(/^\d{4}-\d{2}$/);
  });

  it("末尾スラッシュ /mcp/ およびルート / が stateful・stateless MCP と OPTIONS/GET を透過処理する", async () => {
    for (const endpoint of ["/mcp/", "/"] as const) {
      const optRes = await app.request(endpoint, {
        method: "OPTIONS",
        headers: { origin: "https://claude.ai" },
      });
      expect(optRes.status).toBe(204);
      expect(optRes.headers.get("access-control-expose-headers")).toContain("Mcp-Session-Id");

      // Stateless tools/list without Mcp-Session-Id
      const statelessRes = await app.request(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify(jsonRpcRequest("tools/list", undefined, 60)),
      });
      expect(statelessRes.status).toBe(200);
      const statelessBody = (await statelessRes.json()) as { result?: { tools?: unknown[] } };
      expect(statelessBody.result?.tools).toHaveLength(29);

      // Stateful initialize -> tools/list -> DELETE
      const initRes = await app.request(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify(
          jsonRpcRequest(
            "initialize",
            {
              protocolVersion: "2025-11-25",
              capabilities: {},
              clientInfo: { name: "alias-test", version: "1.0.0" },
            },
            61,
          ),
        ),
      });
      expect(initRes.status).toBe(200);
      const sid = initRes.headers.get("mcp-session-id") ?? "";
      expect(sid).toBeTruthy();

      const delRes = await app.request(endpoint, {
        method: "DELETE",
        headers: { "mcp-session-id": sid },
      });
      expect(delRes.status).toBe(200);
    }

    // GET / preserves JSON discovery; GET / with SSE probe returns 405; GET /mcp/ returns 405
    const rootDiscovery = await app.request("/", { method: "GET" });
    expect(rootDiscovery.status).toBe(200);
    const rootJson = (await rootDiscovery.json()) as { status?: string; mcp?: string };
    expect(rootJson.status).toBe("ok");
    expect(rootJson.mcp).toBe("/mcp");

    const rootSseProbe = await app.request("/", {
      method: "GET",
      headers: { accept: "text/event-stream" },
    });
    expect(rootSseProbe.status).toBe(405);

    const trailingGet = await app.request("/mcp/", {
      method: "GET",
      headers: { accept: "application/json" },
    });
    expect(trailingGet.status).toBe(405);
  });

  it("セキュリティ整合: /mcp/ と / でも不正 Origin は 403、Bearer 設定時は未認証 401 を返す", async () => {
    for (const endpoint of ["/mcp/", "/"] as const) {
      const badOriginRes = await app.request(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          origin: "https://evil.example.com",
        },
        body: JSON.stringify(jsonRpcRequest("tools/list", undefined, 62)),
      });
      expect(badOriginRes.status).toBe(403);
    }

    const prevToken = process.env.INTEL_MCP_BEARER_TOKEN;
    process.env.INTEL_MCP_BEARER_TOKEN = "alias-secret-token";
    try {
      vi.resetModules();
      const { app: authedApp } = await import("../src/index.js");
      for (const endpoint of ["/mcp/", "/"] as const) {
        const unauthRes = await authedApp.request(endpoint, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify(jsonRpcRequest("tools/list", undefined, 63)),
        });
        expect(unauthRes.status).toBe(401);
      }
    } finally {
      if (prevToken === undefined) delete process.env.INTEL_MCP_BEARER_TOKEN;
      else process.env.INTEL_MCP_BEARER_TOKEN = prevToken;
      vi.resetModules();
    }
  });
});
