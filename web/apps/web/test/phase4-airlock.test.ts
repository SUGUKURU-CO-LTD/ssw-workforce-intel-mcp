/**
 * Phase 4 Step 1 Unit & Security Tests (`web/apps/web/test/phase4-airlock.test.ts`).
 *
 * Verifies:
 * 1. Effective standby detection (`稼働中 × 配属先検討中` + explicit `待機中`),
 *    LSA Art. 12/26 休業手当 calculation, and strict UI masking of raw card/passport numbers.
 * 2. JST-aware Visa Special-Period & 14-day Radar (`<30d` critical, `SUBMITTED` 特例期間,
 *    `dispatch_change` +14d urgent & `deadline === null` alert).
 * 3. Monotonic visa step enforcement (`409` on backward/same-step/post-COMPLETED),
 *    auto `special_period_until` (+2 months), and standby reassignment auto-creating `dispatch_change` (+14d).
 * 4. Strict Zero-PII Aggregation Airlock across all 4 Zone 2 MCP builders,
 *    poisoned-payload `ZeroPiiAirlockBreachError` (400), bounded audit ring buffer (100),
 *    and 6/6 adversarial red-team self-test.
 * 5. Internal RBAC auth (`readonly_viewer` -> 403 on write, SHA-256 `timingSafeEqual` Bearer token,
 *    `ENABLE_PHASE4_DEMO_OPS=false` -> 401, bounded per-IP rate limiting).
 * 6. Embedded A2UI v1.0 fallback parity for `intel_find_branch_candidates_v2` & `intel_get_decision_brief`
 *    (`version: "1.0"`, `degraded: true`, `degradedReasons: ["embedded_fallback_engine"]`).
 */

import { createWorkforceA2uiRuntime } from "@sugukuru/workforce-a2ui-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildEmbeddedSurfaceMessages } from "../src/lib/embedded-a2ui-engine";
import {
  addCalendarDaysYmd,
  addCalendarMonthsYmd,
  advanceVisaCaseStep,
  aggregateBranchCandidatesPayload,
  aggregateDecisionBriefPayload,
  aggregateLpkLeadtimePayload,
  aggregateZeroStandbyRelayPayload,
  assertZone2PayloadClean,
  assignStandbyStaffToRelayCohort,
  authorizeInternalOpsRequest,
  buildZone1PiiDenylist,
  calculateStandbyKyugyoTeate,
  detectEffectiveStandby,
  EFFECTIVE_STANDBY_COMPANY_SENTINEL,
  evaluateVisaRadar,
  getAirlockAuditLog,
  getZone1OpsDashboardSnapshot,
  getZone1OpsStoreState,
  maskPassport,
  maskResidenceCard,
  MAX_AUDIT_ENTRIES,
  OPS_NO_STORE_HEADERS,
  OpsForbiddenError,
  OpsRateLimitError,
  OpsUnauthorizedError,
  Phase4ConflictError,
  resetPhase4AirlockAuditForTesting,
  resetPhase4OpsStoreForTesting,
  runAirlockRedTeamSelfTest,
  ZeroPiiAirlockBreachError,
} from "../src/lib/phase4";
import { resetAgentRateLimitStore } from "../src/lib/rate-limiter";

const FIXED_TODAY_JST = "2026-10-15";

beforeEach(() => {
  resetPhase4OpsStoreForTesting(FIXED_TODAY_JST);
  resetPhase4AirlockAuditForTesting();
  resetAgentRateLimitStore();
  delete process.env.INTERNAL_OPS_TOKEN;
  delete process.env.ENABLE_PHASE4_DEMO_OPS;
  delete process.env.TRUST_PROXY_HOPS;
});

afterEach(() => {
  delete process.env.INTERNAL_OPS_TOKEN;
  delete process.env.ENABLE_PHASE4_DEMO_OPS;
  delete process.env.TRUST_PROXY_HOPS;
});

// ============================================================================
// 1. Effective Standby Detection, Masking & 休業手当 Burn Risk
// ============================================================================

describe("Zone 1 Effective Standby Detector & UI Masking", () => {
  it("flags BOTH explicit 待機中 (1) AND disguised effective standby 稼働中×配属先検討中 (3) with accurate 休業手当 burn", () => {
    const store = getZone1OpsStoreState();
    const allStaff = [...store.staff.values()];
    expect(allStaff.length).toBeGreaterThanOrEqual(12);

    const standby = detectEffectiveStandby(allStaff);
    expect(standby.explicitStandbyCount).toBe(1);
    expect(standby.effectiveHiddenStandbyCount).toBe(3);
    expect(standby.totalStandbyCount).toBe(4);
    expect(standby.items).toHaveLength(4);

    // Verify LSA Art. 12/26 calculation matches per-staff sum
    const expectedBurn = standby.items.reduce(
      (sum, item) => sum + calculateStandbyKyugyoTeate(item.staff.hourly_rate_yen).monthlyKyugyoTeateYen,
      0,
    );
    expect(standby.totalMonthlyKyugyoTeateBurnYen).toBe(expectedBurn);
    expect(standby.totalMonthlyKyugyoTeateBurnYen).toBeGreaterThan(300_000);

    // Every hidden effective standby item has current_status === "稼働中" & current_company === "配属先検討中"
    const hiddenItems = standby.items.filter((i) => i.category === "effective_standby");
    expect(hiddenItems).toHaveLength(3);
    for (const item of hiddenItems) {
      expect(item.staff.current_status).toBe("稼働中");
      expect(item.staff.current_company).toBe(EFFECTIVE_STANDBY_COMPANY_SENTINEL);
      expect(item.staff.is_effective_standby).toBe(true);
    }
  });

  it("NEVER exposes raw residence_card_number or passport_number in Zone 1 UI snapshots", () => {
    expect(maskResidenceCard("AB12345678CD")).toBe("********78CD");
    expect(maskPassport("C4829101")).toBe("*****9101");

    const store = getZone1OpsStoreState();
    const snapshot = getZone1OpsDashboardSnapshot(FIXED_TODAY_JST);
    const serialized = JSON.stringify(snapshot);

    for (const rawStaff of store.staff.values()) {
      expect(serialized).not.toContain(rawStaff.residence_card_number);
      expect(serialized).not.toContain(rawStaff.passport_number);
    }

    for (const uiStaff of snapshot.staff) {
      expect(uiStaff.residence_card_masked).toMatch(/^\*{8}[A-Z0-9]{4}$/);
      expect(uiStaff.passport_masked).toMatch(/^\*{5}[A-Z0-9]{4}$/);
      expect("residence_card_number" in uiStaff).toBe(false);
      expect("passport_number" in uiStaff).toBe(false);
    }
  });
});

// ============================================================================
// 2. JST Visa Special-Period & 14-Day Radar
// ============================================================================

describe("Zone 1 JST Visa Special-Period & 14-Day Radar", () => {
  it("flags <30d critical renewal, SUBMITTED 特例期間 active, dispatch_change +14d urgent, and deadline === null alert", () => {
    const store = getZone1OpsStoreState();
    const radar = evaluateVisaRadar([...store.visaCases.values()], FIXED_TODAY_JST);

    expect(radar.todayJst).toBe(FIXED_TODAY_JST);
    expect(radar.totalCases).toBe(6);
    expect(radar.criticalCount).toBeGreaterThanOrEqual(3);
    expect(radar.inSpecialPeriodCount).toBe(1);
    expect(radar.missingDeadlineCount).toBe(1);

    // 1. <30d critical renewal
    const criticalRenewal = radar.items.find(
      (i) => i.visaCase.id === "visa_renewal_critical_01",
    );
    expect(criticalRenewal).toBeDefined();
    expect(criticalRenewal!.severity).toBe("critical");
    expect(criticalRenewal!.daysRemaining).toBe(16);
    expect(criticalRenewal!.inSpecialPeriod).toBe(false);

    // 2. SUBMITTED renewal in 特例期間 (expiry passed, within +2 months)
    const specialCase = radar.items.find((i) => i.visaCase.id === "visa_renewal_special_02");
    expect(specialCase).toBeDefined();
    expect(specialCase!.inSpecialPeriod).toBe(true);
    expect(specialCase!.visaCase.special_period_until).toBe(
      addCalendarMonthsYmd(addCalendarDaysYmd(FIXED_TODAY_JST, -12), 2),
    );
    expect(specialCase!.effectiveDeadline).toBe(specialCase!.visaCase.special_period_until);
    expect(specialCase!.daysRemaining).toBeGreaterThan(30);

    // 3. dispatch_change +14d urgent
    const urgentDc = radar.items.find((i) => i.visaCase.id === "visa_dc_urgent_03");
    expect(urgentDc).toBeDefined();
    expect(urgentDc!.severity).toBe("critical");
    expect(urgentDc!.daysRemaining).toBe(3);
    expect(urgentDc!.effectiveDeadline).toBe(addCalendarDaysYmd(FIXED_TODAY_JST, 3));

    // 4. dispatch_change with deadline === null -> effectiveDeadline = trigger_date + 14d & alert
    const nullDeadlineDc = radar.items.find(
      (i) => i.visaCase.id === "visa_dc_nulldeadline_04",
    );
    expect(nullDeadlineDc).toBeDefined();
    expect(nullDeadlineDc!.missingDeadlineAlert).toBe(true);
    expect(nullDeadlineDc!.severity).toBe("critical");
    expect(nullDeadlineDc!.effectiveDeadline).toBe(addCalendarDaysYmd(FIXED_TODAY_JST, 5));
    expect(nullDeadlineDc!.daysRemaining).toBe(5);
    expect(nullDeadlineDc!.alerts.some((a) => a.includes("deadline"))).toBe(true);
  });
});

// ============================================================================
// 3. Monotonic Visa Progression & Standby Reassignment Mutations
// ============================================================================

describe("Zone 1 Mutations (Monotonic Visa Steps & Standby Relay Reassignment)", () => {
  it("enforces monotonic forward-only visa steps, auto-computes special_period_until on SUBMITTED, and returns 409 on regressions or post-COMPLETED", () => {
    // Advance renewal from DOCS_COLLECTING -> SUBMITTED -> should auto-compute special_period_until (+2 months)
    const submitted = advanceVisaCaseStep(
      "visa_renewal_critical_01",
      "SUBMITTED",
      "福岡入管オンライン提出完了",
      "visa_coordinator",
      FIXED_TODAY_JST,
    );
    expect(submitted.previousStep).toBe("DOCS_COLLECTING");
    expect(submitted.visaCase.step).toBe("SUBMITTED");
    expect(submitted.specialPeriodAutoComputed).toBe(true);
    expect(submitted.visaCase.special_period_until).toBe(
      addCalendarMonthsYmd(submitted.visaCase.visa_expiry_date!, 2),
    );

    // Backward regression -> 409 Phase4ConflictError
    let backwardErr: unknown = null;
    try {
      advanceVisaCaseStep("visa_renewal_critical_01", "DOCS_COLLECTING", undefined, "ops_admin");
    } catch (err) {
      backwardErr = err;
    }
    expect(backwardErr).toBeInstanceOf(Phase4ConflictError);
    expect((backwardErr as Phase4ConflictError).httpStatus).toBe(409);

    // Same-step transition -> 409
    expect(() =>
      advanceVisaCaseStep("visa_renewal_critical_01", "SUBMITTED", undefined, "ops_admin"),
    ).toThrow(Phase4ConflictError);

    // Advance to COMPLETED, then verify post-COMPLETED edits throw 409
    const completed = advanceVisaCaseStep(
      "visa_renewal_critical_01",
      "COMPLETED",
      "新在留カード交付完了",
      "visa_coordinator",
      FIXED_TODAY_JST,
    );
    expect(completed.visaCase.step).toBe("COMPLETED");
    expect(completed.radarItem.severity).toBe("ok");

    let postCompletedErr: unknown = null;
    try {
      advanceVisaCaseStep("visa_renewal_critical_01", "APPROVED", undefined, "ops_admin");
    } catch (err) {
      postCompletedErr = err;
    }
    expect(postCompletedErr).toBeInstanceOf(Phase4ConflictError);
    expect((postCompletedErr as Phase4ConflictError).httpStatus).toBe(409);
  });

  it("reassigns an effective-standby staff member to a relay cohort and auto-creates a tracked dispatch_change (+14d JST) filing", () => {
    const beforeStandby = detectEffectiveStandby([...getZone1OpsStoreState().staff.values()]);
    expect(beforeStandby.totalStandbyCount).toBe(4);

    const res = assignStandbyStaffToRelayCohort(
      "staff_km_01",
      "茨城県",
      "茨城常総フレッシュファーム株式会社",
      "sales_lead",
      {
        targetMunicipality: "鉾田市",
        cropTypes: ["レタス", "露地野菜"],
        transferDate: FIXED_TODAY_JST,
      },
    );

    expect(res.staff.current_status).toBe("稼働中");
    expect(res.staff.current_company).toBe("茨城常総フレッシュファーム株式会社");
    expect(res.staff.prefecture).toBe("茨城県");
    expect(res.staff.is_effective_standby).toBe(false);
    expect(res.createdVisaCase.case_type).toBe("dispatch_change");
    expect(res.createdVisaCase.step).toBe("PENDING");
    expect(res.createdVisaCase.trigger_date).toBe(FIXED_TODAY_JST);
    expect(res.filingDeadline).toBe(addCalendarDaysYmd(FIXED_TODAY_JST, 14));
    expect(res.createdVisaCase.deadline).toBe(res.filingDeadline);

    // Standby count drops from 4 -> 3 and newly created visa case is tracked in the store
    const afterStore = getZone1OpsStoreState();
    const afterStandby = detectEffectiveStandby([...afterStore.staff.values()]);
    expect(afterStandby.totalStandbyCount).toBe(3);
    expect(afterStore.visaCases.has(res.createdVisaCase.id)).toBe(true);

    // Reassigning the same (now active) staff again throws 409 Conflict
    expect(() =>
      assignStandbyStaffToRelayCohort("staff_km_01", "北海道", "帯広フロンティア牧場株式会社"),
    ).toThrow(Phase4ConflictError);
  });
});

// ============================================================================
// 4. Strict Zero-PII Aggregation Airlock & Red-Team Self-Test
// ============================================================================

describe("Strict Zero-PII Aggregation Airlock Engine", () => {
  it("strips ALL Zone 1 PII (names, companies, residence cards, passports) across all 4 Zone 2 MCP builders and logs SHA-256 receipts", () => {
    const store = getZone1OpsStoreState();
    const relay = aggregateZeroStandbyRelayPayload(store, {
      operatorRole: "ops_admin",
      todayJst: FIXED_TODAY_JST,
    });
    const branch = aggregateBranchCandidatesPayload(store, {
      operatorRole: "sales_lead",
      industry: "農業",
      topN: 8,
    });
    const leadtime = aggregateLpkLeadtimePayload(store, {
      operatorRole: "visa_coordinator",
      prefecture: "茨城県",
      todayJst: FIXED_TODAY_JST,
    });
    const brief = aggregateDecisionBriefPayload(store, {
      operatorRole: "ops_admin",
      prefecture: "熊本県",
    });

    expect(relay.toolName).toBe("intel_optimize_dispatch_relay");
    expect(relay.arguments.standbyHeadcount).toBe(4);
    expect(relay.arguments.activeSiteCohorts.length).toBeGreaterThan(0);
    expect(relay.arguments.openDealDemands.length).toBe(5);

    expect(branch.toolName).toBe("intel_find_branch_candidates_v2");
    expect(branch.arguments).toEqual({ industry: "農業", topN: 8, minScore: 30 });

    expect(leadtime.toolName).toBe("intel_plan_recruitment_leadtime");
    expect(leadtime.arguments.prefecture).toBe("茨城県");
    expect(leadtime.arguments.requestedCount).toBe(4);

    expect(brief.toolName).toBe("intel_get_decision_brief");
    expect(brief.arguments).toEqual({ prefecture: "熊本県", industry: "農業" });

    // Collect EVERY raw PII token from Zone 1 and verify ZERO appear in ANY outbound Zone 2 payload
    const allPayloadsJson = JSON.stringify([
      relay.arguments,
      branch.arguments,
      leadtime.arguments,
      brief.arguments,
    ]);

    for (const s of store.staff.values()) {
      expect(allPayloadsJson).not.toContain(s.full_name);
      expect(allPayloadsJson).not.toContain(s.residence_card_number);
      expect(allPayloadsJson).not.toContain(s.passport_number);
      if (s.current_company !== EFFECTIVE_STANDBY_COMPANY_SENTINEL) {
        expect(allPayloadsJson).not.toContain(s.current_company);
      }
    }
    for (const d of store.openDeals.values()) {
      expect(allPayloadsJson).not.toContain(d.company_name);
    }

    // Verify SHA-256 audit log receipts
    const log = getAirlockAuditLog();
    expect(log).toHaveLength(4);
    for (const receipt of log) {
      expect(receipt.piiScanPassed).toBe(true);
      expect(receipt.zone1DenylistMatches).toBe(0);
      expect(receipt.payloadSha256).toMatch(/^[a-f0-9]{64}$/);
      expect(receipt.piiFieldsStrippedCount).toBeGreaterThan(0);
    }
  });

  it("throws ZeroPiiAirlockBreachError (400) if a Zone 2 payload is poisoned with Zone 1 PII or NFKC/numeric PII", () => {
    const store = getZone1OpsStoreState();
    const denylist = buildZone1PiiDenylist(store);

    // Poisoned with Zone 1 staff name
    let staffLeakErr: unknown = null;
    try {
      assertZone2PayloadClean(
        { prefecture: "熊本県", note: "担当: ブディ・サントソ" },
        denylist,
      );
    } catch (err) {
      staffLeakErr = err;
    }
    expect(staffLeakErr).toBeInstanceOf(ZeroPiiAirlockBreachError);
    expect((staffLeakErr as ZeroPiiAirlockBreachError).httpStatus).toBe(400);
    expect((staffLeakErr as ZeroPiiAirlockBreachError).denylistMatches).toBeGreaterThan(0);

    // Poisoned with Zone 1 client company name
    expect(() =>
      assertZone2PayloadClean(
        { siteKey: "株式会社くまもとグリーンファーム_01" },
        denylist,
      ),
    ).toThrow(ZeroPiiAirlockBreachError);

    // Poisoned with numeric 12-digit MyNumber
    expect(() =>
      assertZone2PayloadClean({ id: 123456789012 }, denylist),
    ).toThrow(ZeroPiiAirlockBreachError);
  });

  it("blocks 6/6 adversarial PII injection vectors in runAirlockRedTeamSelfTest", () => {
    const store = getZone1OpsStoreState();
    const report = runAirlockRedTeamSelfTest(store);

    expect(report.totalProbes).toBe(6);
    expect(report.blockedCount).toBe(6);
    expect(report.allBlocked).toBe(true);
    expect(report.probes).toHaveLength(6);
    for (const probe of report.probes) {
      expect(probe.blocked).toBe(true);
      expect(probe.detectedBy).not.toBe("none");
    }
  });

  it("enforces the bounded audit ring buffer cap (MAX_AUDIT_ENTRIES = 100)", () => {
    const store = getZone1OpsStoreState();
    for (let i = 0; i < MAX_AUDIT_ENTRIES + 15; i++) {
      aggregateDecisionBriefPayload(store, { prefecture: "熊本県" });
    }
    const log = getAirlockAuditLog(200);
    expect(log).toHaveLength(MAX_AUDIT_ENTRIES);
  });
});

// ============================================================================
// 5. Internal RBAC Auth & Rate Limiting
// ============================================================================

describe("Internal Ops RBAC Auth & Security Helpers", () => {
  it("enforces readonly_viewer -> 403 on write while allowing read in demo mode", () => {
    const readReq = new Request("http://localhost:3000/api/ops/overview", {
      headers: { "x-ops-role": "readonly_viewer" },
    });
    const session = authorizeInternalOpsRequest(readReq, false);
    expect(session.operatorRole).toBe("readonly_viewer");
    expect(session.authMode).toBe("demo_header");

    const writeReq = new Request("http://localhost:3000/api/ops/visa/1", {
      method: "PATCH",
      headers: { "x-ops-role": "readonly_viewer" },
    });
    let err: unknown = null;
    try {
      authorizeInternalOpsRequest(writeReq, true);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(OpsForbiddenError);
    expect((err as OpsForbiddenError).httpStatus).toBe(403);
    expect(OPS_NO_STORE_HEADERS["Cache-Control"]).toBe("no-store, private");
    expect(OPS_NO_STORE_HEADERS["X-Content-Type-Options"]).toBe("nosniff");
  });

  it("blocks demo mode with 401 when ENABLE_PHASE4_DEMO_OPS=false and INTERNAL_OPS_TOKEN is unset", () => {
    process.env.ENABLE_PHASE4_DEMO_OPS = "false";
    const req = new Request("http://localhost:3000/api/ops/overview");
    let err: unknown = null;
    try {
      authorizeInternalOpsRequest(req, false);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(OpsUnauthorizedError);
    expect((err as OpsUnauthorizedError).httpStatus).toBe(401);
  });

  it("verifies INTERNAL_OPS_TOKEN using Bearer auth (401 on missing/wrong, 200 on valid, 403 on readonly_viewer write)", () => {
    process.env.INTERNAL_OPS_TOKEN = "super-secret-ops-token-2026";

    // Missing token -> 401
    expect(() =>
      authorizeInternalOpsRequest(new Request("http://localhost:3000/api/ops/overview"), false),
    ).toThrow(OpsUnauthorizedError);

    // Wrong token -> 401
    expect(() =>
      authorizeInternalOpsRequest(
        new Request("http://localhost:3000/api/ops/overview", {
          headers: { authorization: "Bearer wrong-token" },
        }),
        false,
      ),
    ).toThrow(OpsUnauthorizedError);

    // Valid token + sales_lead write -> allowed
    const validSession = authorizeInternalOpsRequest(
      new Request("http://localhost:3000/api/ops/standby/reassign", {
        method: "POST",
        headers: {
          authorization: "Bearer super-secret-ops-token-2026",
          "x-ops-role": "sales_lead",
        },
      }),
      true,
    );
    expect(validSession.authMode).toBe("bearer_token");
    expect(validSession.operatorRole).toBe("sales_lead");

    // Valid token + readonly_viewer write -> 403
    expect(() =>
      authorizeInternalOpsRequest(
        new Request("http://localhost:3000/api/ops/standby/reassign", {
          method: "POST",
          headers: {
            authorization: "Bearer super-secret-ops-token-2026",
            "x-ops-role": "readonly_viewer",
          },
        }),
        true,
      ),
    ).toThrow(OpsForbiddenError);
  });

  it("enforces bounded per-IP rate limits using rightmost trusted XFF hop", () => {
    // Attacker spoofs leftmost XFF, real proxy appends 198.51.100.7
    for (let i = 0; i < 3; i++) {
      const req = new Request("http://localhost:3000/api/ops/overview", {
        headers: { "x-forwarded-for": `203.0.113.${i + 1}, 198.51.100.7` },
      });
      authorizeInternalOpsRequest(req, false, {
        rateLimitKey: "phase4-test-limit",
        maxTokensPerMinute: 3,
      });
    }

    // 4th request from same rightmost hop 198.51.100.7 (despite spoofed leftmost IP) -> 429
    let err: unknown = null;
    try {
      authorizeInternalOpsRequest(
        new Request("http://localhost:3000/api/ops/overview", {
          headers: { "x-forwarded-for": "203.0.113.99, 198.51.100.7" },
        }),
        false,
        { rateLimitKey: "phase4-test-limit", maxTokensPerMinute: 3 },
      );
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(OpsRateLimitError);
    expect((err as OpsRateLimitError).httpStatus).toBe(429);
  });
});

// ============================================================================
// 6. Embedded Fallback Parity (`intel_find_branch_candidates_v2` & `intel_get_decision_brief`)
// ============================================================================

describe("Embedded A2UI v1.0 Fallback Parity for Phase 4 Cockpit Tools", () => {
  it("builds honest degraded:true A2UI v1.0 surface for intel_find_branch_candidates_v2", () => {
    const res = buildEmbeddedSurfaceMessages("intel_find_branch_candidates_v2", {
      industry: "農業",
      topN: 5,
      minScore: 70,
      municipality: "八代市",
    });
    expect(res.status).toBe(200);
    if (res.status !== 200) return;

    expect(res.messages).toHaveLength(3);
    for (const msg of res.messages) {
      expect(msg.version).toBe("1.0");
    }

    const updateComponents = res.messages[1]?.updateComponents as {
      components: Array<{ id: string }>;
    };
    const componentIds = updateComponents.components.map((c) => c.id);
    expect(componentIds).toContain("branch-ranking-card");
    expect(componentIds).not.toContain("generic-summary-card");

    const dm = (res.messages[2]?.updateDataModel as { value: Record<string, unknown> }).value;
    expect(dm.degraded).toBe(true);
    expect(dm.degradedReasons).toEqual(["embedded_fallback_engine"]);
    const result = dm.result as { candidates: unknown[] };
    expect(result.candidates).toHaveLength(5);

    // Verify clean ingestion into @sugukuru/workforce-a2ui-core MessageProcessor
    const runtime = createWorkforceA2uiRuntime();
    runtime.applyMessages(res.messages);
    expect(runtime.getSurface("workforce-find-branch-candidates-v2")).toBeDefined();
  });

  it("builds honest degraded:true A2UI v1.0 surface for intel_get_decision_brief with FY2026 minWageViolation guard", () => {
    const kumamoto = buildEmbeddedSurfaceMessages("intel_get_decision_brief", {
      prefecture: "熊本県",
      industry: "農業",
    });
    expect(kumamoto.status).toBe(200);
    if (kumamoto.status !== 200) return;

    expect(kumamoto.messages).toHaveLength(3);
    for (const msg of kumamoto.messages) {
      expect(msg.version).toBe("1.0");
    }

    const updateComponents = kumamoto.messages[1]?.updateComponents as {
      components: Array<{ id: string }>;
    };
    const componentIds = updateComponents.components.map((c) => c.id);
    expect(componentIds).toContain("decision-kpi-row");
    expect(componentIds).toContain("decision-min-wage-alert");
    expect(componentIds).not.toContain("generic-summary-card");

    const dm = (kumamoto.messages[2]?.updateDataModel as { value: Record<string, unknown> }).value;
    expect(dm.degraded).toBe(true);
    expect(dm.degradedReasons).toEqual(["embedded_fallback_engine"]);
    const result = dm.result as {
      recommendation: { action: string; rationale: string[] };
      indicators: { minWageViolation: boolean; minimumWageYen: number };
    };
    expect(["enter_now", "watch", "deprioritize"]).toContain(result.recommendation.action);
    expect(result.recommendation.rationale.length).toBeGreaterThanOrEqual(2);
    expect(result.indicators.minimumWageYen).toBeGreaterThan(1000);

    // Verify clean ingestion into @sugukuru/workforce-a2ui-core MessageProcessor
    const runtime = createWorkforceA2uiRuntime();
    runtime.applyMessages(kumamoto.messages);
    expect(runtime.getSurface("workforce-get-decision-brief")).toBeDefined();
  });
});
