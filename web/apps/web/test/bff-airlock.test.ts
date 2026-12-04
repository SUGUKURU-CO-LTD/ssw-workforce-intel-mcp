/**
 * End-to-End Integration & Security Airlock Tests for `@sugukuru/agentic-web` (`bff-airlock.test.ts`).
 *
 * Covers:
 * 1. NFKC Zero-PII rejection (`400`) on `/api/a2ui/surface`, `/api/a2ui/action`, and `/api/agent/a2ui`
 *    (confirming upstream MCP server is NEVER touched when PII is present).
 * 2. Live in-memory end-to-end wiring against Phase 1's Hono `app` (`../../../src/index.ts`)
 *    verifying real A2UI `v1.0` `[createSurface, updateComponents, updateDataModel]`,
 *    `@sugukuru/workforce-a2ui-core` `MessageProcessor` ingestion, and `<50ms` `/api/a2ui/action` patches.
 * 3. Self-contained `"embedded"` fallback mode when external `:8080` is unreachable.
 * 4. Mode 2 Japanese natural-language SSE streaming (`/api/agent/a2ui`) + `12 req / 60s` `429` + `Retry-After`.
 * 5. Zone 1 `/api/leads` `422` statutory minimum-wage block and `200` compliant CRM payload isolation.
 */

import {
  A2UI_WIRE_MIME_TYPE,
  createWorkforceA2uiRuntime,
  extractSseDataPayloads,
  WORKFORCE_PRESET_LIST,
} from "@sugukuru/workforce-a2ui-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimitStore } from "../../../../src/http-security.js";
import { app as phase1HonoApp } from "../../../../src/index.js";
import { GET as getWellKnownMcp } from "../src/app/.well-known/mcp.json/route";
import { POST as postA2uiAction } from "../src/app/api/a2ui/action/route";
import { GET as getA2uiCatalog } from "../src/app/api/a2ui/catalog/route";
import { POST as postA2uiSurface } from "../src/app/api/a2ui/surface/route";
import { POST as postAgentA2uiSse } from "../src/app/api/agent/a2ui/route";
import { POST as postLeadCapture } from "../src/app/api/leads/route";
import { setUpstreamFetchOverride } from "../src/lib/mcp-upstream";
import { resetAgentRateLimitStore } from "../src/lib/rate-limiter";

beforeEach(() => {
  resetRateLimitStore();
  resetAgentRateLimitStore();
  delete process.env.WORKFORCE_UPSTREAM_MODE;

  // Wire BFF upstream directly to Phase 1's Hono `app.fetch` in-process!
  setUpstreamFetchOverride(async (input, init) => {
    const req = input instanceof Request ? input : new Request(String(input), init);
    return phase1HonoApp.fetch(req);
  });
});

afterEach(() => {
  setUpstreamFetchOverride(null);
  resetRateLimitStore();
  resetAgentRateLimitStore();
  delete process.env.WORKFORCE_UPSTREAM_MODE;
});

describe("Layer-2 NFKC Zero-PII Airlock on BFF Routes", () => {
  it("rejects NFKC full-width and ASCII PII with 400 BEFORE calling upstream on /api/a2ui/surface, /api/a2ui/action, and /api/agent/a2ui", async () => {
    const upstreamSpy = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(String(input), init);
      return phase1HonoApp.fetch(req);
    });
    setUpstreamFetchOverride(upstreamSpy);

    // 1. /api/a2ui/surface with full-width NFKC MyNumber
    const surfaceRes = await postA2uiSurface(
      new Request("http://localhost:3000/api/a2ui/surface", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          toolName: "intel_simulate_dispatch_unit_economics",
          arguments: {
            prefecture: "熊本県 マイナンバー １２３４－５６７８－９０１２",
            hourlyRateYen: 1200,
          },
        }),
      }),
    );
    expect(surfaceRes.status).toBe(400);
    const surfaceErr = (await surfaceRes.json()) as { error: string; pattern?: string };
    expect(surfaceErr.error).toBe("PII detected in input");
    expect(surfaceErr.pattern).toBe("myNumber");

    // 2. /api/a2ui/action with full-width Residence Card number
    const actionRes = await postA2uiAction(
      new Request("http://localhost:3000/api/a2ui/action", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          version: "1.0",
          action: {
            name: "recalculate_economics",
            surfaceId: "workforce-simulate-dispatch-unit-economics",
            sourceComponentId: "btn",
            context: {
              prefecture: "宮崎県",
              note: "在留カード ＡＢ１２３４５６７８ＣＤ",
            },
          },
        }),
      }),
    );
    expect(actionRes.status).toBe(400);
    const actionErr = (await actionRes.json()) as { error: string; pattern?: string };
    expect(actionErr.error).toBe("PII detected in input");
    expect(actionErr.pattern).toBe("residenceCardNumber");

    // 3. /api/agent/a2ui with phone number / email in natural-language prompt
    const agentRes = await postAgentA2uiSse(
      new Request("http://localhost:3000/api/agent/a2ui", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.10",
        },
        body: JSON.stringify({
          prompt: "宮崎でピーマン4名を相談したい。電話は ０９０－１２３４－５６７８ です",
        }),
      }),
    );
    expect(agentRes.status).toBe(400);
    const agentErr = (await agentRes.json()) as { error: string; pattern?: string };
    expect(agentErr.error).toBe("PII detected in input");
    expect(agentErr.pattern).toBe("phoneNumber");

    // Confirm ZERO upstream requests escaped the BFF airlock!
    expect(upstreamSpy).not.toHaveBeenCalled();
  });
});

describe("End-to-End Wiring with Phase 1 Hono MCP Server (Mode 1 Fast Path)", () => {
  it("serves /.well-known/mcp.json and /api/a2ui/catalog with CORS and remote upstream mode", async () => {
    const discoveryRes = await getWellKnownMcp();
    expect(discoveryRes.status).toBe(200);
    expect(discoveryRes.headers.get("access-control-allow-origin")).toBe("*");
    expect(discoveryRes.headers.get("x-workforce-upstream-mode")).toBe("remote");

    const doc = (await discoveryRes.json()) as Record<string, unknown>;
    expect(doc.upstreamMode).toBe("remote");
    expect(Array.isArray(doc.ui_resources)).toBe(true);
    expect((doc.ui_resources as unknown[]).length).toBe(5);
    expect(Array.isArray(doc.webmcp_tools)).toBe(true);

    const catRes = await getA2uiCatalog();
    expect(catRes.status).toBe(200);
    const cat = (await catRes.json()) as { version: string };
    expect(cat.version).toBe("1.0");
  });

  it("renders all 5 curated agricultural dispatch presets into v1.0 MessageProcessor and executes <50ms /api/a2ui/action patches", async () => {
    const runtime = createWorkforceA2uiRuntime();

    for (const preset of WORKFORCE_PRESET_LIST) {
      const res = await postA2uiSurface(
        new Request("http://localhost:3000/api/a2ui/surface", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            toolName: preset.toolName,
            arguments: preset.defaultArguments,
            surfaceId: preset.surfaceId,
          }),
        }),
      );

      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain(A2UI_WIRE_MIME_TYPE);
      expect(res.headers.get("x-workforce-upstream-mode")).toBe("remote");

      const messages = (await res.json()) as Array<Record<string, unknown>>;
      expect(messages).toHaveLength(3);
      expect(messages[0]?.version).toBe("1.0");
      expect(messages[0]?.createSurface).toBeDefined();
      expect(messages[1]?.updateComponents).toBeDefined();
      expect(messages[2]?.updateDataModel).toBeDefined();

      const surfaces = runtime.applyMessages(messages);
      expect(surfaces.some((s) => s.id === preset.surfaceId)).toBe(true);
    }

    // Warmup one action patch, then assert <50ms incremental action execution & auto_fix_min_wage
    await postA2uiAction(
      new Request("http://localhost:3000/api/a2ui/action", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          version: "1.0",
          action: {
            name: "recalculate_economics",
            surfaceId: "workforce-simulate-dispatch-unit-economics",
            sourceComponentId: "slider",
            context: {
              prefecture: "熊本県",
              hourlyRateYen: 1050, // Violation (< 1092 JPY FY2026 Kumamoto min wage)
              expectedAnnualStandbyDays: 15,
            },
          },
        }),
      }),
    );

    const t0 = performance.now();
    const fixRes = await postA2uiAction(
      new Request("http://localhost:3000/api/a2ui/action", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          version: "1.0",
          action: {
            name: "auto_fix_min_wage",
            surfaceId: "workforce-simulate-dispatch-unit-economics",
            sourceComponentId: "econ-auto-fix-min-wage-btn",
            context: {
              prefecture: "熊本県",
              minWage2026Yen: 1092,
              hourlyRateYen: 1050,
              expectedAnnualStandbyDays: 15,
            },
          },
        }),
      }),
    );
    const elapsedMs = performance.now() - t0;

    expect(fixRes.status).toBe(200);
    expect(elapsedMs).toBeLessThan(50);
    expect(fixRes.headers.get("content-type")).toContain(A2UI_WIRE_MIME_TYPE);

    const patch = (await fixRes.json()) as Array<{
      version: string;
      updateDataModel: {
        surfaceId: string;
        path: string;
        value: {
          compliance: { minWageViolation: boolean; minWage2026Yen: number };
          inputs: { hourlyRateYen: number };
        };
      };
    }>;
    expect(patch).toHaveLength(1);
    expect(patch[0]?.version).toBe("1.0");
    expect(patch[0]?.updateDataModel.path).toBe("/");
    expect(patch[0]?.updateDataModel.value.inputs.hourlyRateYen).toBe(1092);
    expect(patch[0]?.updateDataModel.value.compliance.minWageViolation).toBe(false);

    runtime.applyMessages(patch);
    runtime.dispose();
  });

  it("falls back cleanly to deterministic embedded engine when external MCP server is unreachable", async () => {
    setUpstreamFetchOverride(async () => {
      throw new TypeError("fetch failed: ECONNREFUSED 127.0.0.1:8080");
    });

    const res = await postA2uiSurface(
      new Request("http://localhost:3000/api/a2ui/surface", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          toolName: "intel_simulate_dispatch_unit_economics",
          arguments: { prefecture: "宮崎県", hourlyRateYen: 1200 },
        }),
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("x-workforce-upstream-mode")).toBe("embedded");
    const msgs = (await res.json()) as unknown[];
    expect(msgs).toHaveLength(3);
  });
});

describe("Mode 2 Natural-Language SSE Streaming & Token-Bucket Rate Limiter", () => {
  it("streams multi-surface v1.0 A2UI SSE frames with 100% MCP-backed statutory numbers and enforces 12 req/60s 429 limit", async () => {
    const sseRes = await postAgentA2uiSse(
      new Request("http://localhost:3000/api/agent/a2ui", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "203.0.113.55",
        },
        body: JSON.stringify({
          prompt: "宮崎で冬ピーマン4名を3月から確保できる？補助金と単価も知りたい",
        }),
      }),
    );

    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
    expect(sseRes.headers.get("x-workforce-upstream-mode")).toBe("remote");

    const rawSse = await sseRes.text();
    const { events } = extractSseDataPayloads(`${rawSse}\n\n`);
    const flatMessages = events.flat();

    // 3 intents matched (leadtime + pricing + subsidy) * 3 v1.0 messages each = 9 messages
    expect(flatMessages.length).toBe(9);

    const createdSurfaceIds = flatMessages
      .filter((m) => m.createSurface !== undefined)
      .map((m) => (m.createSurface as { surfaceId: string }).surfaceId);
    expect(createdSurfaceIds).toEqual([
      "agent-leadtime-surface",
      "agent-economics-surface",
      "agent-subsidy-surface",
    ]);

    // Verify Miyazaki FY2026 minimum wage (1,085 JPY) & 社労士法 disclaimer came straight from MCP DataModel
    const serialized = JSON.stringify(flatMessages);
    expect(serialized).toContain("1085");
    expect(serialized).toContain("社会保険労務士法");

    // Verify token-bucket rate limiter: 12 requests allowed per 60s, 13th returns 429 + Retry-After
    const rateTestIp = "203.0.113.88";
    for (let i = 0; i < 12; i++) {
      const okRes = await postAgentA2uiSse(
        new Request("http://localhost:3000/api/agent/a2ui", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": rateTestIp,
          },
          body: JSON.stringify({ prompt: "熊本県の単価を試算して" }),
        }),
      );
      expect(okRes.status).toBe(200);
    }

    const throttledRes = await postAgentA2uiSse(
      new Request("http://localhost:3000/api/agent/a2ui", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": rateTestIp,
        },
        body: JSON.stringify({ prompt: "熊本県の単価を試算して" }),
      }),
    );
    expect(throttledRes.status).toBe(429);
    expect(Number(throttledRes.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
  });
});

describe("Zone 1 Isolated Lead Capture (/api/leads) & Statutory 422 Block", () => {
  it("blocks leads with HTTP 422 when minWageViolation === true or hourlyRateYen < FY2026 minWage, and returns 200 isolated CRM payload when compliant", async () => {
    const upstreamSpy = vi.fn(async () => new Response("{}"));
    setUpstreamFetchOverride(upstreamSpy);

    // 1. Explicit minWageViolation === true -> 422
    const blockedFlagRes = await postLeadCapture(
      new Request("http://localhost:3000/api/leads", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          companyName: "株式会社テスト農園",
          contactName: "農園 太郎",
          email: "taro@example-farm.jp",
          phone: "096-000-0000",
          prefecture: "熊本県",
          simulationSnapshot: {
            hourlyRateYen: 1050,
            minWage2026Yen: 1092,
            minWageViolation: true,
            headcount: 4,
            recommendedTrack: "lombok_lpk",
          },
        }),
      }),
    );
    expect(blockedFlagRes.status).toBe(422);

    // 2. Spoofed minWageViolation: false but hourlyRateYen < Tokyo FY2026 1280 JPY -> still 422!
    const blockedSpoofRes = await postLeadCapture(
      new Request("http://localhost:3000/api/leads", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          companyName: "東京アグリ株式会社",
          contactName: "山田 花子",
          email: "hanako@example-farm.jp",
          prefecture: "東京都",
          simulationSnapshot: {
            hourlyRateYen: 1200,
            minWage2026Yen: 1100,
            minWageViolation: false,
            headcount: 3,
            recommendedTrack: "domestic_transfer",
          },
        }),
      }),
    );
    expect(blockedSpoofRes.status).toBe(422);

    // 3. Compliant lead -> 200 OK & zero contact PII ever touches MCP upstream
    const compliantRes = await postLeadCapture(
      new Request("http://localhost:3000/api/leads", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          companyName: "株式会社くまもとグリーンファーム",
          contactName: "肥後 健一",
          email: "kenichi@example-farm.jp",
          phone: "096-111-2222",
          prefecture: "熊本県",
          notes: "ミニトマト施設50a・来秋4名希望",
          simulationSnapshot: {
            hourlyRateYen: 1200,
            minWage2026Yen: 1092,
            minWageViolation: false,
            headcount: 4,
            recommendedTrack: "lombok_lpk",
            recommendedBillingRateYen: 1890,
            cropTypes: ["施設園芸", "トマト"],
          },
        }),
      }),
    );
    expect(compliantRes.status).toBe(200);
    const body = (await compliantRes.json()) as {
      ok: boolean;
      leadId: string;
      zone: string;
      supabaseReadyPayload: {
        companies: { name: string; contact_email: string };
        deals: { expected_headcount: number; min_wage_compliant: boolean };
      };
    };
    expect(body.ok).toBe(true);
    expect(body.leadId).toMatch(/^lead_/);
    expect(body.zone).toBe("zone1_isolated_crm");
    expect(body.supabaseReadyPayload.companies.contact_email).toBe("kenichi@example-farm.jp");
    expect(body.supabaseReadyPayload.deals.expected_headcount).toBe(4);
    expect(body.supabaseReadyPayload.deals.min_wage_compliant).toBe(true);

    // Zone 1 isolation proof: zero upstream MCP calls made!
    expect(upstreamSpy).not.toHaveBeenCalled();
  });

  it("falls back cleanly to embedded engine when an unrelated local port returns HTML instead of JSON", async () => {
    setUpstreamFetchOverride(async () =>
      new Response("<!DOCTYPE html><html><body>Unrelated service</body></html>", {
        status: 404,
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
    );

    const surfaceRes = await postA2uiSurface(
      new Request("http://localhost:3000/api/a2ui/surface", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          toolName: "intel_simulate_dispatch_unit_economics",
          arguments: { prefecture: "熊本県", hourlyRateYen: 1200 },
        }),
      }),
    );
    expect(surfaceRes.status).toBe(200);
    expect(surfaceRes.headers.get("x-workforce-upstream-mode")).toBe("embedded");

    const actionRes = await postA2uiAction(
      new Request("http://localhost:3000/api/a2ui/action", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          version: "1.0",
          action: {
            name: "recalculate_economics",
            surfaceId: "workforce-simulate-dispatch-unit-economics",
            sourceComponentId: "slider",
            context: { prefecture: "熊本県", hourlyRateYen: 1200 },
          },
        }),
      }),
    );
    expect(actionRes.status).toBe(200);
    expect(actionRes.headers.get("x-workforce-upstream-mode")).toBe("embedded");
  });
});
