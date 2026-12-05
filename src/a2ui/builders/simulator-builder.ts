/**
 * Archetype 1: Interactive Pricing & Seasonal Relay Simulators
 * - `intel_simulate_dispatch_unit_economics`
 * - `intel_optimize_dispatch_relay`
 */

import type { McpEdition } from "../../core/index.js";
import { getWorkforceCatalogId, sanitizeValueForEdition } from "../catalog.js";
import type { A2uiComponent } from "../schema.js";
import {
  type ArchetypeBuilder,
  asArray,
  asBoolean,
  asNumber,
  asString,
  bind,
  buildBaseDataModel,
  buildCreateSurfaceMessage,
  buildKpiCardComponents,
  buildSurfaceChrome,
  buildUpdateComponentsMessage,
  buildUpdateDataModelMessage,
  fnCall,
  formatCount,
  formatPercent,
  formatYen,
  templateChildren,
  type WorkforceToolName,
} from "./common.js";

function buildFullEconomicsInputContext(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    prefecture: bind("/inputs/prefecture"),
    municipality: bind("/inputs/municipality"),
    cropTypes: bind("/inputs/cropTypes"),
    hourlyRateYen: bind("/inputs/hourlyRateYen"),
    billingRateYen: bind("/inputs/billingRateYen"),
    targetNetMarginRate: bind("/inputs/targetNetMarginRate"),
    monthlyScheduledHours: bind("/inputs/monthlyScheduledHours"),
    overtimeHoursMonthly: bind("/inputs/overtimeHoursMonthly"),
    overtimeBillMultiplier: bind("/inputs/overtimeBillMultiplier"),
    employerSocialInsuranceRate: bind("/inputs/employerSocialInsuranceRate"),
    paidLeaveReserveRate: bind("/inputs/paidLeaveReserveRate"),
    housingSubsidyNetYen: bind("/inputs/housingSubsidyNetYen"),
    shuttleCostMonthlyYen: bind("/inputs/shuttleCostMonthlyYen"),
    registrationSupportAndCouncilMonthlyYen: bind("/inputs/registrationSupportAndCouncilMonthlyYen"),
    initialRecruitmentAndTravelYen: bind("/inputs/initialRecruitmentAndTravelYen"),
    contractMonths: bind("/inputs/contractMonths"),
    expectedAnnualStandbyDays: bind("/inputs/expectedAnnualStandbyDays"),
    farmerAlternativeCostMonthlyYen: bind("/inputs/farmerAlternativeCostMonthlyYen"),
    expectedAvoidedCropLossYenMonthly: bind("/inputs/expectedAvoidedCropLossYenMonthly"),
    ...overrides,
  };
}

function buildUnitEconomicsComponents(edition: McpEdition): A2uiComponent[] {
  const domainCatalogId = getWorkforceCatalogId(edition);
  const chrome = buildSurfaceChrome({
    toolName: "intel_simulate_dispatch_unit_economics",
    edition,
    bodyIds: [
      "econ-min-wage-alert",
      "econ-controls-card",
      "econ-kpi-row",
      "econ-cost-card",
      "econ-farmer-roi-card",
      "econ-roshi-kyotei-card",
    ],
  });

  return [
    ...chrome,
    // Statutory FY2026 Minimum Wage Violation Guard Banner + 1-click Auto-Fix
    {
      id: "econ-min-wage-alert",
      component: "Card",
      child: "econ-min-wage-alert-col",
      visible: bind("/compliance/minWageViolation"),
      "@catalogId": domainCatalogId,
      "@metadata": {
        domainComponent: "ComplianceGuardBanner",
        variant: "error",
        statutoryBasis: "最低賃金法・令和8年度地域別最低賃金",
      },
    },
    {
      id: "econ-min-wage-alert-col",
      component: "Column",
      children: [
        "econ-min-wage-alert-title",
        "econ-min-wage-alert-detail",
        "econ-auto-fix-min-wage-btn",
      ],
    },
    {
      id: "econ-min-wage-alert-title",
      component: "Text",
      text: "【法定警告】令和8年度（FY2026）地域別最低賃金違反リスク",
      variant: "h4",
    },
    {
      id: "econ-min-wage-alert-detail",
      component: "Text",
      text: bind("/compliance/minWageStatusLabel"),
      variant: "body",
    },
    {
      id: "econ-auto-fix-min-wage-btn",
      component: "Button",
      child: "econ-auto-fix-min-wage-btn-label",
      variant: "primary",
      action: {
        event: {
          name: "auto_fix_min_wage",
          context: (() => {
            const ctx = buildFullEconomicsInputContext({
              minWage2026Yen: bind("/compliance/minWage2026Yen"),
            });
            delete ctx.billingRateYen;
            return ctx;
          })(),
        },
      },
    },
    {
      id: "econ-auto-fix-min-wage-btn-label",
      component: "Text",
      text: "FY2026最低賃金へ自動補正して再計算",
    },
    // Interactive Parameter Controls & Pricing Simulator Card
    {
      id: "econ-controls-card",
      component: "Card",
      child: "econ-controls-col",
      "@catalogId": domainCatalogId,
      "@metadata": {
        domainComponent: "PricingSimulatorCard",
      },
    },
    {
      id: "econ-controls-col",
      component: "Column",
      children: [
        "econ-controls-heading",
        "econ-input-row-1",
        "econ-input-row-2",
        "econ-actions-row",
      ],
    },
    {
      id: "econ-controls-heading",
      component: "Text",
      text: "シミュレーション条件（D_work = 252日基準）",
      variant: "h3",
    },
    {
      id: "econ-input-row-1",
      component: "Row",
      children: ["econ-prefecture-field", "econ-hourly-field", "econ-billing-field"],
    },
    {
      id: "econ-prefecture-field",
      component: "TextField",
      label: "都道府県",
      value: bind("/inputs/prefecture"),
    },
    {
      id: "econ-hourly-field",
      component: "TextField",
      label: "スタッフ時給（円/時）",
      value: bind("/inputs/hourlyRateYen"),
      variant: "number",
    },
    {
      id: "econ-billing-field",
      component: "TextField",
      label: "請求単価（円/時・省略時は推奨B*）",
      value: bind("/inputs/billingRateYen"),
      variant: "number",
    },
    {
      id: "econ-input-row-2",
      component: "Row",
      children: ["econ-margin-slider", "econ-standby-slider"],
    },
    {
      id: "econ-margin-slider",
      component: "Slider",
      label: "目標純利益率 (0〜0.59)",
      value: bind("/inputs/targetNetMarginRate"),
      min: 0,
      max: 0.59,
      step: 0.01,
    },
    {
      id: "econ-standby-slider",
      component: "Slider",
      label: "年間想定待機日数（日）",
      value: bind("/inputs/expectedAnnualStandbyDays"),
      min: 0,
      max: 120,
      step: 1,
    },
    {
      id: "econ-actions-row",
      component: "Row",
      children: ["econ-recalc-btn", "econ-confirm-quote-btn"],
    },
    {
      id: "econ-recalc-btn",
      component: "Button",
      child: "econ-recalc-btn-label",
      variant: "primary",
      action: {
        event: {
          name: "recalculate_economics",
          context: buildFullEconomicsInputContext(),
        },
      },
    },
    {
      id: "econ-recalc-btn-label",
      component: "Text",
      text: "単価・収支を再計算",
    },
    // Quote Action gated by strict @checks when minWageViolation === true
    {
      id: "econ-confirm-quote-btn",
      component: "Button",
      child: "econ-confirm-quote-btn-label",
      variant: "secondary",
      disabled: bind("/compliance/minWageViolation"),
      "@checks": [
        {
          condition: fnCall("not", { value: bind("/compliance/minWageViolation") }),
          message:
            "令和8年度（FY2026）地域別最低賃金未満のため見積確定できません。時給を最低賃金以上に引き上げてください。",
          severity: "error",
        },
      ],
      action: {
        event: {
          name: "recalculate_economics",
          context: buildFullEconomicsInputContext({
            billingRateYen: bind("/result/recommendedBillingRateYen"),
          }),
        },
      },
    },
    {
      id: "econ-confirm-quote-btn-label",
      component: "Text",
      text: "推奨請求単価 B* で見積確定",
    },
    // KPI Row
    {
      id: "econ-kpi-row",
      component: "Row",
      children: [
        "econ-kpi-recommended-rate",
        "econ-kpi-disclosed-margin",
        "econ-kpi-kyugyo-teate",
        "econ-kpi-min-wage",
      ],
    },
    ...buildKpiCardComponents(
      "econ-kpi-recommended-rate",
      "推奨請求単価 B*",
      "/view/recommendedBillingRateLabel",
      "/view/appliedBillingRateLabel",
    ),
    ...buildKpiCardComponents(
      "econ-kpi-disclosed-margin",
      "派遣法第23条第5項マージン率",
      "/view/disclosedMarginRateLabel",
      "/view/netMarginRateLabel",
    ),
    ...buildKpiCardComponents(
      "econ-kpi-kyugyo-teate",
      "月額休業手当引当（労基法第26条）",
      "/view/kyugyoTeateMonthlyLabel",
      "/view/utilizationLabel",
    ),
    ...buildKpiCardComponents(
      "econ-kpi-min-wage",
      "FY2026 地域別最低賃金",
      "/view/minWage2026Label",
      "/compliance/minWageStatusLabel",
    ),
    // Monthly Cost & Margin Breakdown Card
    {
      id: "econ-cost-card",
      component: "Card",
      child: "econ-cost-col",
    },
    {
      id: "econ-cost-col",
      component: "Column",
      children: [
        "econ-cost-heading",
        "econ-revenue-line",
        "econ-cost-line",
        "econ-net-contrib-line",
      ],
    },
    {
      id: "econ-cost-heading",
      component: "Text",
      text: "月次ユニットエコノミクス内訳（1名あたり）",
      variant: "h4",
    },
    {
      id: "econ-revenue-line",
      component: "Text",
      text: bind("/view/revenueLine"),
      variant: "body",
    },
    {
      id: "econ-cost-line",
      component: "Text",
      text: bind("/view/costLine"),
      variant: "body",
    },
    {
      id: "econ-net-contrib-line",
      component: "Text",
      text: bind("/view/netContributionLine"),
      variant: "body",
    },
    // Farmer ROI Card
    {
      id: "econ-farmer-roi-card",
      component: "Card",
      child: "econ-farmer-roi-col",
    },
    {
      id: "econ-farmer-roi-col",
      component: "Column",
      children: [
        "econ-farmer-roi-heading",
        "econ-farmer-roi-metrics",
        "econ-farmer-roi-assessment",
      ],
    },
    {
      id: "econ-farmer-roi-heading",
      component: "Text",
      text: "受入先（農家・法人）ROI 評価",
      variant: "h4",
    },
    {
      id: "econ-farmer-roi-metrics",
      component: "Text",
      text: bind("/view/farmerRoiMetricsLine"),
      variant: "body",
    },
    {
      id: "econ-farmer-roi-assessment",
      component: "Text",
      text: bind("/result/farmerRoi/paybackAssessment"),
      variant: "body",
    },
    // Mandatory Roshi-Kyotei Statutory Notice
    {
      id: "econ-roshi-kyotei-card",
      component: "Card",
      child: "econ-roshi-kyotei-col",
      "@catalogId": domainCatalogId,
      "@metadata": {
        domainComponent: "ComplianceGuardBanner",
        variant: "statutory",
        nonRemovable: true,
        statutoryBasis: "労働者派遣法第30条の4・第23条第5項・労働基準法第12条/第26条",
      },
    },
    {
      id: "econ-roshi-kyotei-col",
      component: "Column",
      children: ["econ-roshi-kyotei-heading", "econ-roshi-kyotei-body"],
    },
    {
      id: "econ-roshi-kyotei-heading",
      component: "Text",
      text: "労使協定方式・最低賃金・休業手当 法令遵守注記",
      variant: "h4",
    },
    {
      id: "econ-roshi-kyotei-body",
      component: "Text",
      text: bind("/result/roshiKyoteiNotice"),
      variant: "body",
    },
  ];
}

function buildRelayOptimizerComponents(edition: McpEdition): A2uiComponent[] {
  const domainCatalogId = getWorkforceCatalogId(edition);
  const chrome = buildSurfaceChrome({
    toolName: "intel_optimize_dispatch_relay",
    edition,
    bodyIds: [
      "relay-kpi-row",
      "relay-portfolio-card",
      "relay-pairs-card",
      "relay-matrix-card",
      "relay-compliance-card",
      "relay-reoptimize-btn",
    ],
  });

  return [
    ...chrome,
    {
      id: "relay-kpi-row",
      component: "Row",
      children: ["relay-kpi-saved-yen", "relay-kpi-saved-days", "relay-kpi-pair-count"],
    },
    ...buildKpiCardComponents(
      "relay-kpi-saved-yen",
      "削減可能な休業手当（労基法第26条）",
      "/view/totalSavedKyugyoTeateLabel",
    ),
    ...buildKpiCardComponents(
      "relay-kpi-saved-days",
      "削減見込 待機日数合計",
      "/view/totalSavedDaysLabel",
    ),
    ...buildKpiCardComponents(
      "relay-kpi-pair-count",
      "提案リレー接続ペア数",
      "/view/relayPairCountLabel",
    ),
    // Portfolio Balance (65-70% base / 30-35% seasonal relay)
    {
      id: "relay-portfolio-card",
      component: "Card",
      child: "relay-portfolio-col",
    },
    {
      id: "relay-portfolio-col",
      component: "Column",
      children: ["relay-portfolio-heading", "relay-portfolio-text"],
    },
    {
      id: "relay-portfolio-heading",
      component: "Text",
      text: "通年ベース(65–70%) × 季節リレー(30–35%) ポートフォリオ診断",
      variant: "h4",
    },
    {
      id: "relay-portfolio-text",
      component: "Text",
      text: bind("/result/portfolioMixRecommendation"),
      variant: "body",
    },
    // Relay Pairs List (unprefixed `path` in ChildList template!)
    {
      id: "relay-pairs-card",
      component: "Card",
      child: "relay-pairs-col",
    },
    {
      id: "relay-pairs-col",
      component: "Column",
      children: ["relay-pairs-heading", "relay-pairs-list"],
    },
    {
      id: "relay-pairs-heading",
      component: "Text",
      text: "最適リレー接続ペア一覧",
      variant: "h4",
    },
    {
      id: "relay-pairs-list",
      component: "List",
      children: templateChildren("/view/relayPairRows", "relay-pair-item"),
    },
    {
      id: "relay-pair-item",
      component: "Card",
      child: "relay-pair-item-col",
    },
    {
      id: "relay-pair-item-col",
      component: "Column",
      children: ["relay-pair-item-title", "relay-pair-item-detail", "relay-pair-item-rationale"],
    },
    {
      id: "relay-pair-item-title",
      component: "Text",
      text: bind("routeLabel"),
      variant: "h4",
    },
    {
      id: "relay-pair-item-detail",
      component: "Text",
      text: bind("savingsLabel"),
      variant: "body",
    },
    {
      id: "relay-pair-item-rationale",
      component: "Text",
      text: bind("rationale"),
      variant: "caption",
    },
    // 12-Month Utilization Matrix (RelayMatrix12M)
    {
      id: "relay-matrix-card",
      component: "Card",
      child: "relay-matrix-col",
      "@catalogId": domainCatalogId,
      "@metadata": {
        domainComponent: "RelayMatrix12M",
      },
    },
    {
      id: "relay-matrix-col",
      component: "Column",
      children: ["relay-matrix-heading", "relay-matrix-list"],
    },
    {
      id: "relay-matrix-heading",
      component: "Text",
      text: "12か月稼働率推移（リレー導入前 vs 導入後）",
      variant: "h4",
    },
    {
      id: "relay-matrix-list",
      component: "List",
      children: templateChildren("/view/monthlyRows", "relay-month-item"),
    },
    {
      id: "relay-month-item",
      component: "Text",
      text: bind("summaryLine"),
      variant: "body",
    },
    // Mandatory dispatch_change +14d Compliance Banner & List
    {
      id: "relay-compliance-card",
      component: "Card",
      child: "relay-compliance-col",
      "@catalogId": domainCatalogId,
      "@metadata": {
        domainComponent: "ComplianceGuardBanner",
        variant: "statutory",
        nonRemovable: true,
        statutoryBasis: "入管法第19条の18 派遣先変更(dispatch_change) 随時届出（異動日から14日以内）",
      },
    },
    {
      id: "relay-compliance-col",
      component: "Column",
      children: [
        "relay-compliance-heading",
        "relay-compliance-notice",
        "relay-compliance-actions-list",
      ],
    },
    {
      id: "relay-compliance-heading",
      component: "Text",
      text: "法定コンプライアンス：dispatch_change 随時届出（変更日から14日以内）",
      variant: "h4",
    },
    {
      id: "relay-compliance-notice",
      component: "Text",
      text: bind("/compliance/dispatchChangeNotice"),
      variant: "body",
    },
    {
      id: "relay-compliance-actions-list",
      component: "List",
      children: templateChildren("/result/complianceActions", "relay-compliance-item"),
    },
    {
      id: "relay-compliance-item",
      component: "Text",
      text: bind("filingRule"),
      variant: "caption",
    },
    {
      id: "relay-reoptimize-btn",
      component: "Button",
      child: "relay-reoptimize-btn-label",
      variant: "primary",
      action: {
        event: {
          name: "optimize_relay",
          context: {
            standbyHeadcount: bind("/inputs/standbyHeadcount"),
            activeSiteCohorts: bind("/inputs/activeSiteCohorts"),
            openDealDemands: bind("/inputs/openDealDemands"),
            avgHourlyRateYen: bind("/inputs/avgHourlyRateYen"),
            dailyHousingSupportFixedYen: bind("/inputs/dailyHousingSupportFixedYen"),
          },
        },
      },
    },
    {
      id: "relay-reoptimize-btn-label",
      component: "Text",
      text: "リレー計画を再最適化",
    },
  ];
}

export const simulatorBuilder: ArchetypeBuilder = {
  tools: ["intel_simulate_dispatch_unit_economics", "intel_optimize_dispatch_relay"],

  buildTemplate(toolName: WorkforceToolName, edition: McpEdition, surfaceId: string) {
    const components =
      toolName === "intel_optimize_dispatch_relay"
        ? buildRelayOptimizerComponents(edition)
        : buildUnitEconomicsComponents(edition);

    return [
      buildCreateSurfaceMessage(surfaceId, edition),
      buildUpdateComponentsMessage(surfaceId, sanitizeValueForEdition(components, edition)),
    ];
  },

  buildDataPatch(
    toolName: WorkforceToolName,
    args: Record<string, unknown>,
    structuredContent: Record<string, unknown>,
    edition: McpEdition,
    surfaceId: string,
  ) {
    if (toolName === "intel_optimize_dispatch_relay") {
      const relayPairs = asArray<Record<string, unknown>>(structuredContent.relayPairs);
      const monthly = asArray<Record<string, unknown>>(
        structuredContent.monthlyUtilizationForecast,
      );
      const complianceActions = asArray<Record<string, unknown>>(
        structuredContent.complianceActions,
      );
      const totalSavedYen = asNumber(structuredContent.totalSavedKyugyoTeateYen, 0);
      const totalSavedDays = asNumber(structuredContent.totalEstimatedStandbyDaysSaved, 0);

      const dataModel = buildBaseDataModel({
        toolName,
        edition,
        title:
          edition === "public"
            ? "季節派遣の配置案と待機費用の試算"
            : "待機ゼロ化・季節リレー派遣最適化",
        subtitle: "通年型ベース(65–70%) × 季節リレー(30–35%) 12か月稼働率＆休業手当削減シミュレーション",
        args,
        structuredContent,
        view: {
          totalSavedKyugyoTeateLabel: formatYen(totalSavedYen),
          totalSavedDaysLabel: `${totalSavedDays.toLocaleString("ja-JP")}人日`,
          relayPairCountLabel: `${relayPairs.length}件`,
          relayPairRows: relayPairs.map((pair) => ({
            ...pair,
            routeLabel: `${asString(pair.fromPrefecture)}（${asString(pair.fromSiteKey)}）→ ${asString(pair.toPrefecture)}（${asString(pair.toDealKey)}） / ${asNumber(pair.headcount)}名 [${asString(pair.transferMonth)}]`,
            savingsLabel: `削減待機 ${asNumber(pair.estimatedStandbyDaysSaved)}人日 / 休業手当削減 ${formatYen(asNumber(pair.savedKyugyoTeateYen))}`,
          })),
          monthlyRows: monthly.map((pt) => ({
            ...pt,
            summaryLine: `${asNumber(pt.month)}月: 導入前 ${formatPercent(asNumber(pt.utilizationBefore))} (待機${asNumber(pt.standbyBefore)}名) → 導入後 ${formatPercent(asNumber(pt.utilizationAfter))} (待機${asNumber(pt.standbyAfter)}名)`,
          })),
        },
        compliance: {
          dispatchChangeCount: complianceActions.length,
          dispatchChangeDeadlineDays: 14,
          dispatchChangeNotice:
            "異動開始日（transferDate）から14日以内に管轄出入国在留管理局へ「派遣先の変更（dispatch_change）」随時届出の提出が必須です（事前許可不要・遅延は法令違反）。",
        },
      });

      return [buildUpdateDataModelMessage(surfaceId, dataModel, edition)];
    }

    // intel_simulate_dispatch_unit_economics
    const minWageViolation = asBoolean(structuredContent.minWageViolation, false);
    const minWage2026Yen =
      typeof structuredContent.minWage2026Yen === "number"
        ? structuredContent.minWage2026Yen
        : null;
    const roshiKyoteiNotice = asString(
      structuredContent.roshiKyoteiNotice,
      "労働者派遣法第30条の4（労使協定方式）および令和8年度地域別最低賃金要件の確認が必要です。",
    );
    const recommendedBillingRateYen = asNumber(structuredContent.recommendedBillingRateYen, 0);
    const appliedBillingRateYen = asNumber(
      structuredContent.appliedBillingRateYen,
      recommendedBillingRateYen,
    );
    const disclosedMarginRate = asNumber(structuredContent.disclosedMarginRate, 0);
    const netContributionMarginRate = asNumber(structuredContent.netContributionMarginRate, 0);
    const kyugyoTeateMonthlyYen = asNumber(structuredContent.kyugyoTeateMonthlyYen, 0);
    const utilizationFactor = asNumber(structuredContent.utilizationFactor, 1);
    const activeRevenueMonthlyYen = asNumber(structuredContent.activeRevenueMonthlyYen, 0);
    const totalMonthlyCostYen = asNumber(structuredContent.totalMonthlyCostYen, 0);
    const netContributionMonthlyYen = asNumber(structuredContent.netContributionMonthlyYen, 0);
    const farmerRoi =
      structuredContent.farmerRoi && typeof structuredContent.farmerRoi === "object"
        ? (structuredContent.farmerRoi as Record<string, unknown>)
        : {};

    const minWageStatusLabel = minWageViolation
      ? `最賃違反警告: 最低賃金 ${minWage2026Yen !== null ? `${minWage2026Yen}円/時` : "未取得"} を下回っています（見積確定不可）`
      : minWage2026Yen !== null
        ? `最賃適合: 令和8年度地域別最低賃金 ${minWage2026Yen}円/時 以上`
        : "最低賃金データ未取得";

    const dataModel = buildBaseDataModel({
      toolName,
      edition,
      title: "派遣・サービス単価・ユニットエコノミクス シミュレーター",
      subtitle: `${asString(structuredContent.prefecture, asString(args.prefecture, "全国"))} | D_work=252日・派遣法第23条第5項マージン率・労基法第26条休業手当・FY2026最賃チェック`,
      args,
      structuredContent,
      view: {
        recommendedBillingRateLabel: `${formatYen(recommendedBillingRateYen)}/時`,
        appliedBillingRateLabel: `適用請求単価: ${formatYen(appliedBillingRateYen)}/時`,
        disclosedMarginRateLabel: formatPercent(disclosedMarginRate),
        netMarginRateLabel: `純限界利益率: ${formatPercent(netContributionMarginRate)}`,
        kyugyoTeateMonthlyLabel: `${formatYen(kyugyoTeateMonthlyYen)}/月`,
        utilizationLabel: `稼働率 u = ${formatPercent(utilizationFactor)}`,
        minWage2026Label: minWage2026Yen !== null ? `${minWage2026Yen.toLocaleString("ja-JP")}円/時` : "未取得",
        revenueLine: `月次売上（稼働ベース）: ${formatYen(activeRevenueMonthlyYen)}`,
        costLine: `月次総コスト（賃金・社保・有給・休業手当・固定費償却）: ${formatYen(totalMonthlyCostYen)}`,
        netContributionLine: `月次純限界利益: ${formatYen(netContributionMonthlyYen)}（${formatPercent(netContributionMarginRate)}）`,
        farmerRoiMetricsLine: `クライアント月額負担: ${formatYen(asNumber(farmerRoi.netMonthlyCostToClientYen))} / 実効時間単価: ${formatYen(asNumber(farmerRoi.costPerEffectiveWorkHourYen))}/h / 代替費比較純メリット: ${typeof farmerRoi.savingsVsAlternativeOrLossYen === "number" ? formatYen(farmerRoi.savingsVsAlternativeOrLossYen) : "未入力"}`,
        headcountSummary: formatCount(1),
      },
      compliance: {
        minWageViolation,
        minWage2026Yen,
        minWageEffectiveFrom: structuredContent.minWageEffectiveFrom ?? null,
        minWageStatusLabel,
        roshiKyoteiNotice,
        disclosedMarginRate,
        kyugyoTeateMonthlyYen,
        quoteActionDisabled: minWageViolation,
      },
    });

    return [buildUpdateDataModelMessage(surfaceId, dataModel, edition)];
  },
};
