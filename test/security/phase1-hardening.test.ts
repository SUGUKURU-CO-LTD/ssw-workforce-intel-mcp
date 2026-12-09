/**
 * Phase 1 Security, A2UI v1.0, Public-Edition Isolation & UI Hardening Regression Tests.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  A2uiComponentSchema,
  buildA2uiTemplate,
} from "../../src/a2ui/index.js";
import { CsvDataFetcher } from "../../src/adapters/csv-data-fetcher.js";
import {
  __getTrackedIpCount,
  checkRateLimit,
  getClientIp,
  MAX_REQUEST_BODY_BYTES,
  resetRateLimitStore,
} from "../../src/http-security.js";
import { app } from "../../src/index.js";
import {
  __clearSessions,
  __getSessionCount,
} from "../../src/mcp-http.js";
import { createMcpServer } from "../../src/mcp-server.js";
import { dispatchToolCall } from "../../src/tools/register-standard-tool.js";
import { GetQuotaStatusInputSchema } from "../../src/types/intel.js";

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

async function initSession(
  targetApp = app,
  extraHeaders: Record<string, string> = {},
): Promise<{ sessionId: string; status: number }> {
  const res = await targetApp.request("/mcp", {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      ...extraHeaders,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "hardening-test", version: "1.0.0" },
      },
    }),
  });
  return { sessionId: res.headers.get("mcp-session-id") ?? "", status: res.status };
}

afterEach(() => {
  __clearSessions();
  resetRateLimitStore();
});

describe("Critical #1: /mcp strict validation & unknown-field PII rejection", () => {
  it("rejects unknown fields containing PII before SDK validation strips or drops them", async () => {
    const { sessionId } = await initSession();

    const piiValRes = await app.request("/mcp", {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        "mcp-session-id": sessionId,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "intel_get_ssw_stats",
          arguments: {
            industry: "農業",
            unknownExtraField: "1234-5678-9012",
          },
        },
      }),
    });
    expect(piiValRes.status).toBe(200);
    const piiValBody = parseSseOrJson(await piiValRes.text(), piiValRes.headers.get("content-type")) as {
      result?: { isError?: boolean; content?: Array<{ text: string }> };
    };
    expect(piiValBody.result?.isError).toBe(true);
    expect(piiValBody.result?.content?.[0]?.text).toContain("PII detected in input");

    // PII in an unknown object key must also be rejected without echoing raw PII
    const piiKeyRes = await app.request("/mcp", {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        "mcp-session-id": sessionId,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "intel_get_ssw_stats",
          arguments: {
            industry: "農業",
            "leaked@example.com": "harmless",
          },
        },
      }),
    });
    expect(piiKeyRes.status).toBe(200);
    const piiKeyBody = parseSseOrJson(await piiKeyRes.text(), piiKeyRes.headers.get("content-type")) as {
      result?: { isError?: boolean; content?: Array<{ text: string }> };
    };
    expect(piiKeyBody.result?.isError).toBe(true);
    expect(piiKeyBody.result?.content?.[0]?.text).toContain("PII detected in input");
    expect(piiKeyBody.result?.content?.[0]?.text).not.toContain("leaked@example.com");
  });

  it("enforces Zod .strict() on /mcp tools/call and emits additionalProperties: false in tools/list", async () => {
    const { sessionId } = await initSession();

    const listRes = await app.request("/mcp", {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        "mcp-session-id": sessionId,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    });
    const listBody = parseSseOrJson(await listRes.text(), listRes.headers.get("content-type")) as {
      result: { tools: Array<{ name: string; inputSchema: { additionalProperties?: boolean } }> };
    };
    expect(listBody.result.tools).toHaveLength(29);
    for (const tool of listBody.result.tools) {
      expect(tool.inputSchema.additionalProperties, `${tool.name} missing additionalProperties: false`).toBe(false);
    }

    const unknownRes = await app.request("/mcp", {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        "mcp-session-id": sessionId,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "intel_get_ssw_stats",
          arguments: {
            industry: "農業",
            unexpectedKey: "should_be_rejected",
          },
        },
      }),
    });
    const unknownBody = parseSseOrJson(await unknownRes.text(), unknownRes.headers.get("content-type")) as {
      result?: { isError?: boolean };
    };
    expect(unknownBody.result?.isError).toBe(true);
  });
});

describe("Critical #2 & Medium #12: HTTP security, XFF spoofing, FIFO cap, body cap, MAX_SESSIONS, CORS 401", () => {
  it("extracts client IP from rightmost trusted proxy hop and rejects spoofed leftmost XFF", async () => {
    const testApp = new Hono();
    testApp.get("/ip", (c) => c.json({ ip: getClientIp(c) }));

    // Default TRUST_PROXY_HOPS = 1 (Cloud Run GFE): rightmost IP is authoritative
    const spoofed = await testApp.request("/ip", {
      headers: { "x-forwarded-for": "1.2.3.4, 5.6.7.8, 203.0.113.99" },
    });
    expect(await spoofed.json()).toEqual({ ip: "203.0.113.99" });

    // Invalid IP in XFF falls back to valid x-real-ip, else unknown
    const invalidXff = await testApp.request("/ip", {
      headers: { "x-forwarded-for": "not-an-ip", "x-real-ip": "198.51.100.7" },
    });
    expect(await invalidXff.json()).toEqual({ ip: "198.51.100.7" });

    const allInvalid = await testApp.request("/ip", {
      headers: { "x-forwarded-for": "spoofed-garbage", "x-real-ip": "also-garbage" },
    });
    expect(await allInvalid.json()).toEqual({ ip: "unknown" });

    // TRUST_PROXY_HOPS = 2 selects second from right
    const prevHops = process.env.TRUST_PROXY_HOPS;
    process.env.TRUST_PROXY_HOPS = "2";
    try {
      const twoHops = await testApp.request("/ip", {
        headers: { "x-forwarded-for": "1.1.1.1, 203.0.113.10, 198.51.100.20" },
      });
      expect(await twoHops.json()).toEqual({ ip: "203.0.113.10" });
    } finally {
      if (prevHops === undefined) delete process.env.TRUST_PROXY_HOPS;
      else process.env.TRUST_PROXY_HOPS = prevHops;
    }
  });

  it("caps ipRequestTimestamps with O(1) FIFO eviction at MCP_RATE_LIMIT_MAX_IPS", () => {
    const prevMaxIps = process.env.MCP_RATE_LIMIT_MAX_IPS;
    process.env.MCP_RATE_LIMIT_MAX_IPS = "5";
    resetRateLimitStore();
    try {
      for (let i = 0; i < 20; i++) {
        expect(checkRateLimit(`203.0.113.${i}`).allowed).toBe(true);
        expect(__getTrackedIpCount()).toBeLessThanOrEqual(5);
      }
      expect(__getTrackedIpCount()).toBe(5);
    } finally {
      if (prevMaxIps === undefined) delete process.env.MCP_RATE_LIMIT_MAX_IPS;
      else process.env.MCP_RATE_LIMIT_MAX_IPS = prevMaxIps;
      resetRateLimitStore();
    }
  });

  it("runs rate limit BEFORE Bearer auth and includes CORS headers on /mcp 401", async () => {
    const prevToken = process.env.INTEL_MCP_BEARER_TOKEN;
    const prevMax = process.env.MCP_RATE_LIMIT_MAX;
    process.env.INTEL_MCP_BEARER_TOKEN = "hardening-secret-token";
    process.env.MCP_RATE_LIMIT_MAX = "1";
    resetRateLimitStore();
    try {
      vi.resetModules();
      const { app: authedApp } = await import("../../src/index.js");

      // First unauthenticated request gets 401 WITH CORS headers
      const first = await authedApp.request("/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://claude.ai",
          "x-forwarded-for": "203.0.113.77",
        },
        body: "{}",
      });
      expect(first.status).toBe(401);
      expect(first.headers.get("access-control-allow-origin")).toBe("https://claude.ai");

      // Second unauthenticated request from same IP hits 429 BEFORE Bearer 401
      const second = await authedApp.request("/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://claude.ai",
          "x-forwarded-for": "203.0.113.77",
        },
        body: "{}",
      });
      expect(second.status).toBe(429);
      expect(second.headers.get("access-control-allow-origin")).toBe("https://claude.ai");
      expect(second.headers.get("retry-after")).toBeTruthy();

      // Same for /a2ui/catalog: rate limit runs BEFORE Bearer auth
      const a2uiLimited = await authedApp.request("/a2ui/catalog", {
        headers: {
          origin: "https://claude.ai",
          "x-forwarded-for": "203.0.113.77",
        },
      });
      expect(a2uiLimited.status).toBe(429);
    } finally {
      if (prevToken === undefined) delete process.env.INTEL_MCP_BEARER_TOKEN;
      else process.env.INTEL_MCP_BEARER_TOKEN = prevToken;
      if (prevMax === undefined) delete process.env.MCP_RATE_LIMIT_MAX;
      else process.env.MCP_RATE_LIMIT_MAX = prevMax;
      resetRateLimitStore();
      vi.resetModules();
    }
  });

  it("returns 413 Payload Too Large on /mcp, /a2ui/surface, and /a2ui/action when body exceeds 256 KB", async () => {
    const oversized = JSON.stringify({ pad: "x".repeat(MAX_REQUEST_BODY_BYTES + 1024) });

    for (const path of ["/mcp", "/a2ui/surface", "/a2ui/action"] as const) {
      const res = await app.request(path, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://sugu-kuru.co.jp",
        },
        body: oversized,
      });
      expect(res.status, `${path} should reject >256KB body with 413`).toBe(413);
      expect(res.headers.get("access-control-allow-origin")).toBe("https://sugu-kuru.co.jp");
    }
  });

  it("enforces MAX_SESSIONS by evicting oldest idle session and returning 503 if all sessions have active streams", async () => {
    const prevMaxSessions = process.env.MCP_MAX_SESSIONS;
    process.env.MCP_MAX_SESSIONS = "2";
    try {
      const s1 = await initSession();
      const s2 = await initSession();
      expect(s1.status).toBe(200);
      expect(s2.status).toBe(200);
      expect(__getSessionCount()).toBe(2);

      // Initializing a 3rd session evicts oldest idle session (s1)
      const s3 = await initSession();
      expect(s3.status).toBe(200);
      expect(__getSessionCount()).toBe(2);

      // Open SSE streams on both active sessions (s2 & s3)
      const c2 = new AbortController();
      const c3 = new AbortController();
      const sse2 = await app.request("/mcp", {
        method: "GET",
        headers: {
          accept: "text/event-stream",
          "mcp-session-id": s2.sessionId,
          "x-mcp-enable-sse-stream": "1",
        },
        signal: c2.signal,
      });
      const sse3 = await app.request("/mcp", {
        method: "GET",
        headers: {
          accept: "text/event-stream",
          "mcp-session-id": s3.sessionId,
          "x-mcp-enable-sse-stream": "1",
        },
        signal: c3.signal,
      });
      expect(sse2.status).toBe(200);
      expect(sse3.status).toBe(200);

      // Now all sessions have active streams -> 4th initialize must return 503
      const s4 = await initSession();
      expect(s4.status).toBe(503);

      // Clean up streams
      await sse2.body?.getReader().cancel();
      await sse3.body?.getReader().cancel();
      c2.abort();
      c3.abort();
    } finally {
      if (prevMaxSessions === undefined) delete process.env.MCP_MAX_SESSIONS;
      else process.env.MCP_MAX_SESSIONS = prevMaxSessions;
    }
  });
});

describe("High #3, #5, #6 & Medium #10: /a2ui hardening, public license stripping, resources, UI & schema", () => {
  it("validates surfaceId, scans full /a2ui/surface body for PII, and populates Zod defaults in /inputs", async () => {
    const badSurface = await app.request("/a2ui/surface", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        toolName: "intel_get_quota_status",
        arguments: {},
        surfaceId: "../../evil/path<script>",
      }),
    });
    expect(badSurface.status).toBe(400);

    // PII in top-level unexpected field on /a2ui/surface must be rejected
    const topPii = await app.request("/a2ui/surface", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        toolName: "intel_get_quota_status",
        arguments: {},
        note: "my email is leak@example.com",
      }),
    });
    expect(topPii.status).toBe(400);

    // Zod default arguments (e.g. monthlyScheduledHours: 168, targetNetMarginRate: 0.18) must appear in /inputs
    const simRes = await app.request("/a2ui/surface", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        toolName: "intel_simulate_dispatch_unit_economics",
        arguments: { prefecture: "茨城県", hourlyRateYen: 1250 },
      }),
    });
    expect(simRes.status).toBe(200);
    const msgs = (await simRes.json()) as Array<{
      updateDataModel?: { value: { inputs: Record<string, unknown> } };
    }>;
    const inputs = msgs[2].updateDataModel!.value.inputs;
    expect(inputs.monthlyScheduledHours).toBe(168);
    expect(inputs.targetNetMarginRate).toBe(0.18);
  });

  it("preserves full /inputs context on all 3 simulator buttons and supports @accessibility", () => {
    const [, compMsg] = buildA2uiTemplate("intel_simulate_dispatch_unit_economics", "public");
    const comps = compMsg.updateComponents.components;

    for (const btnId of [
      "econ-recalc-btn",
      "econ-confirm-quote-btn",
      "econ-auto-fix-min-wage-btn",
    ] as const) {
      const btn = comps.find((c) => c.id === btnId);
      expect(btn).toBeDefined();
      const ctx = btn?.action?.event.context ?? {};
      expect(ctx.prefecture).toBeDefined();
      expect(ctx.monthlyScheduledHours).toBeDefined();
      expect(ctx.overtimeHoursMonthly).toBeDefined();
      expect(ctx.targetNetMarginRate).toBeDefined();
      expect(ctx.expectedAnnualStandbyDays).toBeDefined();
    }

    expect(
      A2uiComponentSchema.safeParse({
        id: "a11y-btn",
        component: "Button",
        "@accessibility": { label: "確定", description: "見積を確定" },
      }).success,
    ).toBe(true);
  });

  it("throws InvalidParams without echoing input on unknown a2ui surface resource and filters completions by prefix", async () => {
    const { sessionId } = await initSession();

    const unknownRead = await app.request("/mcp", {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        "mcp-session-id": sessionId,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 10,
        method: "resources/read",
        params: { uri: "a2ui://workforce/surface/untrusted_injection_xyz" },
      }),
    });
    const unknownBody = parseSseOrJson(await unknownRead.text(), unknownRead.headers.get("content-type")) as {
      error?: { code: number; message: string };
    };
    expect(unknownBody.error).toBeDefined();
    expect(unknownBody.error?.code).toBe(-32602);
    expect(unknownBody.error?.message).toContain("Unknown tool");
    expect(unknownBody.error?.message).not.toContain("untrusted_injection_xyz");

    const compRes = await app.request("/mcp", {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        "mcp-session-id": sessionId,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 11,
        method: "completion/complete",
        params: {
          ref: { type: "ref/resource", uri: "a2ui://workforce/surface/{toolName}" },
          argument: { name: "toolName", value: "intel_sim" },
        },
      }),
    });
    const compBody = parseSseOrJson(await compRes.text(), compRes.headers.get("content-type")) as {
      result?: { completion?: { values: string[] } };
    };
    expect(compBody.result?.completion?.values).toEqual([
      "intel_simulate_dispatch_unit_economics",
    ]);
  });

  it("strips Proprietary from attribution.license across all 7 tools in public edition", async () => {
    const pubServer = createMcpServer(new CsvDataFetcher(), null, null, null, null, {
      isCsvFallback: true,
      edition: "public",
    });

    const cases: Array<[string, Record<string, unknown>]> = [
      [
        "intel_generate_sales_pitch_pack",
        {
          prefecture: "愛知県",
          cropTypes: ["露地野菜"],
          requestedCount: 5,
          targetStartMonth: "2027-07",
        },
      ],
      [
        "intel_simulate_dispatch_unit_economics",
        { prefecture: "愛知県", cropTypes: ["施設園芸"], hourlyRateYen: 1200 },
      ],
      ["intel_compare_kyushu_prefectures", { industry: "農業" }],
      ["intel_find_branch_candidates", { industry: "農業", topN: 5 }],
      ["intel_forecast_ssw_demand", { industry: "農業", prefecture: "鹿児島県" }],
      ["intel_get_decision_brief", { prefecture: "鹿児島県", industry: "農業" }],
      ["intel_get_regional_dashboard", { prefecture: "鹿児島県", industry: "農業" }],
    ];

    for (const [toolName, args] of cases) {
      const res = await dispatchToolCall(pubServer, toolName, args);
      expect(res.isError, `${toolName} should succeed`).toBeUndefined();
      const attr = res.structuredContent?.attribution as { license?: string } | undefined;
      expect(attr?.license, `${toolName} should have license`).toBeTruthy();
      expect(attr?.license?.toLowerCase(), `${toolName} leaked Proprietary in public edition`).not.toContain(
        "proprietary",
      );
    }
  });

  it("enforces event.source === window.parent across all 5 UI HTML files and 19-field quota schema doc", () => {
    const uiDir = resolve(process.cwd(), "src/ui");
    const uiFiles = [
      "gap-dashboard.html",
      "intel-command.html",
      "market-map.html",
      "pricing-simulator.html",
      "stats-table.html",
    ];
    for (const file of uiFiles) {
      const html = readFileSync(resolve(uiDir, file), "utf-8");
      expect(html, `${file} missing event.source !== window.parent check`).toContain(
        "if (event.source !== window.parent) return;",
      );
    }
    const marketMap = readFileSync(resolve(uiDir, "market-map.html"), "utf-8");
    expect(marketMap).not.toContain("note.textContent = `送信エラー: ${escapeHtml(");

    expect(GetQuotaStatusInputSchema.shape.industry.description).toContain("全 19 分野");
    expect(GetQuotaStatusInputSchema.shape.industry.description).toContain("all 19");
  });
});
