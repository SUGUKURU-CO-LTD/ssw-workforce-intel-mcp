/**
 * Phase 4 Surface D Internal Ops Cockpit & Zero-PII Airlock API Tests
 * (`web/apps/web/test/ops-cockpit.test.ts`).
 *
 * Verifies:
 * 1. `GET /api/ops/cockpit`: 200, `Cache-Control: no-store, private`,
 *    `X-Content-Type-Options: nosniff`, masked residence card & passport numbers
 *    (zero raw card/passport leaks), effective standby counts, and live A2UI v1.0 surface.
 * 2. `POST /api/ops/airlock` across all 4 tools (`relay`, `branch`, `leadtime`, `decision_brief`)
 *    with `upstreamSpy` proving ZERO Zone 1 staff names, company names, residence card numbers,
 *    or passport numbers ever pass to `fetchUpstreamSurface`.
 * 3. `POST /api/ops/airlock` `{ mode: "selftest" }`: `allBlocked: true` (`6/6`) with ZERO upstream calls.
 * 4. `POST /api/ops/cockpit` (`advance_visa_step` & `assign_standby_relay`):
 *    - Succeeds for `ops_admin` with ZERO MCP upstream calls
 *    - Auto-creates `dispatch_change` (+14d JST) filing on standby relay reassignment
 *    - Returns `403` for `readonly_viewer`
 *    - Returns `409` on backward/same-step visa regression
 *    - Enforces `413` payload cap (>32 KB) and `401` when demo mode is disabled.
 */

import { A2UI_WIRE_MIME_TYPE } from "@sugukuru/workforce-a2ui-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  POST as postAirlock,
  type OpsAirlockSelfTestResponse,
  type OpsAirlockToolResponse,
  type OpsAirlockToolShortKey,
} from "../src/app/api/ops/airlock/route";
import {
  GET as getCockpit,
  POST as postCockpit,
  type OpsCockpitGetResponse,
} from "../src/app/api/ops/cockpit/route";
import { buildEmbeddedSurfaceMessages } from "../src/lib/embedded-a2ui-engine";
import { setUpstreamFetchOverride } from "../src/lib/mcp-upstream";
import {
  addCalendarDaysYmd,
  buildZone1PiiDenylist,
  getZone1OpsStoreState,
  resetPhase4AirlockAuditForTesting,
  resetPhase4OpsStoreForTesting,
} from "../src/lib/phase4";
import { resetAgentRateLimitStore } from "../src/lib/rate-limiter";

function createMockUpstreamSpy() {
  const capturedPayloads: Array<{
    url: string;
    toolName: string;
    arguments: Record<string, unknown>;
    rawBody: string;
  }> = [];

  const spy = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const rawBody = typeof init?.body === "string" ? init.body : "";
    const parsed = rawBody
      ? (JSON.parse(rawBody) as {
          toolName?: string;
          arguments?: Record<string, unknown>;
          surfaceId?: string;
        })
      : {};

    capturedPayloads.push({
      url,
      toolName: parsed.toolName ?? "",
      arguments: parsed.arguments ?? {},
      rawBody,
    });

    const embedded = buildEmbeddedSurfaceMessages(
      parsed.toolName ?? "intel_optimize_dispatch_relay",
      parsed.arguments ?? {},
      parsed.surfaceId,
    );

    if (embedded.status === 404) {
      return new Response(JSON.stringify(embedded.error), {
        status: 404,
        headers: { "Content-Type": "application/json; charset=utf-8" },
      });
    }

    return new Response(JSON.stringify(embedded.messages), {
      status: 200,
      headers: { "Content-Type": `${A2UI_WIRE_MIME_TYPE}; charset=utf-8` },
    });
  });

  return { spy, capturedPayloads };
}

beforeEach(() => {
  resetPhase4OpsStoreForTesting("2026-10-15");
  resetPhase4AirlockAuditForTesting();
  resetAgentRateLimitStore();
  delete process.env.INTERNAL_OPS_TOKEN;
  delete process.env.ENABLE_PHASE4_DEMO_OPS;
  delete process.env.WORKFORCE_UPSTREAM_MODE;
  setUpstreamFetchOverride(null);
});

afterEach(() => {
  setUpstreamFetchOverride(null);
  delete process.env.INTERNAL_OPS_TOKEN;
  delete process.env.ENABLE_PHASE4_DEMO_OPS;
  delete process.env.WORKFORCE_UPSTREAM_MODE;
  resetAgentRateLimitStore();
  resetPhase4AirlockAuditForTesting();
  resetPhase4OpsStoreForTesting();
});

describe("Phase 4 Surface D — GET /api/ops/cockpit", () => {
  it("returns 200, no-store/private headers, masked cards, effective standby summary, and live A2UI v1.0 surface", async () => {
    const { spy, capturedPayloads } = createMockUpstreamSpy();
    setUpstreamFetchOverride(spy);

    const store = getZone1OpsStoreState();
    const rawCards = [...store.staff.values()].map((s) => s.residence_card_number);
    const rawPassports = [...store.staff.values()].map((s) => s.passport_number);

    const res = await getCockpit(
      new Request("http://localhost:3000/api/ops/cockpit", {
        headers: { "x-ops-role": "ops_admin", "x-forwarded-for": "198.51.100.10" },
      }),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store, private");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");

    const rawText = await res.text();
    const body = JSON.parse(rawText) as OpsCockpitGetResponse;

    expect(body.ok).toBe(true);
    expect(body.role).toBe("ops_admin");
    expect(body.ssotBanner).toContain("Supabase SSOT");
    expect(body.upstreamMode).toBe("remote");

    // Effective standby detection: 3 hidden (`稼働中×配属先検討中`) + 1 explicit (`待機中`) = 4 total
    expect(body.zone1.effectiveStandby.effectiveHiddenStandbyCount).toBe(3);
    expect(body.zone1.effectiveStandby.explicitStandbyCount).toBe(1);
    expect(body.zone1.effectiveStandby.totalStandbyCount).toBe(4);
    expect(body.zone1.effectiveStandby.totalMonthlyKyugyoTeateBurnYen).toBeGreaterThan(0);

    // Every staff row has masked residence card & masked passport; NO raw numbers anywhere in JSON
    expect(body.zone1.staff.length).toBeGreaterThanOrEqual(14);
    for (const s of body.zone1.staff) {
      expect(s.residence_card_masked).toMatch(/^\*{8}[A-Z0-9]{4}$/);
      expect(s.passport_masked).toMatch(/^\*{5}[A-Z0-9]{4}$/);
      expect((s as unknown as Record<string, unknown>).residence_card_number).toBeUndefined();
      expect((s as unknown as Record<string, unknown>).passport_number).toBeUndefined();
    }
    for (const rawCard of rawCards) {
      expect(rawText).not.toContain(rawCard);
    }
    for (const rawPassport of rawPassports) {
      expect(rawText).not.toContain(rawPassport);
    }

    // Airlock receipt & live A2UI v1.0 wire surface
    expect(body.airlockReceipt.piiScanPassed).toBe(true);
    expect(body.airlockReceipt.zone1DenylistMatches).toBe(0);
    expect(body.airlockReceipt.payloadSha256).toHaveLength(64);
    expect(body.initialSurface.length).toBeGreaterThanOrEqual(3);
    expect(body.initialSurface.some((m) => "createSurface" in m)).toBe(true);
    expect(body.initialSurface.some((m) => "updateComponents" in m)).toBe(true);
    expect(body.initialSurface.some((m) => "updateDataModel" in m)).toBe(true);

    // Upstream received strictly sanitized Zero-PII args
    expect(spy).toHaveBeenCalledTimes(1);
    expect(capturedPayloads[0]?.toolName).toBe("intel_optimize_dispatch_relay");
  });

  it("returns 401 when ENABLE_PHASE4_DEMO_OPS=false and INTERNAL_OPS_TOKEN is unset", async () => {
    process.env.ENABLE_PHASE4_DEMO_OPS = "false";
    const res = await getCockpit(
      new Request("http://localhost:3000/api/ops/cockpit", {
        headers: { "x-forwarded-for": "198.51.100.11" },
      }),
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store, private");
  });
});

describe("Phase 4 Surface D — POST /api/ops/airlock (Zero-PII Proof Across All 4 Tools + Selftest)", () => {
  it("forwards ZERO Zone 1 staff names, company names, residence cards, or passports across all 4 tools", async () => {
    const { spy, capturedPayloads } = createMockUpstreamSpy();
    setUpstreamFetchOverride(spy);

    const store = getZone1OpsStoreState();
    const zone1PiiTokens = buildZone1PiiDenylist(store);
    const rawStaffNames = [...store.staff.values()].map((s) => s.full_name);
    const rawCompanyNames = [
      ...[...store.staff.values()]
        .map((s) => s.current_company)
        .filter((c) => c !== "配属先検討中"),
      ...[...store.openDeals.values()].map((d) => d.company_name),
    ];
    const rawCards = [...store.staff.values()].map((s) => s.residence_card_number);
    const rawPassports = [...store.staff.values()].map((s) => s.passport_number);

    const toolCases: Array<{
      tool: OpsAirlockToolShortKey;
      expectedToolName: string;
      extra?: Record<string, unknown>;
    }> = [
      { tool: "relay", expectedToolName: "intel_optimize_dispatch_relay" },
      { tool: "branch", expectedToolName: "intel_find_branch_candidates_v2" },
      {
        tool: "leadtime",
        expectedToolName: "intel_plan_recruitment_leadtime",
        extra: { prefecture: "茨城県", targetStartDate: "2027-04-01", requestedCount: 4 },
      },
      {
        tool: "decision_brief",
        expectedToolName: "intel_get_decision_brief",
        extra: { prefecture: "熊本県" },
      },
    ];

    for (const tc of toolCases) {
      const res = await postAirlock(
        new Request("http://localhost:3000/api/ops/airlock", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-ops-role": "sales_lead",
            "x-forwarded-for": "198.51.100.20",
          },
          body: JSON.stringify({ tool: tc.tool, ...(tc.extra ?? {}) }),
        }),
      );

      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store, private");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");

      const body = (await res.json()) as OpsAirlockToolResponse;
      expect(body.ok).toBe(true);
      expect(body.toolName).toBe(tc.expectedToolName);
      expect(body.auditReceipt.piiScanPassed).toBe(true);
      expect(body.auditReceipt.zone1DenylistMatches).toBe(0);
      expect(body.auditReceipt.payloadSha256).toHaveLength(64);
      expect(body.surface.length).toBeGreaterThanOrEqual(3);
      expect(body.surface.some((m) => "createSurface" in m)).toBe(true);
    }

    // Exactly 4 upstream calls — inspect EVERY single outbound payload for Zero-PII
    expect(spy).toHaveBeenCalledTimes(4);
    expect(capturedPayloads).toHaveLength(4);

    for (const captured of capturedPayloads) {
      const normalizedOutbound = captured.rawBody.normalize("NFKC").toLowerCase();

      for (const name of rawStaffNames) {
        expect(normalizedOutbound).not.toContain(name.normalize("NFKC").toLowerCase());
      }
      for (const company of rawCompanyNames) {
        expect(normalizedOutbound).not.toContain(company.normalize("NFKC").toLowerCase());
      }
      for (const card of rawCards) {
        expect(normalizedOutbound).not.toContain(card.toLowerCase());
      }
      for (const passport of rawPassports) {
        expect(normalizedOutbound).not.toContain(passport.toLowerCase());
      }
      for (const token of zone1PiiTokens) {
        expect(normalizedOutbound).not.toContain(token);
      }
    }
  });

  it("blocks adversarial PII injected in airlock tool parameters with HTTP 400 and ZERO upstream calls", async () => {
    const { spy } = createMockUpstreamSpy();
    setUpstreamFetchOverride(spy);

    const res = await postAirlock(
      new Request("http://localhost:3000/api/ops/airlock", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-ops-role": "ops_admin",
          "x-forwarded-for": "198.51.100.21",
        },
        body: JSON.stringify({
          tool: "decision_brief",
          prefecture: "ブディ・サントソ",
        }),
      }),
    );

    expect(res.status).toBe(400);
    expect(spy).toHaveBeenCalledTimes(0);
  });

  it("runs 6/6 adversarial red-team self-test locally with ZERO upstream MCP calls", async () => {
    const { spy } = createMockUpstreamSpy();
    setUpstreamFetchOverride(spy);

    const res = await postAirlock(
      new Request("http://localhost:3000/api/ops/airlock", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-ops-role": "readonly_viewer",
          "x-forwarded-for": "198.51.100.22",
        },
        body: JSON.stringify({ mode: "selftest" }),
      }),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store, private");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");

    const body = (await res.json()) as OpsAirlockSelfTestResponse;
    expect(body.ok).toBe(true);
    expect(body.selftest.allBlocked).toBe(true);
    expect(body.selftest.totalProbes).toBe(6);
    expect(body.selftest.blockedCount).toBe(6);
    expect(body.selftest.probes.every((p) => p.blocked)).toBe(true);
    expect(spy).toHaveBeenCalledTimes(0);
  });

  it("returns 413 when request body exceeds 32 KB on /api/ops/airlock", async () => {
    const { spy } = createMockUpstreamSpy();
    setUpstreamFetchOverride(spy);

    const hugePadding = "x".repeat(36_000);
    const res = await postAirlock(
      new Request("http://localhost:3000/api/ops/airlock", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-ops-role": "ops_admin",
          "x-forwarded-for": "198.51.100.23",
        },
        body: JSON.stringify({ tool: "relay", padding: hugePadding }),
      }),
    );

    expect(res.status).toBe(413);
    expect(spy).toHaveBeenCalledTimes(0);
  });
});

describe("Phase 4 Surface D — POST /api/ops/cockpit (Zone 1 Mutations, RBAC 403, Monotonic 409, Zero MCP)", () => {
  it("advances visa step monotonically for ops_admin, rejects backward regression with 409, and makes ZERO upstream calls", async () => {
    const { spy } = createMockUpstreamSpy();
    setUpstreamFetchOverride(spy);

    // Forward progression: DOCS_COLLECTING -> SUBMITTED (auto-computes special_period_until +2m)
    const advanceRes = await postCockpit(
      new Request("http://localhost:3000/api/ops/cockpit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-ops-role": "ops_admin",
          "x-forwarded-for": "198.51.100.30",
        },
        body: JSON.stringify({
          action: "advance_visa_step",
          caseId: "visa_renewal_critical_01",
          nextStep: "SUBMITTED",
          note: "福岡入管へオンライン更新申請完了",
        }),
      }),
    );

    expect(advanceRes.status).toBe(200);
    expect(advanceRes.headers.get("cache-control")).toBe("no-store, private");
    expect(advanceRes.headers.get("x-content-type-options")).toBe("nosniff");

    const advanceBody = (await advanceRes.json()) as {
      ok: boolean;
      result: {
        visaCase: { step: string; special_period_until: string | null };
        specialPeriodAutoComputed: boolean;
      };
    };
    expect(advanceBody.ok).toBe(true);
    expect(advanceBody.result.visaCase.step).toBe("SUBMITTED");
    expect(advanceBody.result.specialPeriodAutoComputed).toBe(true);
    expect(advanceBody.result.visaCase.special_period_until).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    // Backward regression: SUBMITTED -> DOCS_COLLECTING must return 409 Conflict
    const regressRes = await postCockpit(
      new Request("http://localhost:3000/api/ops/cockpit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-ops-role": "ops_admin",
          "x-forwarded-for": "198.51.100.30",
        },
        body: JSON.stringify({
          action: "advance_visa_step",
          caseId: "visa_renewal_critical_01",
          nextStep: "DOCS_COLLECTING",
        }),
      }),
    );

    expect(regressRes.status).toBe(409);

    // Same-step update: SUBMITTED -> SUBMITTED must also return 409 Conflict
    const sameStepRes = await postCockpit(
      new Request("http://localhost:3000/api/ops/cockpit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-ops-role": "ops_admin",
          "x-forwarded-for": "198.51.100.30",
        },
        body: JSON.stringify({
          action: "advance_visa_step",
          caseId: "visa_renewal_critical_01",
          nextStep: "SUBMITTED",
        }),
      }),
    );

    expect(sameStepRes.status).toBe(409);
    expect(spy).toHaveBeenCalledTimes(0);
  });

  it("reassigns effective-standby staff into relay cohort, auto-creates dispatch_change (+14d JST), and makes ZERO upstream calls", async () => {
    const { spy } = createMockUpstreamSpy();
    setUpstreamFetchOverride(spy);

    const res = await postCockpit(
      new Request("http://localhost:3000/api/ops/cockpit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-ops-role": "ops_admin",
          "x-forwarded-for": "198.51.100.31",
        },
        body: JSON.stringify({
          action: "assign_standby_relay",
          staffId: "staff_km_01",
          targetPrefecture: "茨城県",
          targetCompany: "茨城常総フレッシュファーム株式会社",
          targetMunicipality: "鉾田市",
          transferDate: "2026-10-20",
        }),
      }),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store, private");

    const body = (await res.json()) as {
      ok: boolean;
      result: {
        staff: {
          id: string;
          current_status: string;
          current_company: string;
          prefecture: string;
          is_effective_standby: boolean;
        };
        createdVisaCase: {
          case_type: string;
          step: string;
          trigger_date: string;
          deadline: string;
          prefecture: string;
        };
        filingDeadline: string;
      };
      zone1: {
        effectiveStandby: {
          effectiveHiddenStandbyCount: number;
          totalStandbyCount: number;
        };
      };
    };

    expect(body.ok).toBe(true);
    expect(body.result.staff.id).toBe("staff_km_01");
    expect(body.result.staff.current_status).toBe("稼働中");
    expect(body.result.staff.current_company).toBe("茨城常総フレッシュファーム株式会社");
    expect(body.result.staff.prefecture).toBe("茨城県");
    expect(body.result.staff.is_effective_standby).toBe(false);

    // Auto-created dispatch_change (+14d JST)
    expect(body.result.createdVisaCase.case_type).toBe("dispatch_change");
    expect(body.result.createdVisaCase.step).toBe("PENDING");
    expect(body.result.createdVisaCase.trigger_date).toBe("2026-10-20");
    expect(body.result.createdVisaCase.deadline).toBe(addCalendarDaysYmd("2026-10-20", 14));
    expect(body.result.filingDeadline).toBe("2026-11-03");

    // Standby count decreased from 3 hidden / 4 total -> 2 hidden / 3 total
    expect(body.zone1.effectiveStandby.effectiveHiddenStandbyCount).toBe(2);
    expect(body.zone1.effectiveStandby.totalStandbyCount).toBe(3);

    // Strictly Zone 1 mutation — ZERO upstream MCP calls
    expect(spy).toHaveBeenCalledTimes(0);
  });

  it("returns 403 Forbidden for readonly_viewer on BOTH advance_visa_step and assign_standby_relay with ZERO upstream calls", async () => {
    const { spy } = createMockUpstreamSpy();
    setUpstreamFetchOverride(spy);

    const visaRes = await postCockpit(
      new Request("http://localhost:3000/api/ops/cockpit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-ops-role": "readonly_viewer",
          "x-forwarded-for": "198.51.100.32",
        },
        body: JSON.stringify({
          action: "advance_visa_step",
          caseId: "visa_renewal_critical_01",
          nextStep: "SUBMITTED_READY",
        }),
      }),
    );

    expect(visaRes.status).toBe(403);
    expect(visaRes.headers.get("cache-control")).toBe("no-store, private");

    const relayRes = await postCockpit(
      new Request("http://localhost:3000/api/ops/cockpit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-ops-role": "readonly_viewer",
          "x-forwarded-for": "198.51.100.32",
        },
        body: JSON.stringify({
          action: "assign_standby_relay",
          staffId: "staff_km_01",
          targetPrefecture: "茨城県",
          targetCompany: "茨城常総フレッシュファーム株式会社",
        }),
      }),
    );

    expect(relayRes.status).toBe(403);
    expect(spy).toHaveBeenCalledTimes(0);
  });

  it("returns 413 when POST /api/ops/cockpit body exceeds 32 KB", async () => {
    const { spy } = createMockUpstreamSpy();
    setUpstreamFetchOverride(spy);

    const res = await postCockpit(
      new Request("http://localhost:3000/api/ops/cockpit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-ops-role": "ops_admin",
          "x-forwarded-for": "198.51.100.33",
        },
        body: JSON.stringify({
          action: "advance_visa_step",
          caseId: "visa_renewal_critical_01",
          nextStep: "SUBMITTED_READY",
          note: "a".repeat(35_000),
        }),
      }),
    );

    expect(res.status).toBe(413);
    expect(spy).toHaveBeenCalledTimes(0);
  });
});
