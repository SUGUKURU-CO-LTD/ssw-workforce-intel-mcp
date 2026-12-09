/**
 * Integration tests for:
 * - Stateless A2UI v1.0 HTTP routes (`GET /a2ui/catalog`, `POST /a2ui/surface`, `POST /a2ui/action`)
 * - SSE & JSONL streaming negotiation
 * - Inbound v1.0 `action`, legacy v0.8 `userAction`, and `auto_fix_min_wage`
 * - NFKC Zero-PII rejection (400), Zod `.strict()` rejection (400), unknown tool (404)
 * - CORS preflight `OPTIONS /mcp` & `OPTIONS /a2ui/surface` with `INTEL_MCP_BEARER_TOKEN` set
 * - Rate limiting (`429` + `Retry-After`)
 * - `GET /.well-known/mcp.json` (`Access-Control-Allow-Origin: *`, `ui_resources.length === 5`, `a2ui_endpoints`)
 * - MCP `resources/read` (`a2ui://workforce/catalog`, `a2ui://workforce/surface/{toolName}`)
 * - MCP `tools/list` (`_meta.a2ui` on all 29 tools, `_meta.ui` intact on 10 UI-bound tools)
 * - Opt-in Pattern 1 `_meta.a2ui.includeDataModel` EmbeddedResource
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { registerA2uiHttpRoutes } from "../../src/a2ui/http-routes.js";
import {
  A2UI_MIME_TYPE,
  A2UI_VERSION,
  A2uiAgentToRendererMessageSchema,
  findPublicEditionLeaks,
} from "../../src/a2ui/index.js";
import { CsvDataFetcher } from "../../src/adapters/csv-data-fetcher.js";
import { resetRateLimitStore } from "../../src/http-security.js";
import { app } from "../../src/index.js";
import { __clearSessions } from "../../src/mcp-http.js";
import { createMcpServer } from "../../src/mcp-server.js";
import { dispatchToolCall } from "../../src/tools/register-standard-tool.js";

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

async function initMcpSession(targetApp = app): Promise<string> {
  const res = await targetApp.request("/mcp", {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "a2ui-http-test", version: "1.0.0" },
      },
    }),
  });
  expect(res.status).toBe(200);
  const sessionId = res.headers.get("mcp-session-id") ?? "";
  expect(sessionId).toBeTruthy();

  await targetApp.request("/mcp", {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      "mcp-session-id": sessionId,
    },
    body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
  });

  return sessionId;
}

async function callMcpRpc(
  sessionId: string,
  method: string,
  params: unknown,
  id: number,
  targetApp = app,
): Promise<Record<string, unknown>> {
  const res = await targetApp.request("/mcp", {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      "mcp-session-id": sessionId,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      ...(params !== undefined ? { params } : {}),
    }),
  });
  expect(res.status).toBe(200);
  return parseSseOrJson(await res.text(), res.headers.get("content-type"));
}

afterEach(() => {
  __clearSessions();
  resetRateLimitStore();
});

describe("A2UI v1.0 Stateless HTTP Routes (/a2ui/*)", () => {
  it("GET /a2ui/catalog returns the A2UI v1.0 catalog with CORS headers and blocks unlisted Origin", async () => {
    const res = await app.request("/a2ui/catalog", {
      headers: { origin: "https://sugu-kuru.co.jp" },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(res.headers.get("access-control-allow-origin")).toBe("https://sugu-kuru.co.jp");

    const catalog = (await res.json()) as Record<string, unknown>;
    expect(catalog.version).toBe(A2UI_VERSION);
    expect(catalog.mimeType).toBe(A2UI_MIME_TYPE);
    expect(catalog.components).toBeDefined();
    expect(catalog.actions).toBeDefined();

    const blocked = await app.request("/a2ui/catalog", {
      headers: { origin: "https://evil.example.com" },
    });
    expect(blocked.status).toBe(403);
  });

  it("POST /a2ui/surface returns JSON (application/a2ui+json), SSE, and JSONL formats cleanly", async () => {
    const payload = {
      toolName: "intel_simulate_dispatch_unit_economics",
      arguments: {
        prefecture: "鹿児島県",
        cropTypes: ["さつまいも"],
        hourlyRateYen: 1200,
      },
      surfaceId: "custom-pricing-surface",
    };

    // 1. Default JSON (`application/a2ui+json`)
    const jsonRes = await app.request("/a2ui/surface", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://sugu-kuru.co.jp",
      },
      body: JSON.stringify(payload),
    });
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.headers.get("content-type")).toContain(A2UI_MIME_TYPE);
    expect(jsonRes.headers.get("access-control-allow-origin")).toBe("https://sugu-kuru.co.jp");
    const jsonMessages = (await jsonRes.json()) as unknown[];
    expect(jsonMessages).toHaveLength(3);
    for (const msg of jsonMessages) {
      expect(A2uiAgentToRendererMessageSchema.safeParse(msg).success).toBe(true);
    }
    expect((jsonMessages[0] as { createSurface: { surfaceId: string } }).createSurface.surfaceId).toBe(
      "custom-pricing-surface",
    );

    // 2. SSE via `stream: true`
    const sseRes = await app.request("/a2ui/surface", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://portal.sugu-kuru.co.jp",
      },
      body: JSON.stringify({ ...payload, stream: true }),
    });
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
    expect(sseRes.headers.get("access-control-allow-origin")).toBe("https://portal.sugu-kuru.co.jp");
    const sseText = await sseRes.text();
    const sseFrames = sseText
      .split("\n\n")
      .map((chunk) => chunk.trim())
      .filter((chunk) => chunk.startsWith("data: "))
      .map((chunk) => JSON.parse(chunk.slice(6)));
    expect(sseFrames).toHaveLength(3);
    for (const frame of sseFrames) {
      expect(A2uiAgentToRendererMessageSchema.safeParse(frame).success).toBe(true);
    }

    // 3. SSE via `Accept: text/event-stream`
    const sseAcceptRes = await app.request("/a2ui/surface", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "text/event-stream",
      },
      body: JSON.stringify(payload),
    });
    expect(sseAcceptRes.status).toBe(200);
    expect(sseAcceptRes.headers.get("content-type")).toContain("text/event-stream");

    // 4. JSONL via `Accept: application/x-ndjson`
    const ndjsonRes = await app.request("/a2ui/surface", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/x-ndjson",
      },
      body: JSON.stringify(payload),
    });
    expect(ndjsonRes.status).toBe(200);
    expect(ndjsonRes.headers.get("content-type")).toContain("application/x-ndjson");
    const lines = (await ndjsonRes.text())
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    expect(lines).toHaveLength(3);
    for (const line of lines) {
      expect(A2uiAgentToRendererMessageSchema.safeParse(line).success).toBe(true);
    }
  });

  it("POST /a2ui/surface returns 404 for unknown toolName and 400 for NFKC PII or invalid args", async () => {
    const notFound = await app.request("/a2ui/surface", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://sugu-kuru.co.jp" },
      body: JSON.stringify({ toolName: "intel_nonexistent_tool", arguments: {} }),
    });
    expect(notFound.status).toBe(404);
    expect(notFound.headers.get("access-control-allow-origin")).toBe("https://sugu-kuru.co.jp");

    // Full-width NFKC MyNumber must be rejected with 400
    const piiRes = await app.request("/a2ui/surface", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://sugu-kuru.co.jp" },
      body: JSON.stringify({
        toolName: "intel_validate_hypothesis",
        arguments: {
          hypothesis: "マイナンバー １２３４－５６７８－９０１２ の検証",
        },
      }),
    });
    expect(piiRes.status).toBe(400);
    expect(piiRes.headers.get("access-control-allow-origin")).toBe("https://sugu-kuru.co.jp");
    const piiBody = (await piiRes.json()) as { detail?: { error?: string } };
    expect(piiBody.detail?.error).toContain("PII");

    // Unknown extra argument key rejected by Zod .strict()
    const strictRes = await app.request("/a2ui/surface", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        toolName: "intel_simulate_dispatch_unit_economics",
        arguments: {
          prefecture: "鹿児島県",
          cropTypes: ["さつまいも"],
          hourlyRateYen: 1200,
          unexpectedField: "should_fail",
        },
      }),
    });
    expect(strictRes.status).toBe(400);
  });

  it("POST /a2ui/action handles canonical v1.0 action, legacy v0.8 userAction, auto_fix_min_wage, and NFKC PII rejection", async () => {
    // 1. Canonical v1.0 action (`recalculate_economics`)
    const v1Res = await app.request("/a2ui/action", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://sugu-kuru.co.jp" },
      body: JSON.stringify({
        version: "1.0",
        action: {
          name: "recalculate_economics",
          surfaceId: "workforce-simulate-dispatch-unit-economics",
          sourceComponentId: "recalc-btn",
          context: {
            prefecture: "愛知県",
            cropTypes: ["施設園芸"],
            hourlyRateYen: 1300,
          },
        },
      }),
    });
    expect(v1Res.status).toBe(200);
    expect(v1Res.headers.get("content-type")).toContain(A2UI_MIME_TYPE);
    const v1Patch = (await v1Res.json()) as Array<{
      version: string;
      updateDataModel: { surfaceId: string; path: string; value: Record<string, unknown> };
    }>;
    expect(v1Patch).toHaveLength(1);
    expect(A2uiAgentToRendererMessageSchema.safeParse(v1Patch[0]).success).toBe(true);
    expect(v1Patch[0].updateDataModel.surfaceId).toBe("workforce-simulate-dispatch-unit-economics");
    expect(v1Patch[0].updateDataModel.path).toBe("/");

    // 2. Legacy v0.8 `userAction`
    const v08Res = await app.request("/a2ui/action", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        userAction: {
          name: "recalculate_economics",
          surfaceId: "legacy-surface-1",
          sourceComponentId: "recalc-btn",
          context: {
            prefecture: "熊本県",
            cropTypes: ["露地野菜"],
            hourlyRateYen: 1200,
          },
        },
      }),
    });
    expect(v08Res.status).toBe(200);
    const v08Patch = (await v08Res.json()) as Array<{
      updateDataModel: { surfaceId: string };
    }>;
    expect(v08Patch).toHaveLength(1);
    expect(v08Patch[0].updateDataModel.surfaceId).toBe("legacy-surface-1");

    // 3. `auto_fix_min_wage` action fixes FY2026 minimum wage violation (chained from live surface response)
    const violatedRes = await app.request("/a2ui/surface", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        toolName: "intel_simulate_dispatch_unit_economics",
        arguments: {
          prefecture: "東京都",
          cropTypes: ["施設園芸"],
          hourlyRateYen: 900,
        },
        surfaceId: "tokyo-pricing",
      }),
    });
    expect(violatedRes.status).toBe(200);
    const violatedMsgs = (await violatedRes.json()) as Array<{
      updateDataModel?: { value: { compliance: { minWageViolation: boolean; minWage2026Yen: number } } };
    }>;
    const violatedCompliance = violatedMsgs[2].updateDataModel!.value.compliance;
    expect(violatedCompliance.minWageViolation).toBe(true);
    const actualTokyoMinWage = violatedCompliance.minWage2026Yen;

    const autoFixRes = await app.request("/a2ui/action", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        version: "1.0",
        action: {
          name: "auto_fix_min_wage",
          surfaceId: "tokyo-pricing",
          sourceComponentId: "auto-fix-btn",
          context: {
            prefecture: "東京都",
            cropTypes: ["施設園芸"],
            hourlyRateYen: 900,
            minWage2026Yen: actualTokyoMinWage,
          },
        },
      }),
    });
    expect(autoFixRes.status).toBe(200);
    const autoFixPatch = (await autoFixRes.json()) as Array<{
      updateDataModel: { value: { compliance: { minWageViolation: boolean }; inputs: { hourlyRateYen: number } } };
    }>;
    expect(autoFixPatch).toHaveLength(1);
    expect(autoFixPatch[0].updateDataModel.value.inputs.hourlyRateYen).toBeGreaterThanOrEqual(
      actualTokyoMinWage,
    );
    expect(autoFixPatch[0].updateDataModel.value.compliance.minWageViolation).toBe(false);

    // 4. NFKC PII rejection in action payload -> 400
    const piiActionRes = await app.request("/a2ui/action", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        version: "1.0",
        action: {
          name: "recalculate_economics",
          surfaceId: "s1",
          sourceComponentId: "btn",
          userMessage: "連絡先 ｔｅｓｔ＠ｅｘａｍｐｌｅ．ｃｏｍ",
          context: {
            prefecture: "東京都",
            cropTypes: ["施設園芸"],
            hourlyRateYen: 1300,
          },
        },
      }),
    });
    expect(piiActionRes.status).toBe(400);
  });

  it("allows OPTIONS /mcp and OPTIONS /a2ui/surface CORS preflight with 204 even when INTEL_MCP_BEARER_TOKEN is set", async () => {
    const prevToken = process.env.INTEL_MCP_BEARER_TOKEN;
    process.env.INTEL_MCP_BEARER_TOKEN = "secret-phase1-token";
    try {
      vi.resetModules();
      const { app: authedApp } = await import("../../src/index.js");

      // OPTIONS /mcp without Authorization must succeed with 204 + CORS
      const mcpOpt = await authedApp.request("/mcp", {
        method: "OPTIONS",
        headers: { origin: "https://sugu-kuru.co.jp" },
      });
      expect(mcpOpt.status).toBe(204);
      expect(mcpOpt.headers.get("access-control-allow-origin")).toBe("https://sugu-kuru.co.jp");
      expect(mcpOpt.headers.get("access-control-allow-headers")).toContain("Authorization");

      // OPTIONS /a2ui/surface without Authorization must succeed with 204 + CORS
      const a2uiOpt = await authedApp.request("/a2ui/surface", {
        method: "OPTIONS",
        headers: { origin: "https://sugu-kuru.co.jp" },
      });
      expect(a2uiOpt.status).toBe(204);
      expect(a2uiOpt.headers.get("access-control-allow-origin")).toBe("https://sugu-kuru.co.jp");

      // POST /a2ui/surface without Bearer token must return 401 with CORS headers
      const unauth = await authedApp.request("/a2ui/surface", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://sugu-kuru.co.jp",
        },
        body: JSON.stringify({
          toolName: "intel_get_ssw_stats",
          arguments: { industry: "農業" },
        }),
      });
      expect(unauth.status).toBe(401);
      expect(unauth.headers.get("access-control-allow-origin")).toBe("https://sugu-kuru.co.jp");

      // POST /a2ui/surface with valid Bearer token must return 200
      const authed = await authedApp.request("/a2ui/surface", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://sugu-kuru.co.jp",
          authorization: "Bearer secret-phase1-token",
        },
        body: JSON.stringify({
          toolName: "intel_get_ssw_stats",
          arguments: { industry: "農業" },
        }),
      });
      expect(authed.status).toBe(200);
    } finally {
      if (prevToken === undefined) {
        delete process.env.INTEL_MCP_BEARER_TOKEN;
      } else {
        process.env.INTEL_MCP_BEARER_TOKEN = prevToken;
      }
      vi.resetModules();
    }
  });

  it("enforces per-IP rate limiting (429 + Retry-After + CORS) on /a2ui/*", async () => {
    const prevMax = process.env.MCP_RATE_LIMIT_MAX;
    process.env.MCP_RATE_LIMIT_MAX = "2";
    resetRateLimitStore();
    try {
      const headers = {
        origin: "https://sugu-kuru.co.jp",
        "x-forwarded-for": "203.0.113.42",
      };
      expect((await app.request("/a2ui/catalog", { headers })).status).toBe(200);
      expect((await app.request("/a2ui/catalog", { headers })).status).toBe(200);

      const limited = await app.request("/a2ui/catalog", { headers });
      expect(limited.status).toBe(429);
      expect(limited.headers.get("retry-after")).toBeTruthy();
      expect(limited.headers.get("access-control-allow-origin")).toBe("https://sugu-kuru.co.jp");
    } finally {
      if (prevMax === undefined) {
        delete process.env.MCP_RATE_LIMIT_MAX;
      } else {
        process.env.MCP_RATE_LIMIT_MAX = prevMax;
      }
      resetRateLimitStore();
    }
  });

  it("exposes Access-Control-Allow-Origin: * on GET /health and GET /.well-known/mcp.json plus a2ui_resources & a2ui_endpoints", async () => {
    const healthRes = await app.request("/health");
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get("access-control-allow-origin")).toBe("*");

    const wkRes = await app.request("/.well-known/mcp.json");
    expect(wkRes.status).toBe(200);
    expect(wkRes.headers.get("access-control-allow-origin")).toBe("*");

    const wk = (await wkRes.json()) as {
      ui_resources: string[];
      a2ui_resources: string[];
      a2ui_endpoints: {
        version: string;
        mime_type: string;
        catalog: string;
        surface: string;
        action: string;
      };
    };
    expect(wk.ui_resources).toHaveLength(5);
    expect(wk.a2ui_resources).toEqual([
      "a2ui://workforce/catalog",
      "a2ui://workforce/surface/{toolName}",
    ]);
    expect(wk.a2ui_endpoints).toEqual({
      version: "1.0",
      mime_type: "application/a2ui+json",
      catalog: "/a2ui/catalog",
      surface: "/a2ui/surface",
      action: "/a2ui/action",
    });
  });

  it("serves a2ui://workforce/catalog and a2ui://workforce/surface/{toolName} via MCP resources/read, exposes _meta.a2ui on all 29 tools, and supports opt-in Pattern 1 EmbeddedResource", async () => {
    const sessionId = await initMcpSession();

    // 1. tools/list: all 29 tools have _meta.a2ui; 10 UI-bound tools preserve _meta.ui
    const toolsResp = (await callMcpRpc(sessionId, "tools/list", {}, 2)) as {
      result: {
        tools: Array<{
          name: string;
          _meta?: {
            ui?: { resourceUri: string };
            a2ui?: { resourceUri: string; mimeType: string; version: string };
          };
        }>;
      };
    };
    const tools = toolsResp.result.tools;
    expect(tools).toHaveLength(29);
    for (const tool of tools) {
      expect(tool._meta?.a2ui).toEqual({
        resourceUri: `a2ui://workforce/surface/${tool.name}`,
        mimeType: A2UI_MIME_TYPE,
        version: A2UI_VERSION,
      });
    }
    const uiBoundTools = tools.filter((t) => t._meta?.ui?.resourceUri?.startsWith("ui://"));
    expect(uiBoundTools).toHaveLength(10);

    // 2. resources/read a2ui://workforce/catalog
    const catResp = (await callMcpRpc(
      sessionId,
      "resources/read",
      { uri: "a2ui://workforce/catalog" },
      3,
    )) as {
      result: { contents: Array<{ uri: string; mimeType: string; text: string }> };
    };
    expect(catResp.result.contents[0].uri).toBe("a2ui://workforce/catalog");
    expect(catResp.result.contents[0].mimeType).toBe("application/json");
    const parsedCat = JSON.parse(catResp.result.contents[0].text) as { version: string };
    expect(parsedCat.version).toBe(A2UI_VERSION);

    // 3. resources/read a2ui://workforce/surface/intel_simulate_dispatch_unit_economics
    const surfResp = (await callMcpRpc(
      sessionId,
      "resources/read",
      { uri: "a2ui://workforce/surface/intel_simulate_dispatch_unit_economics" },
      4,
    )) as {
      result: { contents: Array<{ uri: string; mimeType: string; text: string }> };
    };
    expect(surfResp.result.contents[0].uri).toBe(
      "a2ui://workforce/surface/intel_simulate_dispatch_unit_economics",
    );
    expect(surfResp.result.contents[0].mimeType).toBe(A2UI_MIME_TYPE);
    const parsedTemplate = JSON.parse(surfResp.result.contents[0].text) as unknown[];
    expect(parsedTemplate).toHaveLength(2);
    for (const msg of parsedTemplate) {
      expect(A2uiAgentToRendererMessageSchema.safeParse(msg).success).toBe(true);
    }

    // 4. Opt-in Pattern 1 EmbeddedResource (`_meta.a2ui.includeDataModel: true`)
    const pubServer = createMcpServer(new CsvDataFetcher(), null, null, null, null, {
      isCsvFallback: true,
      edition: "public",
    });
    const args = {
      prefecture: "鹿児島県",
      cropTypes: ["さつまいも"],
      hourlyRateYen: 1200,
    };

    // Without opt-in: exact existing single text block
    const defaultCall = await dispatchToolCall(
      pubServer,
      "intel_simulate_dispatch_unit_economics",
      args,
    );
    expect(defaultCall.isError).toBeUndefined();
    expect(defaultCall.content).toHaveLength(1);
    expect(defaultCall.content[0].type).toBe("text");

    // With opt-in: appends EmbeddedResource with [updateDataModel] & audience: ["user"]
    const optInCall = await dispatchToolCall(
      pubServer,
      "intel_simulate_dispatch_unit_economics",
      args,
      { _meta: { a2ui: { includeDataModel: true } } },
    );
    expect(optInCall.isError).toBeUndefined();
    expect(optInCall.content).toHaveLength(2);
    const embedded = optInCall.content[1];
    expect(embedded.type).toBe("resource");
    if (embedded.type === "resource") {
      expect(embedded.resource.uri).toBe(
        "a2ui://workforce/surface/intel_simulate_dispatch_unit_economics/data",
      );
      expect(embedded.resource.mimeType).toBe(A2UI_MIME_TYPE);
      expect(embedded.annotations?.audience).toEqual(["user"]);
      const patch = JSON.parse(embedded.resource.text) as unknown[];
      expect(patch).toHaveLength(1);
      expect(A2uiAgentToRendererMessageSchema.safeParse(patch[0]).success).toBe(true);
      expect(findPublicEditionLeaks(patch)).toEqual([]);
    }
  });

  it("emits zero proprietary strings from GET /a2ui/catalog and POST /a2ui/surface under MCP_EDITION=public", async () => {
    const prevEdition = process.env.MCP_EDITION;
    process.env.MCP_EDITION = "public";
    try {
      vi.resetModules();
      const { app: publicApp } = await import("../../src/index.js");

      const catRes = await publicApp.request("/a2ui/catalog", {
        headers: { origin: "https://claude.ai" },
      });
      expect(catRes.status).toBe(200);
      const catText = await catRes.text();
      expect(findPublicEditionLeaks(catText)).toEqual([]);
      expect(JSON.parse(catText).catalogId).toBe("urn:japan-foreign-workforce-data:a2ui:v1:catalog");

      const surfRes = await publicApp.request("/a2ui/surface", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://claude.ai",
        },
        body: JSON.stringify({
          toolName: "intel_generate_sales_pitch_pack",
          arguments: {
            prefecture: "愛知県",
            cropTypes: ["露地野菜"],
            requestedCount: 5,
            targetStartMonth: "2027-07",
          },
        }),
      });
      expect(surfRes.status).toBe(200);
      const surfText = await surfRes.text();
      expect(findPublicEditionLeaks(surfText)).toEqual([]);
    } finally {
      if (prevEdition === undefined) {
        delete process.env.MCP_EDITION;
      } else {
        process.env.MCP_EDITION = prevEdition;
      }
      vi.resetModules();
    }
  });

  it("allows open third-party CORS on /a2ui/catalog & OPTIONS /a2ui/surface in unauthenticated MCP_EDITION=public mode", async () => {
    const prevEdition = process.env.MCP_EDITION;
    const prevToken = process.env.INTEL_MCP_BEARER_TOKEN;
    process.env.MCP_EDITION = "public";
    delete process.env.INTEL_MCP_BEARER_TOKEN;
    try {
      vi.resetModules();
      const { app: publicApp } = await import("../../src/index.js");

      // Third-party Origin on GET /a2ui/catalog -> 200 with reflected ACAO + ACEH
      const thirdPartyCat = await publicApp.request("/a2ui/catalog", {
        headers: { origin: "https://partner-embed.example.com" },
      });
      expect(thirdPartyCat.status).toBe(200);
      expect(thirdPartyCat.headers.get("access-control-allow-origin")).toBe(
        "https://partner-embed.example.com",
      );
      expect(thirdPartyCat.headers.get("access-control-expose-headers")).toContain("Mcp-Session-Id");
      expect(thirdPartyCat.headers.get("vary")).toContain("Origin");

      // Missing Origin on GET /a2ui/catalog -> 200 with Access-Control-Allow-Origin: *
      const wildcardCat = await publicApp.request("/a2ui/catalog");
      expect(wildcardCat.status).toBe(200);
      expect(wildcardCat.headers.get("access-control-allow-origin")).toBe("*");

      // Third-party Origin on OPTIONS /a2ui/surface -> 204 preflight with reflected ACAO
      const optSurface = await publicApp.request("/a2ui/surface", {
        method: "OPTIONS",
        headers: { origin: "https://partner-embed.example.com" },
      });
      expect(optSurface.status).toBe(204);
      expect(optSurface.headers.get("access-control-allow-origin")).toBe(
        "https://partner-embed.example.com",
      );
      expect(optSurface.headers.get("access-control-expose-headers")).toContain("Mcp-Session-Id");
    } finally {
      if (prevEdition === undefined) {
        delete process.env.MCP_EDITION;
      } else {
        process.env.MCP_EDITION = prevEdition;
      }
      if (prevToken === undefined) {
        delete process.env.INTEL_MCP_BEARER_TOKEN;
      } else {
        process.env.INTEL_MCP_BEARER_TOKEN = prevToken;
      }
      vi.resetModules();
    }
  });

  it("enforces strict origin allowlist when registerA2uiHttpRoutes uses sugukuru edition or explicit bearerToken even if process.env.MCP_EDITION=public", async () => {
    const prevEdition = process.env.MCP_EDITION;
    const prevToken = process.env.INTEL_MCP_BEARER_TOKEN;
    process.env.MCP_EDITION = "public";
    delete process.env.INTEL_MCP_BEARER_TOKEN;
    try {
      const server = createMcpServer(new CsvDataFetcher(), null, null, null, null, {
        isCsvFallback: true,
        edition: "sugukuru",
      });

      const sugukuruApp = new Hono();
      registerA2uiHttpRoutes(sugukuruApp, { server, edition: "sugukuru" });
      const sugukuruBlocked = await sugukuruApp.request("/a2ui/catalog", {
        headers: { origin: "https://evil.example.com" },
      });
      expect(sugukuruBlocked.status).toBe(403);

      const bearerApp = new Hono();
      registerA2uiHttpRoutes(bearerApp, {
        server,
        edition: "public",
        bearerToken: "explicit-route-token",
      });
      const bearerBlocked = await bearerApp.request("/a2ui/catalog", {
        headers: {
          origin: "https://evil.example.com",
          authorization: "Bearer explicit-route-token",
        },
      });
      expect(bearerBlocked.status).toBe(403);
    } finally {
      if (prevEdition === undefined) {
        delete process.env.MCP_EDITION;
      } else {
        process.env.MCP_EDITION = prevEdition;
      }
      if (prevToken === undefined) {
        delete process.env.INTEL_MCP_BEARER_TOKEN;
      } else {
        process.env.INTEL_MCP_BEARER_TOKEN = prevToken;
      }
    }
  });
});
