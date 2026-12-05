/**
 * End-to-End Integration & Security Airlock Tests for `@sugukuru/agentic-web` (`bff-airlock.test.ts`).
 *
 * Covers:
 * 1. NFKC Zero-PII rejection (`400`) on `/api/a2ui/surface`, `/api/a2ui/action`, and `/api/agent/a2ui`
 *    (confirming upstream MCP server is NEVER touched when PII is present).
 * 2. Live in-memory end-to-end wiring against Phase 1's Hono `app` (`../../../src/index.ts`)
 *    verifying real A2UI `v1.0` `[createSurface, updateComponents, updateDataModel]`,
 *    `@sugukuru/workforce-a2ui-core` `MessageProcessor` ingestion, and `<50ms` `/api/a2ui/action` patches.
 * 3. Self-contained `"embedded"` fallback mode when external `:8081` is unreachable.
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
import {
  OPTIONS as optionsA2uiAction,
  POST as postA2uiAction,
} from "../src/app/api/a2ui/action/route";
import {
  GET as getA2uiCatalog,
  OPTIONS as optionsA2uiCatalog,
} from "../src/app/api/a2ui/catalog/route";
import {
  OPTIONS as optionsA2uiSurface,
  POST as postA2uiSurface,
} from "../src/app/api/a2ui/surface/route";
import {
  OPTIONS as optionsAgentA2uiSse,
  POST as postAgentA2uiSse,
} from "../src/app/api/agent/a2ui/route";
import { getZone1LeadRecord, resetZone1LeadStore } from "../src/app/api/leads/lead-store";
import { POST as postLeadCapture } from "../src/app/api/leads/route";
import { routeEmployerPromptToSurfaces } from "../src/lib/agent-intent-router";
import {
  buildEmbeddedActionPatch,
  buildEmbeddedSurfaceMessages,
} from "../src/lib/embedded-a2ui-engine";
import { setUpstreamFetchOverride } from "../src/lib/mcp-upstream";
import {
  checkRouteRateLimit,
  extractClientIp,
  getRateLimitBucketCount,
  MAX_BUCKETS,
  resetAgentRateLimitStore,
} from "../src/lib/rate-limiter";

beforeEach(() => {
  resetRateLimitStore();
  resetAgentRateLimitStore();
  resetZone1LeadStore();
  delete process.env.WORKFORCE_UPSTREAM_MODE;
  delete process.env.REQUIRE_DURABLE_LEAD_STORE;
  delete process.env.TRUST_PROXY_HOPS;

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
  resetZone1LeadStore();
  delete process.env.WORKFORCE_UPSTREAM_MODE;
  delete process.env.REQUIRE_DURABLE_LEAD_STORE;
  delete process.env.TRUST_PROXY_HOPS;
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
      throw new TypeError("fetch failed: ECONNREFUSED 127.0.0.1:8081");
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
    const body = (await compliantRes.json()) as Record<string, unknown>;
    expect(body.ok).toBe(true);
    expect(String(body.leadId)).toMatch(/^lead_/);
    expect(body.zone).toBe("zone1_isolated_crm");
    expect(body.minWageCompliant).toBe(true);
    expect(body.headcount).toBe(4);
    // H4: Internal schema (`supabaseReadyPayload`) and contact PII MUST NOT be echoed in public HTTP response
    expect("supabaseReadyPayload" in body).toBe(false);
    const serializedResp = JSON.stringify(body);
    expect(serializedResp).not.toContain("kenichi@example-farm.jp");
    expect(serializedResp).not.toContain("096-111-2222");
    expect(serializedResp).not.toContain("肥後 健一");

    // Verify lead was persisted in Zone 1 bounded store
    const stored = getZone1LeadRecord(String(body.leadId));
    expect(stored).toBeDefined();
    expect(stored?.email).toBe("kenichi@example-farm.jp");
    expect(stored?.headcount).toBe(4);

    // Zone 1 isolation proof: zero upstream MCP calls made!
    expect(upstreamSpy).not.toHaveBeenCalled();
  });

  it("enforces H1/H4 on /api/leads: rejects unknown prefecture with 400 and fails closed with 503 when REQUIRE_DURABLE_LEAD_STORE=true", async () => {
    // Unknown prefecture -> 400 (never fall back to client minWage2026Yen)
    const badPrefRes = await postLeadCapture(
      new Request("http://localhost:3000/api/leads", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.71" },
        body: JSON.stringify({
          companyName: "架空ファーム",
          contactName: "テスト 太郎",
          email: "test@example.jp",
          prefecture: "架空県",
          simulationSnapshot: {
            hourlyRateYen: 900,
            minWage2026Yen: 800,
            minWageViolation: false,
            headcount: 2,
            recommendedTrack: "lombok_lpk",
          },
        }),
      }),
    );
    expect(badPrefRes.status).toBe(400);
    const badPrefBody = (await badPrefRes.json()) as { error: string };
    expect(badPrefBody.error).toBe("invalid_prefecture");

    // REQUIRE_DURABLE_LEAD_STORE=true without Supabase env -> 503 fail closed
    process.env.REQUIRE_DURABLE_LEAD_STORE = "true";
    const failClosedRes = await postLeadCapture(
      new Request("http://localhost:3000/api/leads", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.72" },
        body: JSON.stringify({
          companyName: "株式会社テスト農園",
          contactName: "肥後 健一",
          email: "kenichi@example-farm.jp",
          prefecture: "熊本県",
          simulationSnapshot: {
            hourlyRateYen: 1200,
            minWage2026Yen: 1092,
            minWageViolation: false,
            headcount: 4,
            recommendedTrack: "lombok_lpk",
          },
        }),
      }),
    );
    expect(failClosedRes.status).toBe(503);
  });

  it("enforces H3: rightmost XFF IP extraction, MAX_BUCKETS=2000 FIFO cap, 32KB body cap (413), A2UI rate limits, and allowlisted CORS", async () => {
    // Rightmost untrusted hop ignores leftmost spoofed IP
    const spoofedReq = new Request("http://localhost:3000/api/agent/a2ui", {
      headers: { "x-forwarded-for": "1.2.3.4, 203.0.113.77" },
    });
    expect(extractClientIp(spoofedReq)).toBe("203.0.113.77");

    // Hard FIFO eviction cap on bucketStore regardless of allowed/denied
    for (let i = 0; i < MAX_BUCKETS + 250; i++) {
      checkRouteRateLimit("flood", `10.0.${Math.floor(i / 256)}.${i % 256}`, { maxTokens: 1 });
    }
    expect(getRateLimitBucketCount()).toBeLessThanOrEqual(MAX_BUCKETS);
    resetAgentRateLimitStore();

    // 32KB payload limit -> 413 on /api/a2ui/surface, /api/a2ui/action, /api/leads
    const hugeBody = JSON.stringify({
      toolName: "intel_simulate_dispatch_unit_economics",
      arguments: { padding: "a".repeat(35_000) },
    });
    const oversizedSurface = await postA2uiSurface(
      new Request("http://localhost:3000/api/a2ui/surface", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.90" },
        body: hugeBody,
      }),
    );
    expect(oversizedSurface.status).toBe(413);

    const oversizedAction = await postA2uiAction(
      new Request("http://localhost:3000/api/a2ui/action", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.91" },
        body: hugeBody,
      }),
    );
    expect(oversizedAction.status).toBe(413);

    const oversizedLead = await postLeadCapture(
      new Request("http://localhost:3000/api/leads", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.92" },
        body: hugeBody,
      }),
    );
    expect(oversizedLead.status).toBe(413);

    // Allowlisted CORS & OPTIONS preflight across /api/a2ui/* and /api/agent/a2ui
    const allowedPreflight = await optionsA2uiSurface(
      new Request("http://localhost:3000/api/a2ui/surface", {
        method: "OPTIONS",
        headers: { origin: "https://sugu-kuru.co.jp" },
      }),
    );
    expect(allowedPreflight.status).toBe(204);
    expect(allowedPreflight.headers.get("access-control-allow-origin")).toBe("https://sugu-kuru.co.jp");

    const blockedPreflight = await optionsA2uiAction(
      new Request("http://localhost:3000/api/a2ui/action", {
        method: "OPTIONS",
        headers: { origin: "https://evil.example.com" },
      }),
    );
    expect(blockedPreflight.status).toBe(403);
    expect(blockedPreflight.headers.get("access-control-allow-origin")).toBeNull();

    const catalogPreflight = await optionsA2uiCatalog(
      new Request("http://localhost:3000/api/a2ui/catalog", {
        method: "OPTIONS",
        headers: { origin: "http://localhost:3000" },
      }),
    );
    expect(catalogPreflight.status).toBe(204);

    const agentPreflight = await optionsAgentA2uiSse(
      new Request("http://localhost:3000/api/agent/a2ui", {
        method: "OPTIONS",
        headers: { origin: "https://sugu-kuru.co.jp" },
      }),
    );
    expect(agentPreflight.status).toBe(204);
  });

  it("enforces H5 on embedded-a2ui-engine & calendar date validation in agent-intent-router", () => {
    // All 5 presets in embedded mode must be degraded: true with embedded_fallback_engine
    for (const preset of WORKFORCE_PRESET_LIST) {
      const built = buildEmbeddedSurfaceMessages(preset.toolName, { ...preset.defaultArguments });
      expect(built.status).toBe(200);
      if (built.status === 200) {
        const dm = (built.messages[2] as { updateDataModel: { value: Record<string, unknown> } })
          .updateDataModel.value;
        expect(dm.degraded).toBe(true);
        expect(dm.degradedReasons).toContain("embedded_fallback_engine");
      }
    }

    // Subsidies embedded fallback must report liveCountLabel: "0件" (no fabricated live entry)
    const sub = buildEmbeddedSurfaceMessages("intel_find_subsidies_for_employer", {
      prefecture: "熊本県",
    });
    expect(sub.status).toBe(200);
    if (sub.status === 200) {
      const dm = (sub.messages[2] as { updateDataModel: { value: Record<string, unknown> } })
        .updateDataModel.value;
      expect((dm.view as { liveCountLabel: string }).liveCountLabel).toBe("0件");
      expect((dm.result as { subsidies: unknown[] }).subsidies).toEqual([]);
    }

    // Phase 1 aligned unit economics (LSA Art. 12/26 kyugyoTeate, Art. 23(5) margin, Kumamoto effective date)
    const econ = buildEmbeddedSurfaceMessages("intel_simulate_dispatch_unit_economics", {
      prefecture: "熊本県",
      hourlyRateYen: 1200,
      monthlyScheduledHours: 168,
      overtimeHoursMonthly: 20,
      expectedAnnualStandbyDays: 12,
      employerSocialInsuranceRate: 0.155,
      paidLeaveReserveRate: 0.0417,
    });
    expect(econ.status).toBe(200);
    if (econ.status === 200) {
      const dm = (econ.messages[2] as { updateDataModel: { value: Record<string, unknown> } })
        .updateDataModel.value;
      const res = dm.result as Record<string, unknown>;
      // Exact LSA Art. 12/26 formula: (12/12) * 0.6 * max((1200*168)/30.4, 0.6*(1200*168)/21) * (1 + 0.155)
      const expectedAvgDaily = Math.max((1200 * 168) / 30.4, 0.6 * ((1200 * 168) / 21));
      const expectedKyugyo = Math.round((12 / 12) * 0.6 * expectedAvgDaily * 1.155);
      expect(res.kyugyoTeateMonthlyYen).toBe(expectedKyugyo);
      expect(res.minWageEffectiveFrom).toBe("2026-12-01");
      // Art. 23(5): (bEff - wEff) / bEff
      const appliedB = Number(res.appliedBillingRateYen);
      const bEff = (appliedB * 168 + appliedB * 1.25 * 20) / 188;
      const wEff = (1200 * 168 + 1200 * 1.25 * 20) / 188;
      expect(res.disclosedMarginRate).toBeCloseTo((bEff - wEff) / bEff, 4);
    }

    // auto_fix_min_wage uses Math.max(getPrefectureMinWage2026(pref), ctx.minWage2026Yen)
    const fixed = buildEmbeddedActionPatch({
      version: "1.0",
      action: {
        name: "auto_fix_min_wage",
        surfaceId: "workforce-simulate-dispatch-unit-economics",
        context: {
          prefecture: "東京都",
          minWage2026Yen: 900, // spoofed low value
          hourlyRateYen: 1100,
        },
      },
    });
    expect(fixed.status).toBe(200);
    if (fixed.status === 200) {
      const dm = (fixed.messages[0] as { updateDataModel: { value: Record<string, unknown> } })
        .updateDataModel.value;
      expect((dm.inputs as { hourlyRateYen: number }).hourlyRateYen).toBe(1280);
      expect((dm.compliance as { minWageViolation: boolean }).minWageViolation).toBe(false);
    }

    // Calendar date validation & referenceDateIso override in agent-intent-router
    const badDateIntent = routeEmployerPromptToSurfaces(
      "熊本で2026-02-31から4名確保したい",
      undefined,
      "2026-12-05",
    );
    expect(badDateIntent.targetStartDate).toBeNull();

    const validDateIntent = routeEmployerPromptToSurfaces(
      "宮崎で2027-03-15からピーマン4名確保したい",
      undefined,
      "2026-12-05",
    );
    expect(validDateIntent.targetStartDate).toBe("2027-03-15");
    expect(validDateIntent.invocations[0]?.arguments.currentDate).toBe("2026-12-05");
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
