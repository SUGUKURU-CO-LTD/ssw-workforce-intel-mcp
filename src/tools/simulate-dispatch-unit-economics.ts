/**
 * intel_simulate_dispatch_unit_economics — 特定技能（農業）派遣の単価・粗利・休業手当・最賃・農家ROIシミュレーター。
 */

import { type IntelEngine, normalizePrefecture } from "../core/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { MinimumWageBundledCsvFetcher } from "../adapters/minimum-wage-bundled-csv-fetcher.js";
import { UI_URIS } from "../mcp-server.js";
import {
  SimulateDispatchUnitEconomicsInputSchema,
  SimulateDispatchUnitEconomicsOutputSchema,
} from "../types/intel.js";
import { getServerEdition, registerStandardTool } from "./register-standard-tool.js";

const WORKING_DAYS_PER_YEAR = 252;

export function registerSimulateDispatchUnitEconomics(
  server: Pick<McpServer, "registerTool">,
  _engine: IntelEngine,
  minimumWageFetcher?: MinimumWageBundledCsvFetcher | null,
): void {
  let cachedDefaultMinWageFetcher: MinimumWageBundledCsvFetcher | null | undefined =
    minimumWageFetcher;

  const getMinWageFetcher = (): MinimumWageBundledCsvFetcher | null => {
    if (cachedDefaultMinWageFetcher !== undefined) return cachedDefaultMinWageFetcher;
    try {
      cachedDefaultMinWageFetcher = new MinimumWageBundledCsvFetcher();
    } catch {
      cachedDefaultMinWageFetcher = null;
    }
    return cachedDefaultMinWageFetcher;
  };

  registerStandardTool(server, {
    name: "intel_simulate_dispatch_unit_economics",
    title: "派遣単価・ユニットエコノミクス試算 / Unit Economics & Margin Simulator",
    description:
      "派遣・特定技能人材の1名あたり月次収支・休業手当・派遣法第23条第5項マージン率・推奨請求単価 B*・令和8年度最賃違反チェック・受入先ROIを算出する。" +
      " Simulate monthly dispatch unit economics, statutory margin, and FY2026 minimum wage compliance.",
    inputSchema: SimulateDispatchUnitEconomicsInputSchema,
    outputSchema: SimulateDispatchUnitEconomicsOutputSchema,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    ui: {
      resourceUri: UI_URIS.pricingSimulator,
      entrypoints: { aux_pane: {} },
    },
    spanName: "simulate_dispatch_unit_economics",
    spanAttributes: (args) => ({
      prefecture: args.prefecture,
      hourlyRateYen: args.hourlyRateYen,
      expectedAnnualStandbyDays: args.expectedAnnualStandbyDays,
    }),
    handler: async (args) => {
      const prefNorm = normalizePrefecture(args.prefecture);
      if (!prefNorm.ok) {
        return {
          isError: true as const,
          error: `${prefNorm.error} 候補例: ${prefNorm.candidates.slice(0, 10).join("、")}…`,
        };
      }
      const prefecture = prefNorm.value;

      const {
        municipality,
        cropTypes,
        hourlyRateYen: W,
        billingRateYen,
        targetNetMarginRate: tau,
        monthlyScheduledHours: H_reg,
        overtimeHoursMonthly: H_ot,
        overtimeBillMultiplier: beta_ot,
        employerSocialInsuranceRate: r_si,
        paidLeaveReserveRate: r_pto,
        housingSubsidyNetYen: C_housing,
        shuttleCostMonthlyYen: C_shuttle,
        registrationSupportAndCouncilMonthlyYen: C_support,
        initialRecruitmentAndTravelYen: C_init,
        contractMonths: M,
        expectedAnnualStandbyDays,
        farmerAlternativeCostMonthlyYen,
        expectedAvoidedCropLossYenMonthly,
      } = args;

      const u = Math.max(0, 1 - expectedAnnualStandbyDays / WORKING_DAYS_PER_YEAR);
      if (u <= 0) {
        return {
          isError: true as const,
          error:
            "稼働率 u が 0 以下となるため請求単価およびユニットエコノミクスを算出できません（expectedAnnualStandbyDays < 252 を指定してください）。",
        };
      }

      const billableEquivHours = H_reg + beta_ot * H_ot;
      const totalHours = H_reg + H_ot;
      if (billableEquivHours <= 0 || totalHours <= 0) {
        return {
          isError: true as const,
          error: "月間労働時間が 0 以下のため算出できません。",
        };
      }

      if (1 - tau <= 0) {
        return {
          isError: true as const,
          error: "targetNetMarginRate は 1.0 未満である必要があります。",
        };
      }

      // 労基法第12条・第26条の平均賃金（所定内ベース: 30.4日割と60%×21日出勤保障の大きい方）
      const avgDailyWage = Math.max((W * H_reg) / 30.4, 0.6 * ((W * H_reg) / 21));
      const kyugyoTeateMonthlyYen =
        (expectedAnnualStandbyDays / 12) * 0.6 * avgDailyWage * (1 + r_si);

      const activeGrossWageMonthlyYen = u * (W * H_reg + W * 1.25 * H_ot);
      const totalMonthlyCostYen =
        activeGrossWageMonthlyYen * (1 + r_si + r_pto) +
        kyugyoTeateMonthlyYen +
        C_housing +
        C_shuttle * u +
        C_support +
        C_init / M;

      const denom = (1 - tau) * u * billableEquivHours;
      if (denom <= 0 || !Number.isFinite(denom)) {
        return {
          isError: true as const,
          error: "目標請求単価 B* の分母が不正です。",
        };
      }

      const recommendedBillingRateYen = Math.ceil(totalMonthlyCostYen / denom);
      if (recommendedBillingRateYen <= 0 || !Number.isFinite(recommendedBillingRateYen)) {
        return {
          isError: true as const,
          error: "算出された推奨請求単価 B* が 0 以下です。",
        };
      }

      const appliedBillingRateYen = billingRateYen ?? recommendedBillingRateYen;
      if (appliedBillingRateYen <= 0) {
        return {
          isError: true as const,
          error: "billingRateYen は正の数である必要があります。",
        };
      }

      const activeRevenueMonthlyYen = u * (appliedBillingRateYen * H_reg + appliedBillingRateYen * beta_ot * H_ot);
      const netContributionMonthlyYen = activeRevenueMonthlyYen - totalMonthlyCostYen;
      const netContributionMarginRate =
        activeRevenueMonthlyYen > 0 ? netContributionMonthlyYen / activeRevenueMonthlyYen : 0;

      // 労働者派遣法第23条第5項マージン率: (B_eff - W_eff) / B_eff
      const bEff =
        (appliedBillingRateYen * H_reg + appliedBillingRateYen * beta_ot * H_ot) / totalHours;
      const wEff = (W * H_reg + W * 1.25 * H_ot) / totalHours;
      const disclosedMarginRate = bEff > 0 ? (bEff - wEff) / bEff : 0;

      const mwFetcher = getMinWageFetcher();
      const mwRow = mwFetcher?.getByPrefecture(prefecture)[0] ?? null;
      const minWage2026Yen = mwRow?.minimumWageYen ?? null;
      const minWageEffectiveFrom = mwRow?.effectiveFrom ?? null;
      const minWageViolation = minWage2026Yen !== null ? W < minWage2026Yen : false;

      const roshiKyoteiNotice = [
        `【労使協定方式・最賃遵守注記】派遣労働者（特定技能）の賃金は、労働者派遣法第30条の4に基づく労使協定方式による同種業務一般賃金水準、および${prefecture}の令和8年度地域別最低賃金（${minWage2026Yen !== null ? `${minWage2026Yen}円/時` : "未取得"}）を双方上回る必要があります。`,
        minWageViolation
          ? `警告: 指定時給 ${W}円 は${prefecture}最低賃金 ${minWage2026Yen}円 を下回っています（最低賃金法違反リスク）。`
          : `時給 ${W}円 は地域別最低賃金要件を満たしています（一般賃金水準表の職種・地域指数も別途確認要）。`,
        `待機期間中は労基法第26条により平均賃金の60%以上（本試算では月額 ${Math.round(kyugyoTeateMonthlyYen).toLocaleString()}円 相当）の休業手当支払義務が発生します。`,
      ].join(" ");

      const effectiveHours = u * totalHours;
      const costPerEffectiveWorkHourYen =
        effectiveHours > 0 ? Math.round(activeRevenueMonthlyYen / effectiveHours) : 0;

      const hasFarmerInput =
        farmerAlternativeCostMonthlyYen !== undefined ||
        expectedAvoidedCropLossYenMonthly !== undefined;
      const farmerBenefitMonthly =
        (farmerAlternativeCostMonthlyYen ?? 0) + (expectedAvoidedCropLossYenMonthly ?? 0);
      const savingsVsAlternativeOrLossYen = hasFarmerInput
        ? Math.round(farmerBenefitMonthly - activeRevenueMonthlyYen)
        : null;

      const paybackAssessment =
        savingsVsAlternativeOrLossYen !== null
          ? savingsVsAlternativeOrLossYen >= 0
            ? `黒字ROI: 派遣費用（月額 ${Math.round(activeRevenueMonthlyYen).toLocaleString()}円）に対し、代替人件費削減・廃棄回避効果により月間 +${savingsVsAlternativeOrLossYen.toLocaleString()}円 の純メリット。`
            : `費用超過: 派遣費用が代替効果・損失回避額を月間 ${Math.abs(savingsVsAlternativeOrLossYen).toLocaleString()}円 上回っています。繁忙期スポット配分またはリレー活用を検討してください。`
          : `農家側の実効時間単価は ${costPerEffectiveWorkHourYen.toLocaleString()}円/h（稼働率 ${(u * 100).toFixed(1)}%）。代替コストまたは作付損失回避額を入力するとROI純額を評価できます。`;

      const degradedReasons: string[] = [];
      if (minWage2026Yen === null) {
        degradedReasons.push(`${prefecture}の令和8年度最低賃金データが見つかりませんでした`);
      }

      return {
        prefecture,
        municipality: municipality ?? null,
        cropTypes,
        utilizationFactor: Number(u.toFixed(4)),
        appliedBillingRateYen: Math.round(appliedBillingRateYen),
        recommendedBillingRateYen,
        activeRevenueMonthlyYen: Math.round(activeRevenueMonthlyYen),
        activeGrossWageMonthlyYen: Math.round(activeGrossWageMonthlyYen),
        kyugyoTeateMonthlyYen: Math.round(kyugyoTeateMonthlyYen),
        totalMonthlyCostYen: Math.round(totalMonthlyCostYen),
        netContributionMonthlyYen: Math.round(netContributionMonthlyYen),
        netContributionMarginRate: Number(netContributionMarginRate.toFixed(4)),
        disclosedMarginRate: Number(disclosedMarginRate.toFixed(4)),
        minWage2026Yen,
        minWageEffectiveFrom,
        minWageViolation,
        roshiKyoteiNotice,
        farmerRoi: {
          netMonthlyCostToClientYen: Math.round(activeRevenueMonthlyYen),
          costPerEffectiveWorkHourYen,
          savingsVsAlternativeOrLossYen,
          paybackAssessment,
        },
        degraded: degradedReasons.length > 0,
        degradedReasons,
        attribution: {
          source: "厚生労働省 令和8年度地域別最低賃金 + 労働基準法(第12条・第26条) + 労働者派遣法(第23条第5項・第30条の4)",
          sourceUrl:
            "https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/koyou_roudou/roudoukijun/minimumichiran/",
          license:
            getServerEdition(server) === "public"
              ? "政府標準利用規約 第2.0版（CC BY 4.0 互換）"
              : "政府標準利用規約 第2.0版（CC BY 4.0 互換）+ Proprietary",
          asOf: new Date().toISOString().slice(0, 10),
          note: "標準年間所定労働日数252日を基準としたユニットエコノミクス試算モデル。",
        },
        confidence: {
          overall: minWage2026Yen !== null ? ("actual" as const) : ("degraded" as const),
          perField: {
            minWage2026Yen: minWage2026Yen !== null ? ("actual" as const) : ("missing" as const),
            recommendedBillingRateYen: "estimated" as const,
            disclosedMarginRate: "actual" as const,
            kyugyoTeateMonthlyYen: "estimated" as const,
          },
          methodology:
            "D_work=252, u=1-standby/252, 労基法平均賃金(max(所定内/30.4, 0.6×所定内/21))による休業手当、派遣法第23条第5項マージン率を厳密計算。",
        },
      };
    },
  });
}
