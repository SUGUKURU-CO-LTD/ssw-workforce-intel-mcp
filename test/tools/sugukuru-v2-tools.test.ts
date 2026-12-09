/**
 * スグクル実務ツール v2（4本）の包括テスト。
 * Comprehensive tests for the 4 Sugukuru operational v2 tools:
 * - intel_simulate_dispatch_unit_economics
 * - intel_generate_sales_pitch_pack
 * - intel_optimize_dispatch_relay
 * - intel_plan_recruitment_leadtime
 */

import { describe, expect, it, vi } from "vitest";
import { MinimumWageBundledCsvFetcher } from "../../src/adapters/minimum-wage-bundled-csv-fetcher.js";
import { registerGenerateSalesPitchPack } from "../../src/tools/generate-sales-pitch-pack.js";
import { registerOptimizeDispatchRelay } from "../../src/tools/optimize-dispatch-relay.js";
import { registerPlanRecruitmentLeadtime } from "../../src/tools/plan-recruitment-leadtime.js";
import { registerSimulateDispatchUnitEconomics } from "../../src/tools/simulate-dispatch-unit-economics.js";
import type {
  GenerateSalesPitchPackOutput,
  OptimizeDispatchRelayOutput,
  PlanRecruitmentLeadtimeOutput,
  SimulateDispatchUnitEconomicsOutput,
} from "../../src/types/intel.js";
import { createFakeEngine, createFakeServer } from "../helpers.js";

// ============================================================================
// 1. intel_simulate_dispatch_unit_economics
// ============================================================================

describe("intel_simulate_dispatch_unit_economics", () => {
  it("稼働率調整 StandbyLoss・所定内ベース休業手当・派遣法第23条第5項マージン率・B*逆算・農家ROIを正確に算出する", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    const mwFetcher = new MinimumWageBundledCsvFetcher();
    registerSimulateDispatchUnitEconomics(server as never, engine, mwFetcher);

    const W = 1200;
    const H_reg = 168;
    const H_ot = 20;
    const expectedAnnualStandbyDays = 25;
    const targetNetMarginRate = 0.2;
    const r_si = 0.155;

    const result = (await server.call("intel_simulate_dispatch_unit_economics", {
      prefecture: "鹿児島県",
      municipality: "鹿屋市",
      cropTypes: ["さつまいも", "露地野菜"],
      hourlyRateYen: W,
      targetNetMarginRate,
      monthlyScheduledHours: H_reg,
      overtimeHoursMonthly: H_ot,
      overtimeBillMultiplier: 1.25,
      employerSocialInsuranceRate: r_si,
      paidLeaveReserveRate: 0.0417,
      housingSubsidyNetYen: 20_000,
      shuttleCostMonthlyYen: 15_000,
      registrationSupportAndCouncilMonthlyYen: 25_000,
      initialRecruitmentAndTravelYen: 240_000,
      contractMonths: 12,
      expectedAnnualStandbyDays,
      farmerAlternativeCostMonthlyYen: 420_000,
      expectedAvoidedCropLossYenMonthly: 80_000,
    })) as {
      structuredContent: SimulateDispatchUnitEconomicsOutput;
      isError?: boolean;
    };

    expect(result.isError).toBeUndefined();
    const out = result.structuredContent;

    // 1. Utilization u = 1 - 25/252
    const expectedU = 1 - expectedAnnualStandbyDays / 252;
    expect(out.utilizationFactor).toBeCloseTo(expectedU, 3);

    // 2. Non-overtime AvgDailyWage = max(W*H_reg/30.4, 0.6*(W*H_reg/21))
    const expectedAvgDailyWage = Math.max((W * H_reg) / 30.4, 0.6 * ((W * H_reg) / 21));
    const expectedKyugyo = Math.round(
      (expectedAnnualStandbyDays / 12) * 0.6 * expectedAvgDailyWage * (1 + r_si),
    );
    expect(out.kyugyoTeateMonthlyYen).toBeCloseTo(expectedKyugyo, -1);

    // 3. B* target margin solver ensures netContributionMarginRate >= targetNetMarginRate (modulo ceil)
    expect(out.appliedBillingRateYen).toBe(out.recommendedBillingRateYen);
    expect(out.netContributionMarginRate).toBeGreaterThanOrEqual(targetNetMarginRate - 0.005);

    // 4. Worker Dispatch Act Art. 23(5) DisclosedMarginRate = (B_eff - W_eff) / B_eff
    const totalHours = H_reg + H_ot;
    const bEff = (out.appliedBillingRateYen * H_reg + out.appliedBillingRateYen * 1.25 * H_ot) / totalHours;
    const wEff = (W * H_reg + W * 1.25 * H_ot) / totalHours;
    const expectedDisclosed = (bEff - wEff) / bEff;
    expect(out.disclosedMarginRate).toBeCloseTo(expectedDisclosed, 3);

    // 5. FY2026 minimum wage compliance (鹿児島県 >= 1000ish, 1200 passes)
    expect(out.minWage2026Yen).not.toBeNull();
    expect(out.minWageViolation).toBe(false);
    expect(out.roshiKyoteiNotice).toContain("労使協定方式");

    // 6. Farmer ROI
    expect(out.farmerRoi.savingsVsAlternativeOrLossYen).toBe(
      Math.round(500_000 - out.activeRevenueMonthlyYen),
    );
  });

  it("FY2026 地域別最低賃金を下回る時給では minWageViolation: true を返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    const mwFetcher = new MinimumWageBundledCsvFetcher();
    registerSimulateDispatchUnitEconomics(server as never, engine, mwFetcher);

    const result = (await server.call("intel_simulate_dispatch_unit_economics", {
      prefecture: "東京都",
      cropTypes: ["都市農業"],
      hourlyRateYen: 1050, // FY2026 Tokyo min wage is > 1150
      billingRateYen: 2200,
    })) as { structuredContent: SimulateDispatchUnitEconomicsOutput };

    expect(result.structuredContent.minWageViolation).toBe(true);
    expect(result.structuredContent.roshiKyoteiNotice).toContain("警告");
  });

  it("ゼロ除算・不正パラメータガード（u<=0, hours<=0, tau>=0.60）で isError: true を返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerSimulateDispatchUnitEconomics(server as never, engine, null);

    // expectedAnnualStandbyDays >= 252 rejected (schema max 251) -> isError: true
    const standbyErr = (await server.call("intel_simulate_dispatch_unit_economics", {
      prefecture: "鹿児島県",
      hourlyRateYen: 1200,
      expectedAnnualStandbyDays: 252,
    })) as { isError?: boolean };
    expect(standbyErr.isError).toBe(true);

    // monthlyScheduledHours <= 0 -> isError: true
    const zeroHoursErr = (await server.call("intel_simulate_dispatch_unit_economics", {
      prefecture: "鹿児島県",
      hourlyRateYen: 1200,
      monthlyScheduledHours: 0,
      overtimeHoursMonthly: 0,
    })) as { isError?: boolean };
    expect(zeroHoursErr.isError).toBe(true);

    // targetNetMarginRate >= 1 -> isError: true
    const badMarginErr = (await server.call("intel_simulate_dispatch_unit_economics", {
      prefecture: "鹿児島県",
      hourlyRateYen: 1200,
      targetNetMarginRate: 1.0,
    })) as { isError?: boolean };
    expect(badMarginErr.isError).toBe(true);
  });

  it("PII 入力時は isError: true で拒否する", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerSimulateDispatchUnitEconomics(server as never, engine, null);

    const res = (await server.call("intel_simulate_dispatch_unit_economics", {
      prefecture: "鹿児島県",
      municipality: "090-1234-5678",
      hourlyRateYen: 1200,
    })) as { isError?: boolean; content: { text: string }[] };

    expect(res.isError).toBe(true);
    expect(JSON.parse(res.content[0]!.text).error).toBe("PII detected in input");
  });
});

// ============================================================================
// 2. intel_generate_sales_pitch_pack
// ============================================================================

describe("intel_generate_sales_pitch_pack", () => {
  it("2025年農林業センサス・市町村産出額・73,300枠・農業派遣特例・KP2MI/LPK・FY2026補助金を統合した提案パックを生成する", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGenerateSalesPitchPack(server as never, engine);

    const res = (await server.call("intel_generate_sales_pitch_pack", {
      prefecture: "鹿児島県",
      municipality: "鹿屋市",
      cropTypes: ["養豚", "飼料用とうもろこし"],
      requestedCount: 5,
      targetStartMonth: "2027-07",
      audience: "agri_corp",
    })) as { structuredContent: GenerateSalesPitchPackOutput; isError?: boolean };

    expect(res.isError).toBeUndefined();
    const out = res.structuredContent;
    expect(out.prefecture).toBe("鹿児島県");
    expect(out.municipality).toBe("鹿屋市");
    expect(out.evidenceBlocks.length).toBeGreaterThanOrEqual(6);
    expect(out.evidenceBlocks.map((b) => b.id)).toContain("agri-census-2025");
    expect(out.evidenceBlocks.map((b) => b.id)).toContain("agri-dispatch-compliance");
    expect(out.markdownDeck).toContain("73,300");
    expect(out.markdownDeck).toContain("農業特定技能協議会");
    expect(out.markdownDeck).toContain("社会保険労務士");
    expect(["lombok_lpk", "domestic_transfer", "internal_relay"]).toContain(out.recommendedTrack);
  });

  it("targetStartMonth 省略時は現在 UTC 日付の4か月後 (YYYY-MM) をデフォルト設定する", async () => {
    vi.useFakeTimers();
    try {
      // Oct 31 -> 4 months ahead must be 2027-02 (not 2027-03 due to 31-day overflow)
      vi.setSystemTime(new Date("2026-10-31T23:59:59Z"));
      const engine = createFakeEngine();
      const server = createFakeServer();
      registerGenerateSalesPitchPack(server as never, engine);

      const res = (await server.call("intel_generate_sales_pitch_pack", {
        prefecture: "茨城県",
        cropTypes: ["露地野菜"],
      })) as { structuredContent: GenerateSalesPitchPackOutput; isError?: boolean };

      expect(res.isError).toBeUndefined();
      expect(res.structuredContent.targetStartMonth).toBe("2027-02");
      expect(res.structuredContent.requestedCount).toBe(3);
      expect(res.structuredContent.audience).toBe("agri_corp");
    } finally {
      vi.useRealTimers();
    }
  });

  it("PII 入力時は isError: true で拒否する", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGenerateSalesPitchPack(server as never, engine);

    const res = (await server.call("intel_generate_sales_pitch_pack", {
      prefecture: "熊本県",
      cropTypes: ["トマト", "worker@example.com"],
      targetStartMonth: "2027-04",
    })) as { isError?: boolean };
    expect(res.isError).toBe(true);
  });
});

// ============================================================================
// 3. intel_optimize_dispatch_relay
// ============================================================================

describe("intel_optimize_dispatch_relay", () => {
  it("季節リレーのマッチング・休業手当削減・12か月稼働率・65-70%構成比・14日以内随時届出期限を算出する", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerOptimizeDispatchRelay(server as never, engine);

    const res = (await server.call("intel_optimize_dispatch_relay", {
      standbyHeadcount: 2,
      activeSiteCohorts: [
        {
          siteKey: "KUMAMOTO-WINTER-01",
          prefecture: "熊本県",
          cropTypes: ["トマト", "いちご"],
          staffCount: 4,
          contractEndMonth: "2026-04",
        },
        {
          siteKey: "MIYAZAKI-POULTRY-01",
          prefecture: "宮崎県",
          cropTypes: ["養鶏", "ブロイラー"],
          staffCount: 12,
          contractEndMonth: "2026-12",
        },
      ],
      openDealDemands: [
        {
          dealKey: "IBARAKI-SUMMER-01",
          prefecture: "茨城県",
          cropTypes: ["レタス", "キャベツ"],
          requestedCount: 5,
          startMonth: "2026-05",
          endMonth: "2026-10",
        },
      ],
      avgHourlyRateYen: 1150,
      dailyHousingSupportFixedYen: 1500,
    })) as { structuredContent: OptimizeDispatchRelayOutput; isError?: boolean };

    expect(res.isError).toBeUndefined();
    const out = res.structuredContent;
    expect(out.relayPairs.length).toBeGreaterThanOrEqual(2);
    expect(out.totalEstimatedStandbyDaysSaved).toBeGreaterThan(0);
    expect(out.totalSavedKyugyoTeateYen).toBeGreaterThan(0);
    expect(out.monthlyUtilizationForecast).toHaveLength(12);

    // 14-day dispatch_change compliance action
    expect(out.complianceActions.length).toBe(out.relayPairs.length);
    for (const act of out.complianceActions) {
      expect(act.caseType).toBe("dispatch_change");
      expect(act.filingRule).toContain("14日以内");
    }

    // 12 / (2 + 4 + 12) = 66.7% -> inside 65-70% target
    expect(out.portfolioMixRecommendation).toContain("最適バランス");
  });

  it("PII 入力時は isError: true で拒否する", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerOptimizeDispatchRelay(server as never, engine);

    const res = (await server.call("intel_optimize_dispatch_relay", {
      activeSiteCohorts: [
        {
          siteKey: "SITE-1234567890123456", // 16 digits -> NIK
          prefecture: "熊本県",
          cropTypes: ["トマト"],
          staffCount: 2,
          contractEndMonth: "2026-05",
        },
      ],
    })) as { isError?: boolean };
    expect(res.isError).toBe(true);
  });
});

// ============================================================================
// 4. intel_plan_recruitment_leadtime
// ============================================================================

describe("intel_plan_recruitment_leadtime", () => {
  it("3トラック逆算・入管局COE審査日数(2-4月+15日バッファ)・LPK月間枠超過キュー・変更許可前就労禁止・14日事後届出を返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerPlanRecruitmentLeadtime(server as never, engine);

    const res = (await server.call("intel_plan_recruitment_leadtime", {
      targetStartDate: "2027-04-15",
      currentDate: "2026-09-01",
      prefecture: "茨城県",
      requestedCount: 20, // Exceeds 15/month cohort slot -> adds queue days
      track: "all",
      entryJapaneseLevel: "none",
      asatPassed: false,
    })) as { structuredContent: PlanRecruitmentLeadtimeOutput; isError?: boolean };

    expect(res.isError).toBeUndefined();
    const out = res.structuredContent;
    expect(out.tracks).toHaveLength(3);

    const lombok = out.tracks.find((t) => t.track === "lombok_lpk")!;
    const domestic = out.tracks.find((t) => t.track === "domestic_transfer")!;
    const relay = out.tracks.find((t) => t.track === "internal_relay")!;

    expect(lombok).toBeDefined();
    expect(lombok.milestones.some((m) => m.step.includes("順番待ち"))).toBe(true);
    expect(lombok.notes.some((n) => n.includes("+15日"))).toBe(true);
    expect(lombok.bureauJurisdiction).toContain("東京");

    expect(domestic.notes.some((n) => n.includes("就労不可"))).toBe(true);
    expect(relay.totalLeadDays).toBeLessThanOrEqual(14);
    expect(relay.notes.some((n) => n.includes("14日以内"))).toBe(true);
    expect(out.lpkCapacityStatus.sufficientForRequest).toBe(true);
  });

  it("緊急開始日で全トラック不可の場合は recommendedTrack: null と degraded: true を返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerPlanRecruitmentLeadtime(server as never, engine);

    const res = (await server.call("intel_plan_recruitment_leadtime", {
      targetStartDate: "2026-09-03",
      currentDate: "2026-09-01",
      prefecture: "鹿児島県",
      requestedCount: 3,
      track: "all",
    })) as { structuredContent: PlanRecruitmentLeadtimeOutput };

    expect(res.structuredContent.recommendedTrack).toBeNull();
    expect(res.structuredContent.degraded).toBe(true);
  });

  it("PII 入力時は isError: true で拒否する", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerPlanRecruitmentLeadtime(server as never, engine);

    const res = (await server.call("intel_plan_recruitment_leadtime", {
      targetStartDate: "2027-06-01",
      prefecture: "AB1234567",
      requestedCount: 2,
    })) as { isError?: boolean };
    expect(res.isError).toBe(true);
  });
});
