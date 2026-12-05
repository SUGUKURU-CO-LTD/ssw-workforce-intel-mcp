/**
 * Phase 3 Zone 1 Domain Engine Tests (`test/phase3-domain.test.ts`).
 *
 * Covers:
 * 1. NTA 13-digit Corporate Number check-digit math & lookup fallback.
 * 2. Monthly Overtime & Billing Engine (`1日8時間超` vs `週40時間超` delta, night premium,
 *    Art. 23(5) margin rate, and Timecard vs Reported Hours drift detector).
 * 3. Statutory 派遣3点セット preview & completeness scorecard.
 * 4. Compliance Calendar (`dispatch_change` +14d overdue, `deadline === null` alert,
 *    `renewal` <90d/<30d, and monthly patrol visit compliance).
 * 5. Zero-PII Airlock guarantee (`buildAnonymousIntelArgs` / `buildAnonymousPortalLeadtimeArgs`).
 * 6. Zone 1 Store lifecycle: proposal term updates, FY2026 `MinWageViolationError` block,
 *    proposal acceptance -> auto-created portal session, Step 1–6 `portal_progress` (`0 -> 100`),
 *    Step 4 IP/timestamp audit, Step 6 `preparation` transition, patrol logging, and filing step updates.
 */

import { containsPiiInValue, ZeroPiiViolationError } from "@sugukuru/workforce-a2ui-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addCalendarDays,
  buildDispatchThreeDocsPreview,
  evaluateComplianceCalendar,
  getTodayJstYmd,
} from "../src/lib/phase3/compliance-calendar";
import {
  computeCorporateNumberCheckDigit,
  lookupCorporateNumber,
  SEEDED_AGRICULTURAL_CORPORATIONS,
  validateCorporateNumber,
} from "../src/lib/phase3/corporate-number";
import {
  computeNightOverlapHoursPerShift,
  simulateMonthlyOvertimeAndBilling,
} from "../src/lib/phase3/overtime-billing-engine";
import {
  buildAnonymousIntelArgs,
  buildAnonymousPortalLeadtimeArgs,
  DEMO_PORTAL_TOKENS,
  DEMO_PROPOSAL_TOKENS,
  getPhase3Store,
  MinWageViolationError,
  Phase3ConflictError,
  Phase3NotFoundError,
  Phase3ValidationError,
  resetDemoStoreForTesting,
} from "../src/lib/phase3/session-store";
import type {
  CompanyAttendanceRule,
  CompanyRecord,
  DealRecord,
  DispatchSiteRecord,
  PatrolVisitRecord,
  VisaFilingDeadlineRecord,
} from "../src/lib/phase3/types";

beforeEach(() => {
  delete process.env.ENABLE_PHASE3_DEMO_SEEDS;
  delete process.env.PUBLIC_MCP_JP_GATEWAY_URL;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.TRUST_PROXY_HOPS;
  resetDemoStoreForTesting();
});

afterEach(() => {
  delete process.env.ENABLE_PHASE3_DEMO_SEEDS;
  delete process.env.PUBLIC_MCP_JP_GATEWAY_URL;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.TRUST_PROXY_HOPS;
  resetDemoStoreForTesting();
});

describe("NTA 13-Digit Corporate Number Validation & Lookup", () => {
  it("verifies official Japanese NTA check-digit math on real & seeded corporate numbers", () => {
    // Real public NTA corporate numbers:
    // National Tax Agency (国税庁): 7000012050002 -> body 000012050002 -> check digit 7
    expect(computeCorporateNumberCheckDigit("000012050002")).toBe(7);
    expect(validateCorporateNumber("7000012050002").valid).toBe(true);

    // Toyota Motor Corporation: 1180301018771 -> body 180301018771 -> check digit 1
    expect(computeCorporateNumberCheckDigit("180301018771")).toBe(1);
    expect(validateCorporateNumber("1-1803-0101-8771").valid).toBe(true);

    // Full-width NFKC digits + hyphens are normalized cleanly
    const fullWidth = validateCorporateNumber("５３３０－００１－０１２３４５");
    expect(fullWidth.valid).toBe(true);
    expect(fullWidth.normalized).toBe("5330001012345");

    // Every seeded agricultural corporation passes check-digit validation
    for (const corp of SEEDED_AGRICULTURAL_CORPORATIONS) {
      const res = validateCorporateNumber(corp.corporateNumber);
      expect(res.valid).toBe(true);
      expect(res.normalized).toBe(corp.corporateNumber);
    }
  });

  it("rejects wrong check digit, wrong digit count, and non-numeric inputs", () => {
    // Flip check digit 5 -> 6 on 5330001012345
    const badCheck = validateCorporateNumber("6330001012345");
    expect(badCheck.valid).toBe(false);
    expect(badCheck.expectedCheckDigit).toBe(5);
    expect(badCheck.actualCheckDigit).toBe(6);

    // Check digit can never be 0 in NTA specification
    expect(validateCorporateNumber("0330001012345").valid).toBe(false);
    // Wrong length (12 digits / 14 digits)
    expect(validateCorporateNumber("533000101234").valid).toBe(false);
    expect(validateCorporateNumber("53300010123456").valid).toBe(false);
    expect(validateCorporateNumber("abc-123").valid).toBe(false);
  });

  it("resolves seeded agricultural corporations and reports check_digit_only for unseeded valid numbers", async () => {
    const kumamoto = await lookupCorporateNumber("5330-0010-12345");
    expect(kumamoto.valid).toBe(true);
    expect(kumamoto.found).toBe(true);
    expect(kumamoto.source).toBe("seeded_registry");
    expect(kumamoto.companyName).toBe("株式会社くまもとグリーンファーム");
    expect(kumamoto.prefecture).toBe("熊本県");

    const miyazaki = await lookupCorporateNumber("9350001024681");
    expect(miyazaki.valid).toBe(true);
    expect(miyazaki.found).toBe(true);
    expect(miyazaki.companyName).toBe("みやざきサンシャイン農園株式会社");

    const validUnseeded = await lookupCorporateNumber("7000012050002");
    expect(validUnseeded.valid).toBe(true);
    expect(validUnseeded.found).toBe(false);
    expect(validUnseeded.source).toBe("check_digit_only");

    const invalid = await lookupCorporateNumber("1234567890123");
    expect(invalid.valid).toBe(false);
    expect(invalid.found).toBe(false);
  });

  it("enforces https in production and redirect:error for PUBLIC_MCP_JP_GATEWAY_URL (M2)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          companyName: "ゲートウェイ農園株式会社",
          address: "熊本県熊本市中央区1-1",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    try {
      // Production rejects http:// gateway URL -> falls back to seeded registry without calling fetch
      vi.stubEnv("NODE_ENV", "production");
      process.env.PUBLIC_MCP_JP_GATEWAY_URL = "http://insecure.example.com";
      const prodHttpRes = await lookupCorporateNumber("5330001012345");
      expect(prodHttpRes.source).toBe("seeded_registry");
      expect(fetchSpy).not.toHaveBeenCalled();

      // Valid https:// gateway URL calls fetch with redirect: "error"
      process.env.PUBLIC_MCP_JP_GATEWAY_URL = "https://gateway.example.com";
      const prodHttpsRes = await lookupCorporateNumber("5330001012345");
      expect(prodHttpsRes.source).toBe("jp_gateway");
      expect(prodHttpsRes.companyName).toBe("ゲートウェイ農園株式会社");
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy.mock.calls[0]?.[1]?.redirect).toBe("error");
    } finally {
      vi.unstubAllEnvs();
      fetchSpy.mockRestore();
    }
  });
});

describe("Overtime & Billing Engine (1日8時間超 vs 週40時間超 & Timecard Drift)", () => {
  const baseRule: CompanyAttendanceRule = {
    id: "rule_test",
    company_id: "comp_test",
    method: "timecard",
    method_details: "AMANO BX2000",
    standard_start: "08:00",
    standard_end: "17:00",
    standard_break: 60,
    standard_days_per_week: 5,
    overtime_calculation: "1日8時間超",
    night_premium_start: "22:00",
    night_premium_end: "05:00",
    report_method: "タイムカード写真",
    report_deadline: "翌月第2営業日",
  };

  it("calculates LSA Art. 32 cumulative 1日8時間超 vs 週40時間超 hours, monthly yen delta, and Art. 23(5) margin rate", () => {
    // 1) 6-day harvest shift pattern: [9.5, 9.0, 8.5, 7.0, 7.0, 5.0, 0] -> weekly total = 46.0h (184h / 4wks)
    //    - 1日8時間超 (LSA Art. 32 cumulative):
    //      dailyOT = 1.5 + 1.0 + 0.5 = 3.0h/wk; weeklyOT = max(0, (46 - 3) - 40) = 3.0h/wk -> totalOT = 6.0h/wk (24h/mo)
    //    - 週40時間超 (変形労働時間制 / 労基法41条1号前提): weeklyOT = 46 - 40 = 6.0h/wk (24h/mo)
    const sixDay = simulateMonthlyOvertimeAndBilling({
      billingRateYen: 2000,
      hourlyRateYen: 1200,
      headcount: 4,
      attendanceRule: baseRule,
      sampleWeeklyShiftHours: [9.5, 9.0, 8.5, 7.0, 7.0, 5.0, 0],
      weeksPerMonth: 4,
    });

    expect(sixDay.disclosedMarginRate).toBe(0.4);
    expect(sixDay.disclosedMarginPercent).toBe(40);
    expect(sixDay.negativeMarginDetected).toBe(false);
    expect(sixDay.dailyRuleBreakdown.overtimeHoursMonthlyPerPerson).toBe(24);
    expect(sixDay.dailyRuleBreakdown.regularHoursMonthlyPerPerson).toBe(160);
    expect(sixDay.weeklyRuleBreakdown.overtimeHoursMonthlyPerPerson).toBe(24);
    expect(sixDay.dailyRuleBreakdown.totalMonthlyInvoicePerWorkerYen).toBe(380000);
    expect(sixDay.ruleComparison.legalNote).toContain("変形労働時間制");
    expect(sixDay.ruleComparison.legalNote).toContain("第41条第1号");

    // 2) 5-day 40h variable shift pattern: [9.5, 9.0, 8.5, 7.0, 6.0, 0, 0] -> weekly total = 40.0h (160h / 4wks)
    //    - 1日8時間超: dailyOT = 3.0h/wk (12h/mo), weeklyOT = 0 -> 12h/mo OT, 148h/mo regular
    //    - 週40時間超: 0h/mo OT, 160h/mo regular
    //    Difference = 12h/mo * 25% * 2000 = +6,000 JPY/worker (+24,000 JPY for 4 workers)
    const fiveDay = simulateMonthlyOvertimeAndBilling({
      billingRateYen: 2000,
      hourlyRateYen: 1200,
      headcount: 4,
      attendanceRule: baseRule,
      sampleWeeklyShiftHours: [9.5, 9.0, 8.5, 7.0, 6.0, 0, 0],
      weeksPerMonth: 4,
    });
    expect(fiveDay.dailyRuleBreakdown.overtimeHoursMonthlyPerPerson).toBe(12);
    expect(fiveDay.dailyRuleBreakdown.regularHoursMonthlyPerPerson).toBe(148);
    expect(fiveDay.weeklyRuleBreakdown.overtimeHoursMonthlyPerPerson).toBe(0);
    expect(fiveDay.weeklyRuleBreakdown.regularHoursMonthlyPerPerson).toBe(160);
    expect(fiveDay.ruleComparison.monthlyInvoiceDeltaPerWorkerYen).toBe(6000);
    expect(fiveDay.ruleComparison.monthlyInvoiceDeltaTotalYen).toBe(24000);
    expect(fiveDay.ruleComparison.higherCostMethod).toBe("1日8時間超");

    // 3) 6-day 8h/day shift pattern [8,8,8,8,8,6,0] -> 46h/wk: 1日8時間超 MUST still capture 6h/wk (24h/mo) weekly statutory OT!
    const sixDayFlat = simulateMonthlyOvertimeAndBilling({
      billingRateYen: 2000,
      hourlyRateYen: 1200,
      headcount: 1,
      attendanceRule: baseRule,
      sampleWeeklyShiftHours: [8, 8, 8, 8, 8, 6, 0],
      weeksPerMonth: 4,
    });
    expect(sixDayFlat.dailyRuleBreakdown.overtimeHoursMonthlyPerPerson).toBe(24);
  });

  it("guards ws===we in night overlap, rejects negative reported hours, clamps negative margin, and uses 1.25x for drift risk", () => {
    expect(computeNightOverlapHoursPerShift("04:00", "13:00", "22:00", "05:00")).toBe(1);
    expect(computeNightOverlapHoursPerShift("08:00", "17:00", "22:00", "05:00")).toBe(0);
    // M4: ws === we MUST return 0 (not 24h wrap!)
    expect(computeNightOverlapHoursPerShift("08:00", "08:00", "22:00", "05:00")).toBe(0);
    expect(computeNightOverlapHoursPerShift("22:00", "22:00", "22:00", "05:00")).toBe(0);

    // M4: negative margin clamped cleanly to 0 and flagged
    const negMargin = simulateMonthlyOvertimeAndBilling({
      billingRateYen: 1000,
      hourlyRateYen: 1200,
      headcount: 1,
      attendanceRule: baseRule,
      sampleWeeklyShiftHours: [8, 8, 8, 8, 8, 0, 0],
    });
    expect(negMargin.disclosedMarginRate).toBe(0);
    expect(negMargin.disclosedMarginPercent).toBe(0);
    expect(negMargin.negativeMarginDetected).toBe(true);

    // M4: negative reportedMonthlyHoursPerPerson throws RangeError
    expect(() =>
      simulateMonthlyOvertimeAndBilling({
        billingRateYen: 1900,
        hourlyRateYen: 1200,
        headcount: 2,
        attendanceRule: baseRule,
        reportedMonthlyHoursPerPerson: -5,
      }),
    ).toThrow(RangeError);

    const earlyHarvest = simulateMonthlyOvertimeAndBilling({
      billingRateYen: 2000,
      hourlyRateYen: 1200,
      headcount: 2,
      attendanceRule: {
        ...baseRule,
        standard_start: "04:00",
        standard_end: "13:00",
      },
      sampleWeeklyShiftHours: [8, 8, 8, 8, 8, 0, 0],
      weeksPerMonth: 4,
    });

    // 1h night/day * 5 days * 4 weeks = 20h night/month
    expect(earlyHarvest.nightHoursMonthlyPerPerson).toBe(20);
    // Regular = 160 * 2000 = 320,000; Night surcharge = 20 * 2000 * 0.25 = 10,000 -> 330,000
    expect(earlyHarvest.selectedRuleBreakdown.nightPremiumBillingPerWorkerYen).toBe(10000);
    expect(earlyHarvest.totalMonthlyInvoicePerWorkerYen).toBe(330000);
  });

  it("triggers Timecard vs Reported Hours Drift Warning when diff >= 1.0h/person using 1.25x OT exposure", () => {
    const noDrift = simulateMonthlyOvertimeAndBilling({
      billingRateYen: 1900,
      hourlyRateYen: 1200,
      headcount: 4,
      attendanceRule: baseRule,
      sampleWeeklyShiftHours: [8, 8, 8, 8, 8, 0, 0], // 160h/month
      reportedMonthlyHoursPerPerson: 160.5, // +0.5h < 1.0h threshold
    });
    expect(noDrift.driftWarning.detected).toBe(false);

    const withDrift = simulateMonthlyOvertimeAndBilling({
      billingRateYen: 1900,
      hourlyRateYen: 1200,
      headcount: 4,
      attendanceRule: baseRule,
      sampleWeeklyShiftHours: [8, 8, 8, 8, 8, 0, 0], // 160h/month
      reportedMonthlyHoursPerPerson: 155.5, // -4.5h drift
    });
    expect(withDrift.driftWarning.detected).toBe(true);
    expect(withDrift.driftWarning.diffHoursPerPerson).toBe(-4.5);
    expect(withDrift.driftWarning.monthlyBillingRiskYen).toBe(
      Math.round(4.5 * 1900 * 1.25 * 4),
    );
    expect(withDrift.driftWarning.guidance).toContain("freee");
  });
});

describe("Statutory 派遣3点セット Preview & Compliance Calendar", () => {
  const sampleCompany: CompanyRecord = {
    id: "c1",
    name: "株式会社くまもとグリーンファーム",
    name_kana: "カブシキガイシャクマモトグリーンファーム",
    corporate_number: "5330001012345",
    representative: "肥後 健一",
    address: "熊本県八代市鏡町上鏡123-4",
    phone: "0965-52-1122",
    email: "kenichi@kumamoto-green.example.jp",
    contract_type: "dispatch",
    hourly_rate: 1200,
    billing_rate: 1890,
    payment_terms: "月末締め翌月末払い",
    crop_types: ["施設園芸", "トマト"],
    region: "熊本県",
    portal_completed: false,
    status: "active",
  };

  const sampleSite: DispatchSiteRecord = {
    id: "s1",
    company_id: "c1",
    site_name: "八代第1ハウス",
    address: "熊本県八代市鏡町上鏡123-4",
    supervisor_name: "肥後 健一",
    supervisor_contact: "0965-52-1122",
    complaint_handler_name: "肥後 美咲",
    work_description: "施設トマトの収穫・選果",
    working_hours: { start: "08:00", end: "17:00", break_minutes: 60 },
    working_days: "月〜金",
    overtime_expected_hours: 15,
  };

  const sampleRule: CompanyAttendanceRule = {
    id: "r1",
    company_id: "c1",
    method: "timecard",
    method_details: "AMANO",
    standard_start: "08:00",
    standard_end: "17:00",
    standard_break: 60,
    standard_days_per_week: 5,
    overtime_calculation: "1日8時間超",
    night_premium_start: "22:00",
    night_premium_end: "05:00",
    report_method: "タイムカード写真",
    report_deadline: "翌月第2営業日",
  };

  const sampleDeal: DealRecord = {
    id: "d1",
    company_id: "c1",
    title: "熊本トマト4名",
    stage: "agreement",
    assigned_sales: "クレモ",
    requested_count: 4,
    expected_revenue: 1270080,
    portal_session_id: "ps1",
    portal_progress: 50,
    notes: "",
    activities: [],
  };

  it("builds 100% complete 派遣3点セット when all statutory fields are present and flags missing fields accurately", () => {
    const full = buildDispatchThreeDocsPreview({
      company: sampleCompany,
      site: sampleSite,
      rule: sampleRule,
      deal: sampleDeal,
    });
    expect(full.documents).toHaveLength(3);
    expect(full.completenessScore).toBe(100);
    expect(full.readyToIssue).toBe(true);
    expect(full.missingFields).toHaveLength(0);
    expect(full.individualContract.roshiKyoteiClause).toContain("第30条の4");
    expect(full.dispatchNotice.fields.some((f) => f.value.includes("特定技能1号"))).toBe(true);

    // Strip supervisor & complaint handler -> completeness drops and missingFields reports both
    const incomplete = buildDispatchThreeDocsPreview({
      company: sampleCompany,
      site: {
        ...sampleSite,
        supervisor_name: "",
        complaint_handler_name: "",
      },
      rule: sampleRule,
      deal: sampleDeal,
    });
    expect(incomplete.completenessScore).toBeLessThan(100);
    expect(incomplete.readyToIssue).toBe(false);
    expect(
      incomplete.missingFields.some((m) => m.key === "site.supervisor_name"),
    ).toBe(true);
    expect(
      incomplete.missingFields.some((m) => m.key === "site.complaint_handler_name"),
    ).toBe(true);
  });

  it("flags dispatch_change +14d overdue, deadline===null, renewal <90d/<30d, and overdue patrol visits", () => {
    const asOfDate = "2026-12-05";
    const patrolVisits: PatrolVisitRecord[] = [
      {
        id: "p1",
        company_id: "c1",
        visit_date: "2026-10-25",
        inspector_name: "ヨファ",
        status: "completed",
        summary: "10月巡回完了",
        next_visit_due: "2026-11-25", // 10 days overdue as of 2026-12-05
      },
    ];
    const filings: VisaFilingDeadlineRecord[] = [
      {
        id: "f_dc_overdue",
        company_id: "c1",
        case_type: "dispatch_change",
        cohort_label: "熊本トマト班 (2名)",
        trigger_date: "2026-11-15",
        deadline: addCalendarDays("2026-11-15", 14), // 2026-11-29 -> 6 days overdue
        step: "PREPARING",
        note: "異動後14日届出",
      },
      {
        id: "f_zuiji_null",
        company_id: "c1",
        case_type: "zuiji",
        cohort_label: "熊本選果班 (1名)",
        trigger_date: "2026-12-01",
        deadline: null, // missing deadline!
        step: "PENDING",
        note: "期限未設定テスト",
      },
      {
        id: "f_renewal_20d",
        company_id: "c1",
        case_type: "renewal",
        cohort_label: "熊本育苗班 (2名)",
        trigger_date: "2026-09-25",
        deadline: "2026-12-25", // 20 days remaining -> urgent (<30d)
        step: "PREPARING",
        note: "更新申請至急",
      },
      {
        id: "f_renewal_60d",
        company_id: "c1",
        case_type: "renewal",
        cohort_label: "熊本施設班 (2名)",
        trigger_date: "2026-11-05",
        deadline: "2027-02-03", // 60 days remaining -> warning (<90d)
        step: "PENDING",
        note: "更新申請準備",
      },
      {
        id: "f_done",
        company_id: "c1",
        case_type: "dispatch_change",
        cohort_label: "熊本完了班 (1名)",
        trigger_date: "2026-10-01",
        deadline: "2026-10-15",
        step: "COMPLETED",
        note: "完了済み",
      },
    ];

    const cal = evaluateComplianceCalendar({ patrolVisits, filings, asOfDate });
    expect(cal.overallStatus).toBe("critical");
    expect(cal.patrolCompliance.status).toBe("overdue");
    expect(cal.summary.overdueCount).toBe(1);
    expect(cal.summary.missingDeadlineCount).toBe(1);
    expect(cal.summary.urgentCount).toBe(1);
    expect(cal.summary.warningCount).toBe(1);

    const dcEval = cal.filingEvaluations.find((f) => f.id === "f_dc_overdue");
    expect(dcEval?.severity).toBe("overdue");
    expect(dcEval?.daysRemaining).toBe(-6);

    const nullEval = cal.filingEvaluations.find((f) => f.id === "f_zuiji_null");
    expect(nullEval?.missingDeadline).toBe(true);
    expect(nullEval?.severity).toBe("critical");
    expect(nullEval?.computedStatutoryDeadline).toBe("2026-12-15");

    const doneEval = cal.filingEvaluations.find((f) => f.id === "f_done");
    expect(doneEval?.severity).toBe("ok");
  });

  it("enforces JST dates, rejects rollover dates like 2026-02-31, and uses min(deadline, trigger+14d) for dispatch_change", () => {
    // JST date check: 2026-12-05T16:30:00Z is 2026-12-06 in Asia/Tokyo (UTC+9)
    expect(getTodayJstYmd(new Date("2026-12-05T16:30:00Z"))).toBe("2026-12-06");

    // Rollover date must throw RangeError
    expect(() => addCalendarDays("2026-02-31", 1)).toThrow(RangeError);
    expect(() =>
      evaluateComplianceCalendar({
        patrolVisits: [],
        filings: [],
        asOfDate: "2026-02-31",
      }),
    ).toThrow(RangeError);

    // M5: Stored deadline set 30 days out on dispatch_change -> effectiveDeadline clamped to trigger+14d and mismatch flagged
    const cal = evaluateComplianceCalendar({
      asOfDate: "2026-12-10",
      patrolVisits: [],
      filings: [
        {
          id: "f_mismatch",
          company_id: "c1",
          case_type: "dispatch_change",
          cohort_label: "熊本トマト班 (2名)",
          trigger_date: "2026-11-20",
          deadline: "2026-12-20", // erroneously 30 days later; statutory 14d limit is 2026-12-04!
          step: "PREPARING",
          note: "誤設定テスト",
        },
      ],
    });
    const ev = cal.filingEvaluations[0]!;
    expect(ev.computedStatutoryDeadline).toBe("2026-12-04");
    expect(ev.effectiveDeadline).toBe("2026-12-04");
    expect(ev.deadlineMismatch).toBe(true);
    expect(ev.severity).toBe("overdue");
    expect(ev.daysRemaining).toBe(-6);
  });
});

describe("Zero-PII Airlock & Zone 1 Store Lifecycle", () => {
  it("strips all Zone 1 PII in buildAnonymousIntelArgs and rejects smuggled PII", async () => {
    const store = getPhase3Store();
    const bundle = await store.getProposalBundle(DEMO_PROPOSAL_TOKENS.kumamoto);
    expect(bundle).not.toBeNull();

    const anonArgs = buildAnonymousIntelArgs(bundle!.proposal);
    expect(containsPiiInValue(anonArgs).detected).toBe(false);

    // Ensure ONLY whitelisted anonymous keys exist (zero company/contact PII)
    const keys = Object.keys(anonArgs).sort();
    expect(keys).toEqual([
      "cropTypes",
      "expectedAnnualStandbyDays",
      "hourlyRateYen",
      "municipality",
      "prefecture",
      "requestedCount",
      "targetNetMarginRate",
      "targetStartDate",
    ]);
    const serialized = JSON.stringify(anonArgs);
    expect(serialized).not.toContain(bundle!.company.name);
    expect(serialized).not.toContain(bundle!.company.email);
    expect(serialized).not.toContain(bundle!.company.phone);
    expect(serialized).not.toContain(bundle!.company.representative);

    // Smuggling a full-width phone number into municipality must throw ZeroPiiViolationError
    expect(() =>
      buildAnonymousIntelArgs({
        ...bundle!.proposal,
        municipality: "八代市 ０９０－１２３４－５６７８",
      }),
    ).toThrow(ZeroPiiViolationError);

    // Portal leadtime airlock check
    const leadtimeArgs = buildAnonymousPortalLeadtimeArgs({
      prefecture: "熊本県",
      requestedCount: 4,
      targetStartDate: "2027-09-01",
    });
    expect(containsPiiInValue(leadtimeArgs).detected).toBe(false);
  });

  it("blocks proposal acceptance with MinWageViolationError (422) below FY2026 minimum wage and succeeds when compliant", async () => {
    const store = getPhase3Store();

    // Update Kumamoto hourly wage below FY2026 statutory minimum (1,092 JPY)
    const updatedLow = await store.updateProposalTerms(DEMO_PROPOSAL_TOKENS.kumamoto, {
      hourlyRateYen: 1050,
      requestedCount: 5,
    });
    expect(updatedLow.minWage2026Yen).toBe(1092);
    expect(updatedLow.minWageEvaluation.minWageViolation).toBe(true);
    expect(updatedLow.deal.requested_count).toBe(5);

    // Acceptance MUST throw MinWageViolationError (HTTP 422) using authoritative server min wage
    await expect(
      store.acceptProposalTerms(DEMO_PROPOSAL_TOKENS.kumamoto, {
        acceptedBy: "肥後 健一",
      }),
    ).rejects.toBeInstanceOf(MinWageViolationError);

    // Fix wage to compliant 1,220 JPY and accept
    await store.updateProposalTerms(DEMO_PROPOSAL_TOKENS.kumamoto, {
      hourlyRateYen: 1220,
    });
    const accepted = await store.acceptProposalTerms(DEMO_PROPOSAL_TOKENS.kumamoto, {
      acceptedBy: "肥後 健一",
    });

    expect(accepted.proposal.status).toBe("accepted");
    expect(accepted.deal.stage).toBe("agreement");
    // H1: High-entropy portal token (192 bits base64url = 32 chars) & session ID (128 bits hex = 32 chars)
    expect(accepted.portalToken).toMatch(/^portal_[A-Za-z0-9_-]{32}$/);
    expect(accepted.session.id).toMatch(/^portal_sess_[0-9a-f]{32}$/);
    expect(accepted.portalUrl).toBe(`/portal/${accepted.portalToken}`);

    // C2: Proposal is immutable after acceptance (update & duplicate accept throw Phase3ConflictError 409)
    await expect(
      store.updateProposalTerms(DEMO_PROPOSAL_TOKENS.kumamoto, { hourlyRateYen: 1300 }),
    ).rejects.toBeInstanceOf(Phase3ConflictError);
    await expect(
      store.acceptProposalTerms(DEMO_PROPOSAL_TOKENS.kumamoto, { acceptedBy: "別担当者" }),
    ).rejects.toBeInstanceOf(Phase3ConflictError);

    // Newly created portal token resolves immediately via getPortalBundle
    const createdPortal = await store.getPortalBundle(accepted.portalToken);
    expect(createdPortal).not.toBeNull();
    expect(createdPortal?.deal.stage).toBe("agreement");
    expect(createdPortal?.deal.portal_progress).toBe(0);
  });

  it("blocks write-before-check PII poisoning in updateProposalTerms and supports disabling demo seeds + honest Supabase mode", async () => {
    const store = getPhase3Store();

    // H3: cropTypes with digits/phone/email must fail BEFORE mutating state
    await expect(
      store.updateProposalTerms(DEMO_PROPOSAL_TOKENS.kumamoto, {
        cropTypes: ["090-1234-5678"],
      }),
    ).rejects.toBeInstanceOf(Phase3ValidationError);

    const afterRejected = await store.getProposalBundle(DEMO_PROPOSAL_TOKENS.kumamoto);
    expect(afterRejected?.proposal.crop_types).toEqual(["施設園芸", "トマト"]);

    // H6: Honest persistenceMode label when Supabase env vars are set
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";
    const supaBundle = await store.getProposalBundle(DEMO_PROPOSAL_TOKENS.kumamoto);
    expect(supaBundle?.persistenceMode).toBe("memory_with_supabase_sync");
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    // H1: Disabling demo seeds produces an empty store
    process.env.ENABLE_PHASE3_DEMO_SEEDS = "false";
    resetDemoStoreForTesting();
    expect(await store.getProposalBundle(DEMO_PROPOSAL_TOKENS.kumamoto)).toBeNull();
    expect(await store.getPortalBundle(DEMO_PORTAL_TOKENS.kumamoto)).toBeNull();
    delete process.env.ENABLE_PHASE3_DEMO_SEEDS;
    resetDemoStoreForTesting();
  });

  it("enforces C1 (no Step 6 bypass), C3 (Ops lock & monotonic visa steps), C4 (Step 3 server GCS/status & post-sign lock), and progresses Steps 1–6", async () => {
    const store = getPhase3Store();
    const token = DEMO_PORTAL_TOKENS.kumamoto;

    const initial = await store.getPortalBundle(token);
    expect(initial).not.toBeNull();
    expect(initial!.deal.portal_progress).toBe(0);
    expect(initial!.deal.stage).toBe("agreement");

    // C1: Direct Step 6 bypass before Steps 1–5 & Step 4 MUST fail
    await expect(
      store.updatePortalStep(token, 6, {
        signerName: "肥後 健一",
        agreedToContracts: true,
      }),
    ).rejects.toBeInstanceOf(Phase3ValidationError);

    // C3: Active Ops Hub mutations MUST be blocked (409) before Step 6 is completed
    const today = getTodayJstYmd();
    await expect(
      store.addPatrolVisit(token, {
        visit_date: today,
        inspector_name: "ヨファ",
        status: "completed",
        summary: "未開放テスト",
      }),
    ).rejects.toBeInstanceOf(Phase3ConflictError);

    // Step 1 rejects invalid corporate number check digit
    await expect(
      store.updatePortalStep(token, 1, { corporate_number: "1234567890123" }),
    ).rejects.toBeInstanceOf(Phase3ValidationError);

    // Step 1 valid -> 17%
    const s1 = await store.updatePortalStep(token, 1, {
      corporate_number: "5330-0010-12345",
      name: "株式会社くまもとグリーンファーム",
      representative: "肥後 健一",
      address: "熊本県八代市鏡町上鏡123-4",
    });
    expect(s1.session.step1_completed).toBe(true);
    expect(s1.deal.portal_progress).toBe(17);

    // Step 2 -> 33%
    const s2 = await store.updatePortalStep(token, 2, {
      site_name: "八代鏡町 第2トマト施設ハウス",
      supervisor_name: "肥後 健一",
      supervisor_contact: "0965-52-1122",
      complaint_handler_name: "肥後 美咲",
      work_description: "施設ミニトマトの誘引・収穫・選果",
      working_hours: { start: "08:00", end: "17:00", break_minutes: 60 },
      working_days: "月〜金",
      overtime_expected_hours: 16,
    });
    expect(s2.session.step2_completed).toBe(true);
    expect(s2.deal.portal_progress).toBe(33);
    expect(s2.threeDocsPreview.completenessScore).toBe(100);

    // C4: Step 3 rejects path traversal and non-allowlisted category
    await expect(
      store.updatePortalStep(token, 3, {
        document: { category: "business_license", fileName: "../../etc/passwd" },
      }),
    ).rejects.toBeInstanceOf(Phase3ValidationError);
    await expect(
      store.updatePortalStep(token, 3, {
        document: { category: "unknown_cat", fileName: "test.pdf" },
      }),
    ).rejects.toBeInstanceOf(Phase3ValidationError);

    // C4: Step 3 requires all 3 mandatory categories (agriculture_council is already seeded, need business_license & labor_agreement)
    await expect(
      store.updatePortalStep(token, 3, {
        documents: [{ category: "business_license", fileName: "touki.pdf" }],
      }),
    ).rejects.toBeInstanceOf(Phase3ValidationError);

    // C4: Step 3 ignores client gcsPath & forces status === "uploaded"
    const s3 = await store.updatePortalStep(token, 3, {
      documents: [
        {
          category: "business_license",
          fileName: "touki_2026.pdf",
          gcsPath: "gs://evil-bucket/injected.pdf",
          status: "verified",
        },
        {
          category: "labor_agreement",
          fileName: "labor_agreement_2026.pdf",
          status: "verified",
        },
      ],
    });
    expect(s3.session.step3_completed).toBe(true);
    expect(s3.deal.portal_progress).toBe(50);
    const uploadedLicense = s3.session.documents.find((d) => d.fileName === "touki_2026.pdf");
    expect(uploadedLicense?.status).toBe("uploaded");
    expect(uploadedLicense?.gcsPath).toBe(
      "gs://sugukuru-visa-docs/portal_sess_kumamoto_demo/business_license_touki_2026.pdf",
    );

    // Step 4 without all 4 confirmations must fail
    await expect(
      store.updatePortalStep(token, 4, { confirmedLaw36: true }, "203.0.113.42"),
    ).rejects.toBeInstanceOf(Phase3ValidationError);

    // Step 4 valid -> 67% + timestamp & rightmost untrusted IP stamped + client explanationPdfGcs ignored
    const s4 = await store.updatePortalStep(
      token,
      4,
      {
        confirmedLaw36: true,
        confirmedMarginDisclosure: true,
        confirmedRoshiKyotei: true,
        confirmedAgriCouncil: true,
        explanationPdfGcs: "gs://attacker-bucket/fake.pdf",
      },
      "198.51.100.1, 203.0.113.42",
    );
    expect(s4.session.step4_completed).toBe(true);
    expect(s4.session.explanation_confirmed_at).not.toBeNull();
    expect(s4.session.explanation_ip_address).toBe("203.0.113.42");
    expect(s4.session.explanation_pdf_gcs).toMatch(
      /^gs:\/\/sugukuru-visa-docs\/portal_sess_kumamoto_demo\/explanation_art36_\d{4}-\d{2}-\d{2}\.pdf$/,
    );
    expect(s4.deal.portal_progress).toBe(67);

    // C4: Re-submitting Step 4 throws Phase3ConflictError (immutable audit stamp)
    await expect(
      store.updatePortalStep(token, 4, { confirmedAll: true }, "198.51.100.9"),
    ).rejects.toBeInstanceOf(Phase3ConflictError);

    // Step 5 -> 83% + switches to 週40時間超 & evaluates timecard drift
    const s5 = await store.updatePortalStep(token, 5, {
      method: "app",
      method_details: "ジョブカン勤怠管理",
      overtime_calculation: "週40時間超",
      reportedMonthlyHoursPerPerson: 150,
    });
    expect(s5.session.step5_completed).toBe(true);
    expect(s5.attendanceRule.overtime_calculation).toBe("週40時間超");
    expect(s5.overtimeSimulation.selectedMethod).toBe("週40時間超");
    expect(s5.overtimeSimulation.driftWarning.detected).toBe(true);
    expect(s5.deal.portal_progress).toBe(83);

    // Step 6 -> 100% + company.portal_completed = true + deal.stage = "preparation"
    const s6 = await store.updatePortalStep(token, 6, {
      signerName: "肥後 健一",
      agreedToContracts: true,
    });
    expect(s6.session.step6_completed).toBe(true);
    expect(s6.session.signed_at).not.toBeNull();
    expect(s6.session.signer_name).toBe("肥後 健一");
    expect(s6.company.portal_completed).toBe(true);
    expect(s6.deal.portal_progress).toBe(100);
    expect(s6.deal.stage).toBe("preparation");

    // C4: Post-sign immutability — Steps 1–6 locked with Phase3ConflictError (409)
    await expect(
      store.updatePortalStep(token, 1, { name: "改ざん株式会社" }),
    ).rejects.toBeInstanceOf(Phase3ConflictError);
    await expect(
      store.updatePortalStep(token, 6, { signerName: "別署名者", agreedToContracts: true }),
    ).rejects.toBeInstanceOf(Phase3ConflictError);

    // H5/M5: Reject future visit_date when status === "completed"
    await expect(
      store.addPatrolVisit(token, {
        visit_date: addCalendarDays(today, 5),
        inspector_name: "ヨファ",
        status: "completed",
        summary: "未来日テスト",
      }),
    ).rejects.toBeInstanceOf(Phase3ValidationError);

    // Post-onboarding Ops: log monthly patrol visit & advance dispatch_change filing step
    const afterPatrol = await store.addPatrolVisit(token, {
      visit_date: today,
      inspector_name: "ヨファ",
      status: "completed",
      summary: "月次定期巡回訪問実施・職場環境良好。",
    });
    expect(afterPatrol.patrolVisits.length).toBe(2);
    expect(afterPatrol.complianceCalendar.patrolCompliance.status).toBe("compliant");

    const dcFilingId = afterPatrol.filings.find(
      (f) => f.case_type === "dispatch_change",
    )!.id;
    const afterFiling = await store.updateFilingStep(
      token,
      dcFilingId,
      "COMPLETED",
      "福岡入管へOSAS提出完了",
    );
    const updatedFiling = afterFiling.filings.find((f) => f.id === dcFilingId);
    expect(updatedFiling?.step).toBe("COMPLETED");

    // C3: Reject backward VisaCaseStep regression (COMPLETED -> PENDING)
    await expect(
      store.updateFilingStep(token, dcFilingId, "PENDING"),
    ).rejects.toBeInstanceOf(Phase3ConflictError);

    // C3: Unknown/expired portal token rejected consistently
    await expect(
      store.addPatrolVisit("non-existent-portal", {
        visit_date: today,
        inspector_name: "ヨファ",
        status: "completed",
        summary: "期限切れテスト",
      }),
    ).rejects.toBeInstanceOf(Phase3NotFoundError);
  });

  it("syncs patrol visits and maps visa_cases columns accurately while logging Supabase failures (H6)", async () => {
    const store = getPhase3Store();
    const token = DEMO_PORTAL_TOKENS.active;
    process.env.SUPABASE_URL = "https://mock.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-key";

    const syncedCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      syncedCalls.push({ url, body });
      // Simulate failure on first call (patrol_visits) to verify console.error logging
      if (url.includes("/patrol_visits")) {
        return new Response("db error", { status: 500 });
      }
      return new Response(null, { status: 201 });
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const today = getTodayJstYmd();
      const patrolBundle = await store.addPatrolVisit(token, {
        visit_date: today,
        inspector_name: "ヨファ",
        status: "completed",
        summary: "Supabase同期テスト巡回",
      });
      expect(patrolBundle.persistenceMode).toBe("memory_with_supabase_sync");
      expect(syncedCalls.some((c) => c.url.endsWith("/rest/v1/patrol_visits"))).toBe(true);
      expect(errorSpy).toHaveBeenCalled();

      const filingId = patrolBundle.filings[0]!.id;
      await store.updateFilingStep(token, filingId, "SUBMITTED", "OSAS提出テスト");
      const visaSync = syncedCalls.find((c) => c.url.endsWith("/rest/v1/visa_cases"));
      expect(visaSync).toBeDefined();
      expect(visaSync?.body.id).toBe(filingId);
      expect(visaSync?.body.step).toBe("SUBMITTED");
      expect(typeof visaSync?.body.submitted_at).toBe("string");
      expect(Array.isArray(visaSync?.body.history)).toBe(true);
      expect(Array.isArray(visaSync?.body.comments)).toBe(true);
      // Ensure non-existent schema columns are NOT sent to `visa_cases`
      expect("cohort_label" in (visaSync?.body ?? {})).toBe(false);
      expect("company_id" in (visaSync?.body ?? {})).toBe(false);
    } finally {
      fetchSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });
});
