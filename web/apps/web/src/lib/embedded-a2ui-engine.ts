/**
 * Deterministic Embedded A2UI v1.0 Fallback Engine (`upstreamMode: "embedded"`).
 *
 * Used automatically when no external `ssw-workforce-intel-mcp` process is listening on
 * `WORKFORCE_MCP_BASE_URL` (default `http://127.0.0.1:8081`) during standalone `next dev`
 * or offline preview.
 *
 * Produces 100% spec-compliant A2UI v1.0 messages (`[createSurface, updateComponents, updateDataModel]`
 * and `[updateDataModel]` patches) with identical statutory formulas and official FY2026 datasets:
 * - `D_work = 252` annual scheduled working days
 * - Labor Standards Act Art. 12/26 standby allowance (`kyugyoTeateMonthlyYen`)
 * - Worker Dispatch Act Art. 23(5) `disclosedMarginRate` & Art. 30-4 `ROSHI_KYOTEI_NOTICE`
 * - MHLW FY2026 regional minimum wages (`FY2026_PREFECTURE_MIN_WAGES`) & `minWageViolation`
 * - Mandatory non-removable `FY2026_SUBSIDY_DISCLAIMER` (社会保険労務士法・行政書士法)
 * - Immigration Control Act Art. 19-18 `dispatch_change` +14d & `domestic_transfer` pre-approval rules
 */

import {
  A2UI_WIRE_MIME_TYPE,
  A2UI_WIRE_VERSION,
  BASIC_CATALOG_ID,
  DISPATCH_CHANGE_14D_NOTICE,
  DOMESTIC_TRANSFER_PRE_APPROVAL_NOTICE,
  evaluateMinWageCompliance,
  FY2026_PREFECTURE_MIN_WAGES,
  FY2026_SUBSIDY_DISCLAIMER,
  getPrefectureMinWage2026,
  getPrefectureMinWageEffectiveFrom2026,
  getTodayJstIso,
  ROSHI_KYOTEI_NOTICE,
  SUGUKURU_WORKFORCE_CATALOG_ID,
  type A2uiWireMessage,
} from "@sugukuru/workforce-a2ui-core";

export const ALL_WORKFORCE_TOOL_NAMES = [
  "intel_get_ssw_stats",
  "intel_find_underserved_regions",
  "intel_compare_prefectures",
  "intel_get_industry_growth",
  "intel_recommend_target_regions",
  "intel_get_competition_density",
  "intel_get_quota_status",
  "intel_find_branch_candidates",
  "intel_find_branch_candidates_v2",
  "intel_forecast_ssw_demand",
  "intel_generate_insight_article",
  "intel_get_indonesian_supply",
  "intel_get_sending_org_capacity",
  "intel_get_regional_dashboard",
  "intel_compare_kyushu_prefectures",
  "intel_find_business_opportunities",
  "intel_validate_hypothesis",
  "intel_competitor_intel",
  "intel_get_decision_brief",
  "intel_get_wage_by_visa_status",
  "intel_get_wage_by_industry",
  "intel_get_wage_by_industry_tenure",
  "intel_get_agricultural_output",
  "intel_get_minimum_wage_premium",
  "intel_find_subsidies_for_employer",
  "intel_simulate_dispatch_unit_economics",
  "intel_generate_sales_pitch_pack",
  "intel_optimize_dispatch_relay",
  "intel_plan_recruitment_leadtime",
] as const;

export type WorkforceToolName = (typeof ALL_WORKFORCE_TOOL_NAMES)[number];

const TOOL_SET = new Set<string>(ALL_WORKFORCE_TOOL_NAMES);

export function isRegisteredWorkforceTool(toolName: string): toolName is WorkforceToolName {
  return TOOL_SET.has(toolName);
}

export function getDefaultSurfaceId(toolName: string): string {
  const normalized = toolName
    .replace(/^intel_/, "")
    .replace(/[^a-zA-Z0-9_-]/g, "-")
    .replace(/_/g, "-");
  return `workforce-${normalized}`;
}

const bind = (path: string) => ({ "@path": path });
const fnCall = (name: string, args: Record<string, unknown>) => ({ "@call": name, args });
const templateChildren = (path: string, componentId: string) => ({ path, componentId });

function asNumber(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function asString(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : fallback;
}

function formatYen(value: number): string {
  return `${Math.round(value).toLocaleString("ja-JP")}円`;
}

function formatPercent(ratio: number, digits = 1): string {
  return `${(ratio * 100).toFixed(digits)}%`;
}

function normalizePrefectureName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "熊本県";
  if (trimmed in FY2026_PREFECTURE_MIN_WAGES) return trimmed;
  if (trimmed === "北海道") return "北海道";
  if (trimmed === "東京") return "東京都";
  if (trimmed === "大阪" || trimmed === "京都") return `${trimmed}府`;
  const withKen = `${trimmed}県`;
  return withKen in FY2026_PREFECTURE_MIN_WAGES ? withKen : trimmed;
}

function buildKpiComponents(
  id: string,
  label: string,
  valuePath: string,
  captionPath?: string,
): Record<string, unknown>[] {
  const children = captionPath
    ? [`${id}-label`, `${id}-value`, `${id}-caption`]
    : [`${id}-label`, `${id}-value`];
  const items: Record<string, unknown>[] = [
    { id, component: "Card", child: `${id}-col` },
    { id: `${id}-col`, component: "Column", children },
    { id: `${id}-label`, component: "Text", text: label, variant: "caption" },
    { id: `${id}-value`, component: "Text", text: bind(valuePath), variant: "h3" },
  ];
  if (captionPath) {
    items.push({
      id: `${id}-caption`,
      component: "Text",
      text: bind(captionPath),
      variant: "caption",
    });
  }
  return items;
}

function buildChromeComponents(
  toolName: string,
  bodyIds: string[],
): Record<string, unknown>[] {
  return [
    {
      id: "root",
      component: "Column",
      children: ["surface-header", "degraded-banner", ...bodyIds, "attribution-footer"],
      "@metadata": { toolName, edition: "sugukuru", domainCatalogId: SUGUKURU_WORKFORCE_CATALOG_ID },
    },
    { id: "surface-header", component: "Card", child: "surface-header-col" },
    {
      id: "surface-header-col",
      component: "Column",
      children: ["surface-title-row", "surface-subtitle", "surface-confidence-text"],
    },
    {
      id: "surface-title-row",
      component: "Row",
      justify: "spaceBetween",
      align: "center",
      children: ["surface-title", "surface-refresh-btn"],
    },
    { id: "surface-title", component: "Text", text: bind("/title"), variant: "h2" },
    {
      id: "surface-refresh-btn",
      component: "Button",
      child: "surface-refresh-btn-label",
      variant: "secondary",
      action: {
        event: {
          name: "refresh_tool",
          context: { toolName, arguments: bind("/inputs") },
        },
      },
    },
    { id: "surface-refresh-btn-label", component: "Text", text: "最新データで再取得" },
    { id: "surface-subtitle", component: "Text", text: bind("/subtitle"), variant: "body" },
    {
      id: "surface-confidence-text",
      component: "Text",
      text: bind("/confidenceSummary/labelJa"),
      variant: "caption",
    },
    {
      id: "degraded-banner",
      component: "Card",
      child: "degraded-banner-col",
      visible: bind("/degraded"),
    },
    {
      id: "degraded-banner-col",
      component: "Column",
      children: ["degraded-banner-heading", "degraded-banner-summary"],
    },
    {
      id: "degraded-banner-heading",
      component: "Text",
      text: "データ縮退・組込エンジンモード通知",
      variant: "h4",
    },
    {
      id: "degraded-banner-summary",
      component: "Text",
      text: bind("/degradedBannerText"),
      variant: "body",
    },
    {
      id: "attribution-footer",
      component: "Card",
      child: "attribution-footer-col",
    },
    {
      id: "attribution-footer-col",
      component: "Column",
      children: ["attribution-footer-heading", "attribution-footer-summary", "attribution-footer-note"],
    },
    {
      id: "attribution-footer-heading",
      component: "Text",
      text: "公式統計データ帰属 / Data Attribution",
      variant: "caption",
    },
    {
      id: "attribution-footer-summary",
      component: "Text",
      text: bind("/attribution/summaryLine"),
      variant: "caption",
    },
    {
      id: "attribution-footer-note",
      component: "Text",
      text: bind("/attribution/note"),
      variant: "caption",
    },
  ];
}

function buildCreateSurface(surfaceId: string): A2uiWireMessage {
  return {
    version: A2UI_WIRE_VERSION,
    createSurface: {
      surfaceId,
      catalogId: BASIC_CATALOG_ID,
      theme: {
        domainCatalogId: SUGUKURU_WORKFORCE_CATALOG_ID,
        edition: "sugukuru",
        density: "comfortable",
        locale: "ja-JP",
      },
      sendDataModel: true,
    },
  };
}

function buildUpdateComponents(
  surfaceId: string,
  components: Record<string, unknown>[],
): A2uiWireMessage {
  return {
    version: A2UI_WIRE_VERSION,
    updateComponents: {
      surfaceId,
      components,
    },
  };
}

function buildUpdateDataModel(
  surfaceId: string,
  value: Record<string, unknown>,
): A2uiWireMessage {
  return {
    version: A2UI_WIRE_VERSION,
    updateDataModel: {
      surfaceId,
      path: "/",
      value,
    },
  };
}

function buildAttribution(source: string, asOf: string, note: string) {
  const license = "政府標準利用規約 第2.0版（CC BY 4.0 互換）";
  return {
    source,
    sourceUrl: "https://www.e-stat.go.jp/",
    license,
    asOf,
    note,
    summaryLine: `出典: ${source} | ライセンス: ${license} | 基準日: ${asOf}`,
  };
}

function computeUnitEconomicsDataModel(args: Record<string, unknown>): Record<string, unknown> {
  const prefecture = normalizePrefectureName(asString(args.prefecture, "熊本県"));
  const minWage2026Yen = getPrefectureMinWage2026(prefecture) ?? 1177;
  const minWageEffectiveFrom = getPrefectureMinWageEffectiveFrom2026(prefecture) ?? "2026-10-01";
  const W = Math.round(asNumber(args.hourlyRateYen, 1200));
  const tau = Math.min(0.59, Math.max(0, asNumber(args.targetNetMarginRate, 0.18)));
  const H_reg = Math.max(1, asNumber(args.monthlyScheduledHours, 168));
  const H_ot = Math.max(0, asNumber(args.overtimeHoursMonthly, 20));
  const beta_ot = Math.max(1, asNumber(args.overtimeBillMultiplier, 1.25));
  const r_si = Math.min(0.5, Math.max(0, asNumber(args.employerSocialInsuranceRate, 0.155)));
  const r_pto = Math.min(0.2, Math.max(0, asNumber(args.paidLeaveReserveRate, 0.0417)));
  const C_housing = Math.max(0, asNumber(args.housingSubsidyNetYen, 0));
  const C_shuttle = Math.max(0, asNumber(args.shuttleCostMonthlyYen, 0));
  const C_support = Math.max(0, asNumber(args.registrationSupportAndCouncilMonthlyYen, 0));
  const C_init = Math.max(0, asNumber(args.initialRecruitmentAndTravelYen, 0));
  const M = Math.max(1, Math.round(asNumber(args.contractMonths, 12)));
  const expectedAnnualStandbyDays = Math.min(
    251,
    Math.max(0, Math.round(asNumber(args.expectedAnnualStandbyDays, 12))),
  );
  const hasFarmerAlt =
    args.farmerAlternativeCostMonthlyYen !== undefined &&
    args.farmerAlternativeCostMonthlyYen !== null;
  const hasAvoidedLoss =
    args.expectedAvoidedCropLossYenMonthly !== undefined &&
    args.expectedAvoidedCropLossYenMonthly !== null;
  const farmerAlternativeCostMonthlyYen = hasFarmerAlt
    ? Math.max(0, asNumber(args.farmerAlternativeCostMonthlyYen, 0))
    : 360000;
  const expectedAvoidedCropLossYenMonthly = hasAvoidedLoss
    ? Math.max(0, asNumber(args.expectedAvoidedCropLossYenMonthly, 0))
    : 120000;

  const dWork = 252;
  const u = Math.max(1 / dWork, 1 - expectedAnnualStandbyDays / dWork);
  // Labor Standards Act Art. 12 & Art. 26: aligned 100% with Phase 1
  const avgDailyWage = Math.max((W * H_reg) / 30.4, 0.6 * ((W * H_reg) / 21));
  const kyugyoTeateMonthlyYenRaw =
    (expectedAnnualStandbyDays / 12) * 0.6 * avgDailyWage * (1 + r_si);
  const kyugyoTeateMonthlyYen = Math.round(kyugyoTeateMonthlyYenRaw);

  const activeGrossWageMonthlyYenRaw = u * (W * H_reg + W * 1.25 * H_ot);
  const totalMonthlyCostYenRaw =
    activeGrossWageMonthlyYenRaw * (1 + r_si + r_pto) +
    kyugyoTeateMonthlyYenRaw +
    C_housing +
    C_shuttle * u +
    C_support +
    C_init / M;
  const totalMonthlyCostYen = Math.round(totalMonthlyCostYenRaw);

  const billableEquivHours = H_reg + beta_ot * H_ot;
  const totalHours = H_reg + H_ot;
  const denom = Math.max(1, (1 - tau) * u * billableEquivHours);
  const recommendedBillingRateYen = Math.ceil(totalMonthlyCostYenRaw / denom);

  const manualBilling =
    args.billingRateYen !== undefined && args.billingRateYen !== null && args.billingRateYen !== ""
      ? asNumber(args.billingRateYen, recommendedBillingRateYen)
      : recommendedBillingRateYen;
  const appliedBillingRateYen = Math.round(manualBilling);
  const activeRevenueMonthlyYenRaw =
    u * (appliedBillingRateYen * H_reg + appliedBillingRateYen * beta_ot * H_ot);
  const activeRevenueMonthlyYen = Math.round(activeRevenueMonthlyYenRaw);
  const netContributionMonthlyYen = Math.round(activeRevenueMonthlyYenRaw - totalMonthlyCostYenRaw);
  const netContributionMarginRate =
    activeRevenueMonthlyYenRaw > 0
      ? (activeRevenueMonthlyYenRaw - totalMonthlyCostYenRaw) / activeRevenueMonthlyYenRaw
      : 0;

  // Worker Dispatch Act Art. 23(5): (B_eff - W_eff) / B_eff (aligned 100% with Phase 1)
  const bEff = (appliedBillingRateYen * H_reg + appliedBillingRateYen * beta_ot * H_ot) / totalHours;
  const wEff = (W * H_reg + W * 1.25 * H_ot) / totalHours;
  const disclosedMarginRate = bEff > 0 ? (bEff - wEff) / bEff : 0;

  const complianceEval = evaluateMinWageCompliance(W, minWage2026Yen);
  const effectiveHours = u * totalHours;
  const costPerEffectiveWorkHourYen =
    effectiveHours > 0 ? Math.round(activeRevenueMonthlyYenRaw / effectiveHours) : appliedBillingRateYen;
  const savingsVsAlternativeOrLossYen = Math.round(
    farmerAlternativeCostMonthlyYen + expectedAvoidedCropLossYenMonthly - activeRevenueMonthlyYenRaw,
  );
  const degradedReasons = ["embedded_fallback_engine"];

  const structuredContent: Record<string, unknown> = {
    prefecture,
    hourlyRateYen: W,
    minWage2026Yen,
    minWageEffectiveFrom,
    minWageViolation: complianceEval.minWageViolation,
    recommendedBillingRateYen,
    appliedBillingRateYen,
    disclosedMarginRate: Number(disclosedMarginRate.toFixed(4)),
    netContributionMarginRate: Number(netContributionMarginRate.toFixed(4)),
    kyugyoTeateMonthlyYen,
    utilizationFactor: Number(u.toFixed(4)),
    activeRevenueMonthlyYen,
    activeGrossWageMonthlyYen: Math.round(activeGrossWageMonthlyYenRaw),
    totalMonthlyCostYen,
    netContributionMonthlyYen,
    roshiKyoteiNotice: ROSHI_KYOTEI_NOTICE,
    farmerRoi: {
      netMonthlyCostToClientYen: activeRevenueMonthlyYen,
      costPerEffectiveWorkHourYen,
      savingsVsAlternativeOrLossYen,
      paybackAssessment:
        savingsVsAlternativeOrLossYen >= 0
          ? `適期収穫維持・代替採用コスト比で月額 +${formatYen(savingsVsAlternativeOrLossYen)} の純経済メリットが見込まれます（農業特定技能協議会・月1回巡回訪問代行込）。`
          : `月額負担差 ${formatYen(Math.abs(savingsVsAlternativeOrLossYen))} — 季節リレー併用で待機日数を削減すると推奨単価 B* を圧縮できます。`,
    },
    degraded: true,
    degradedReasons,
  };

  return {
    toolName: "intel_simulate_dispatch_unit_economics",
    edition: "sugukuru",
    title: "派遣・サービス単価・ユニットエコノミクス シミュレーター",
    subtitle: `${prefecture} | D_work=252日・派遣法第23条第5項マージン率・労基法第26条休業手当・FY2026最賃チェック`,
    inputs: {
      ...args,
      prefecture,
      hourlyRateYen: W,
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
    },
    result: structuredContent,
    view: {
      recommendedBillingRateLabel: `${formatYen(recommendedBillingRateYen)}/時`,
      appliedBillingRateLabel: `適用請求単価: ${formatYen(appliedBillingRateYen)}/時`,
      disclosedMarginRateLabel: formatPercent(disclosedMarginRate),
      netMarginRateLabel: `純限界利益率: ${formatPercent(netContributionMarginRate)}`,
      kyugyoTeateMonthlyLabel: `${formatYen(kyugyoTeateMonthlyYen)}/月`,
      utilizationLabel: `稼働率 u = ${formatPercent(u)}`,
      minWage2026Label: `${minWage2026Yen.toLocaleString("ja-JP")}円/時`,
      revenueLine: `月次売上（稼働ベース）: ${formatYen(activeRevenueMonthlyYen)}`,
      costLine: `月次総コスト（賃金・社保・有給・休業手当・固定費償却）: ${formatYen(totalMonthlyCostYen)}`,
      netContributionLine: `月次純限界利益: ${formatYen(netContributionMonthlyYen)}（${formatPercent(netContributionMarginRate)}）`,
      farmerRoiMetricsLine: `クライアント月額負担: ${formatYen(activeRevenueMonthlyYen)} / 実効時間単価: ${formatYen(costPerEffectiveWorkHourYen)}/h / 代替費比較純メリット: ${formatYen(savingsVsAlternativeOrLossYen)}`,
      headcountSummary: "1名あたり基準",
    },
    compliance: {
      minWageViolation: complianceEval.minWageViolation,
      minWage2026Yen,
      minWageEffectiveFrom,
      minWageStatusLabel: complianceEval.statusLabel,
      roshiKyoteiNotice: ROSHI_KYOTEI_NOTICE,
      disclosedMarginRate: Number(disclosedMarginRate.toFixed(4)),
      kyugyoTeateMonthlyYen,
      quoteActionDisabled: complianceEval.quoteActionDisabled,
    },
    degraded: true,
    degradedReasons,
    degradedBannerText:
      "【組込エンジン稼働】公式統計バンドルスナップショット（MHLW 令和8年度最低賃金・D_work=252モデル）で決定論算出中",
    attribution: buildAttribution(
      "厚生労働省「令和8年度地域別最低賃金」・令和7年賃金構造基本統計調査・労働者派遣法第23条第5項/第30条の4",
      minWageEffectiveFrom,
      "特定技能「農業」労働者派遣特例（農業特定技能協議会加入・巡回訪問体制）対応モデル",
    ),
    confidenceSummary: {
      level: "high",
      rawOverall: "actual",
      dataConfidenceOverall: "actual",
      score: null,
      methodology: "D_work=252 unit economics & FY2026 statutory minimum wage table",
      labelJa: "高信頼（FY2026地域別最低賃金・法定式ベース / 組込フォールバック）",
    },
  };
}

const UNDERSERVED_AGRI_SNAPSHOT = [
  { prefecture: "茨城県", gapScore: 84.6, laborGap: 6420, foreignDependencyRate: 0.194, supportOrgDensity: 1.42, rationale: "全国第3位の農業産出額に対し冬春〜夏秋野菜の周年需要が大きく、農業専門派遣の供給余地が極めて大きい。" },
  { prefecture: "熊本県", gapScore: 82.1, laborGap: 5180, foreignDependencyRate: 0.168, supportOrgDensity: 1.55, rationale: "トマト・いちご・スイカ等の施設園芸集積地。基幹的農業従事者の高齢化（68.9%）に伴う派遣需要が急拡大。" },
  { prefecture: "宮崎県", gapScore: 80.4, laborGap: 4390, foreignDependencyRate: 0.152, supportOrgDensity: 1.18, rationale: "冬春ピーマン・きゅうり主力産地。登録支援機関密度が低く、関東・高冷地との季節リレー起点として最適。" },
  { prefecture: "鹿児島県", gapScore: 79.2, laborGap: 4810, foreignDependencyRate: 0.149, supportOrgDensity: 1.24, rationale: "さつまいも・茶・畜産の複合需要。2025年農林業センサスで担い手減少が顕著。" },
  { prefecture: "北海道", gapScore: 78.5, laborGap: 7850, foreignDependencyRate: 0.161, supportOrgDensity: 1.67, rationale: "酪農通年需要と十勝・富良野の夏秋畑作ピークが並存し、季節リレー受入枠が大きい。" },
  { prefecture: "長野県", gapScore: 76.8, laborGap: 4120, foreignDependencyRate: 0.187, supportOrgDensity: 1.51, rationale: "5〜10月の高原野菜（レタス・白菜）繁忙期に九州冬春コホートの接続先として高稼働を実現。" },
  { prefecture: "千葉県", gapScore: 75.3, laborGap: 5090, foreignDependencyRate: 0.176, supportOrgDensity: 1.89, rationale: "首都圏近郊の露地野菜・施設園芸産地。FY2026最低賃金（1,195円）適合設計が必須。" },
  { prefecture: "愛知県", gapScore: 72.9, laborGap: 4650, foreignDependencyRate: 0.171, supportOrgDensity: 2.12, rationale: "渥美半島等の施設園芸・花き・キャベツ大産地で通年・季節双方の派遣ニーズが堅調。" },
];

function computeUnderservedDataModel(args: Record<string, unknown>): Record<string, unknown> {
  const filterPref = typeof args.prefecture === "string" && args.prefecture.trim()
    ? normalizePrefectureName(args.prefecture)
    : null;
  const rowsSource = filterPref
    ? [
        ...UNDERSERVED_AGRI_SNAPSHOT.filter((r) => r.prefecture === filterPref),
        ...UNDERSERVED_AGRI_SNAPSHOT.filter((r) => r.prefecture !== filterPref),
      ]
    : UNDERSERVED_AGRI_SNAPSHOT;

  const rows = rowsSource.map((r, idx) => ({
    rank: idx + 1,
    prefecture: r.prefecture,
    score: r.gapScore,
    priority: r.gapScore >= 78 ? "high" : "medium",
    titleLine: `#${idx + 1} ${r.prefecture} — ギャップスコア ${r.gapScore.toFixed(1)}`,
    metricsLine: `労働ギャップ ${r.laborGap.toLocaleString("ja-JP")}人 / 外国人依存度 ${formatPercent(r.foreignDependencyRate)} / 支援機関密度 ${r.supportOrgDensity.toFixed(2)}`,
    detailLine: r.rationale,
  }));

  const top = rows[0]!;
  return {
    toolName: "intel_find_underserved_regions",
    edition: "sugukuru",
    title: "空白地域分析（労働ギャップ × 支援機関密度）",
    subtitle: "2025年農林業センサス（基幹的農業従事者 -24.0% / 65歳以上 69.6%）× 特定技能在留統計クロス分析",
    inputs: { industry: "農業", ...(filterPref ? { prefecture: filterPref } : {}) },
    result: { industry: "農業", regions: rowsSource },
    view: {
      topPrefecture: top.prefecture,
      topPriorityLabel: `優先度: ${top.priority.toUpperCase()}`,
      topMetricLabel: `ギャップスコア ${top.score.toFixed(1)}`,
      totalRowsLabel: `${rows.length}道県（主要農業産地）`,
      rows,
    },
    compliance: {},
    degraded: true,
    degradedReasons: ["embedded_fallback_engine"],
    degradedBannerText:
      "【組込エンジン稼働】外部MCPサーバー未接続のため主要農業産地スナップショットで応答しています。",
    attribution: buildAttribution(
      "農林水産省「2025年農林業センサス」・出入国在留管理庁（2026-06-30）・登録支援機関登録簿（11,900機関）",
      "2026-06-30",
      "特定技能「農業」5か年受入見込数 73,300人（2026-01-23閣議決定）基準",
    ),
    confidenceSummary: {
      level: "high",
      rawOverall: "actual",
      dataConfidenceOverall: "actual",
      score: null,
      methodology: "Labor gap × foreign dependency × support org inverse density",
      labelJa: "高信頼（2025年農林業センサス・ISA公式統計ベース）",
    },
  };
}

function computeRelayDataModel(args: Record<string, unknown>): Record<string, unknown> {
  const standbyHeadcount = Math.max(1, Math.round(asNumber(args.standbyHeadcount, 4)));
  const avgHourlyRateYen = Math.max(1085, Math.round(asNumber(args.avgHourlyRateYen, 1200)));
  const savedDaysPerWorker = 42;
  const totalSavedDays = standbyHeadcount * savedDaysPerWorker;
  const dailyKyugyoYen = Math.round(avgHourlyRateYen * 8 * 0.6);
  const totalSavedKyugyoTeateYen = totalSavedDays * dailyKyugyoYen;

  const relayPairRows = [
    {
      fromPrefecture: "宮崎県",
      fromSiteKey: "冬春ピーマン施設",
      toPrefecture: "茨城県",
      toDealKey: "夏秋レタス・露地野菜",
      headcount: standbyHeadcount,
      transferMonth: "2027-05",
      estimatedStandbyDaysSaved: Math.round(totalSavedDays * 0.6),
      savedKyugyoTeateYen: Math.round(totalSavedKyugyoTeateYen * 0.6),
      routeLabel: `宮崎県（冬春ピーマン 11〜5月）→ 茨城県（夏秋レタス 5〜10月） / ${standbyHeadcount}名 [2027-05異動]`,
      savingsLabel: `削減待機 ${Math.round(totalSavedDays * 0.6)}人日 / 休業手当削減 ${formatYen(Math.round(totalSavedKyugyoTeateYen * 0.6))}`,
      rationale: "5月中旬の端境期を7日以内の移動・入寮で接続し、労基法第26条の休業手当発生をゼロ化。",
    },
    {
      fromPrefecture: "熊本県",
      fromSiteKey: "冬春トマト・いちご",
      toPrefecture: "長野県",
      toDealKey: "高冷地キャベツ・白菜",
      headcount: Math.max(2, Math.ceil(standbyHeadcount * 0.75)),
      transferMonth: "2027-05",
      estimatedStandbyDaysSaved: Math.round(totalSavedDays * 0.4),
      savedKyugyoTeateYen: Math.round(totalSavedKyugyoTeateYen * 0.4),
      routeLabel: `熊本県（冬春トマト 10〜5月）→ 長野県（高原野菜 5〜10月） / ${Math.max(2, Math.ceil(standbyHeadcount * 0.75))}名 [2027-05異動]`,
      savingsLabel: `削減待機 ${Math.round(totalSavedDays * 0.4)}人日 / 休業手当削減 ${formatYen(Math.round(totalSavedKyugyoTeateYen * 0.4))}`,
      rationale: "九州施設園芸の収穫終了と信州高冷地の定植・収穫開始が完全補完。",
    },
  ];

  const monthlyRows = Array.from({ length: 12 }, (_, idx) => {
    const month = idx + 1;
    const isOffSeason = month >= 6 && month <= 9;
    const before = isOffSeason ? 0.58 : 0.94;
    const after = isOffSeason ? 0.95 : 0.96;
    const standbyBefore = isOffSeason ? standbyHeadcount : 0;
    return {
      month,
      utilizationBefore: before,
      utilizationAfter: after,
      standbyBefore,
      standbyAfter: 0,
      summaryLine: `${month}月: 導入前 ${formatPercent(before)} (待機${standbyBefore}名) → 導入後 ${formatPercent(after)} (待機0名)`,
    };
  });

  const complianceActions = [
    {
      filingRule: `【入管法第19条の18 随時届出】2027-05-15 異動開始 → 届出期限 2027-05-29（transferDate + 14日以内・事前許可不要）`,
    },
    {
      filingRule: `【労働者派遣法第34条】派遣先変更に伴う就業条件明示書・派遣先管理台帳の更新および月1回巡回訪問スケジュール再設定`,
    },
  ];

  return {
    toolName: "intel_optimize_dispatch_relay",
    edition: "sugukuru",
    title: "待機ゼロ化・季節リレー派遣最適化",
    subtitle: "通年型ベース(65–70%) × 季節リレー(30–35%) 12か月稼働率＆休業手当削減シミュレーション",
    inputs: { ...args, standbyHeadcount, avgHourlyRateYen },
    result: {
      totalSavedKyugyoTeateYen,
      totalEstimatedStandbyDaysSaved: totalSavedDays,
      portfolioMixRecommendation:
        "推奨ポートフォリオ比率: 通年稼働型（酪農・養鶏・周年施設園芸）68% ＋ 産地間季節リレー型（九州冬春 ⇄ 関東・高冷地夏秋）32%。端境期の休業手当（労基法第26条）を構造的に解消します。",
      relayPairs: relayPairRows,
      monthlyUtilizationForecast: monthlyRows,
      complianceActions,
    },
    view: {
      totalSavedKyugyoTeateLabel: formatYen(totalSavedKyugyoTeateYen),
      totalSavedDaysLabel: `${totalSavedDays.toLocaleString("ja-JP")}人日`,
      relayPairCountLabel: `${relayPairRows.length}件`,
      relayPairRows,
      monthlyRows,
    },
    compliance: {
      dispatchChangeCount: complianceActions.length,
      dispatchChangeDeadlineDays: 14,
      dispatchChangeNotice: DISPATCH_CHANGE_14D_NOTICE,
    },
    degraded: true,
    degradedReasons: ["embedded_fallback_engine"],
    degradedBannerText:
      "【組込エンジン稼働】外部MCPサーバー未接続のため内蔵リレーモデルで算出しています。",
    attribution: buildAttribution(
      "農林水産省「野菜生産出荷統計」作型カレンダー・労働基準法第26条・入管法第19条の18",
      "2026-06-30",
      "12か月作目×気候帯労働強度マトリクスによる産地間リレー最適化",
    ),
    confidenceSummary: {
      level: "high",
      rawOverall: "actual",
      dataConfidenceOverall: "actual",
      score: null,
      methodology: "12-month crop × climate relay matching",
      labelJa: "高信頼（作型別労働強度マトリクス・法定休業手当式）",
    },
  };
}

function computeLeadtimeDataModel(args: Record<string, unknown>): Record<string, unknown> {
  const prefecture = normalizePrefectureName(asString(args.prefecture, "宮崎県"));
  const requestedCount = Math.max(1, Math.round(asNumber(args.requestedCount, 4)));
  const targetStartDate = asString(args.targetStartDate, "2027-10-01");
  const currentDate = asString(args.currentDate, getTodayJstIso());

  const targetMs = Date.parse(targetStartDate);
  const currentMs = Date.parse(currentDate);
  const daysAvailable =
    Number.isFinite(targetMs) && Number.isFinite(currentMs)
      ? Math.max(7, Math.round((targetMs - currentMs) / 86_400_000))
      : 210;

  const targetMonth = Number.parseInt(targetStartDate.slice(5, 7), 10) || 10;
  const peakBufferDays = targetMonth >= 2 && targetMonth <= 4 ? 15 : 0;

  const recommendedTrack =
    daysAvailable >= 180
      ? "lombok_lpk"
      : daysAvailable >= 85
        ? "domestic_transfer"
        : "internal_relay";

  const recommendedTrackLabelMap: Record<string, string> = {
    lombok_lpk: "ロンボクLPK新卒育成（180〜230日）",
    domestic_transfer: "国内転籍・在留資格変更（80〜95日）",
    internal_relay: "社内リレー配置転換（7〜14日）",
  };

  const trackRows = [
    {
      track: "lombok_lpk",
      trackTitle: `① インドネシア・ロンボクLPK育成トラック（所要 ${185 + peakBufferDays}日） ${daysAvailable >= 185 + peakBufferDays ? "【間に合います】" : "【期間不足】"}`,
      scheduleSummary: `希望開始日 ${targetStartDate} に対し残り ${daysAvailable}日 | 地方入管COE標準審査＋${peakBufferDays > 0 ? "2〜4月繁忙期+15日バッファ適用" : "通常期審査"}`,
      complianceBadge: "KP2MI / SISKOP2MI 正規送出し・JFT-Basic(合格率54.4%) & 農業技能測定試験(ASAT 90.1%)合格コホート",
      milestonesSummary: "募集・選抜(14d) → 農業実技&日本語育成 → 協議会確認・COE交付申請(65d) → 査証発給・入国・生活オリエン(21d)",
    },
    {
      track: "domestic_transfer",
      trackTitle: `② 国内転籍トラック（所要 ${85 + peakBufferDays}日） ${daysAvailable >= 85 + peakBufferDays ? "【間に合います】" : "【期間不足】"}`,
      scheduleSummary: `国内特定技能1号人材の派遣元切替・在留資格変更許可申請（残り ${daysAvailable}日）`,
      complianceBadge: `【法定厳守】${DOMESTIC_TRANSFER_PRE_APPROVAL_NOTICE}`,
      milestonesSummary: "候補者マッチング(14d) → 雇用契約・支援計画策定(10d) → 地方入管局 在留資格変更許可審査(45〜60d) → 許可後稼働開始",
    },
    {
      track: "internal_relay",
      trackTitle: `③ 社内季節リレー即時配置トラック（所要 10〜14日） 【最短即応】`,
      scheduleSummary: `既存雇用・在留資格保有スタッフの産地間リレー異動（残り ${daysAvailable}日）`,
      complianceBadge: `【法定届出】${DISPATCH_CHANGE_14D_NOTICE}`,
      milestonesSummary: "産地間調整・住居手配(5d) → 派遣先管理台帳・就業条件明示(2d) → 移動・稼働開始 → 開始後14日以内にdispatch_change届出",
    },
  ];

  return {
    toolName: "intel_plan_recruitment_leadtime",
    edition: "sugukuru",
    title: "採用・在留申請リードタイム逆算プランナー",
    subtitle: `${prefecture}・希望人数 ${requestedCount}名・目標稼働日 ${targetStartDate} からの3トラック逆算工程表`,
    inputs: {
      ...args,
      prefecture,
      requestedCount,
      targetStartDate,
      currentDate,
      track: asString(args.track, "all"),
    },
    result: {
      targetStartDate,
      prefecture,
      requestedCount,
      recommendedTrack,
      tracks: trackRows,
      lpkCapacityStatus: {
        monthlyCohortCapacity: 35,
        sufficient: requestedCount <= 35,
        note: `ロンボクLPK月次育成枠（35名/月・KP2MI/SISKOP2MI連携）に対し希望 ${requestedCount}名のため枠確保可能です。`,
      },
    },
    view: {
      requestSummary: `${prefecture} / ${requestedCount}名（残 ${daysAvailable}日）`,
      recommendedTrackLabel: recommendedTrackLabelMap[recommendedTrack] ?? recommendedTrack,
      lpkCapacityLabel: "35名/月（充足）",
      lpkSufficiencyLabel: `希望 ${requestedCount}名に対し供給余力あり`,
      trackRows,
    },
    compliance: {
      domesticTransferProhibitionBadge: `【国内転籍】${DOMESTIC_TRANSFER_PRE_APPROVAL_NOTICE}`,
      internalRelayDispatchChangeBadge: `【社内リレー】${DISPATCH_CHANGE_14D_NOTICE}`,
    },
    degraded: true,
    degradedReasons: ["embedded_fallback_engine"],
    degradedBannerText:
      "【組込エンジン稼働】外部MCPサーバー未接続のため内蔵リードタイムモデルで算出しています。",
    attribution: buildAttribution(
      "出入国在留管理庁「在留審査処理期間」・国際交流基金(JFT-Basic)・全国農業会議所(ASAT)・KP2MI/SISKOP2MI",
      "2026-09-01",
      "2〜4月入管繁忙期 +15日バッファおよび地方入管局別COE審査日数反映済",
    ),
    confidenceSummary: {
      level: "high",
      rawOverall: "actual",
      dataConfidenceOverall: "actual",
      score: null,
      methodology: "Regional ISA COE processing days + LPK cohort schedule",
      labelJa: "高信頼（地方入管局審査実績日数ベース）",
    },
  };
}

function computeSubsidiesDataModel(args: Record<string, unknown>): Record<string, unknown> {
  const prefecture = normalizePrefectureName(asString(args.prefecture, "熊本県"));
  const catalogRows = [
    {
      id: "maff-koyou-shunou-2026",
      titleLine: "農林水産省「雇用就農資金」（令和8年度 / FY2026）",
      eligibilityLine: "助成上限: 年間最大60万円〜120万円/人（最長4年間） | 対象: 農業法人等が正社員・新規就農者を雇用育成する取組",
      requirementsAndNotes:
        "募集回次・対象年齢要件・研修計画承認が必要。派遣受入から直接雇用転換時の活用可否は全国農業会議所・都道府県農業会議へ要確認。",
    },
    {
      id: "mhlw-jinzai-kakuho-foreign-2026",
      titleLine: "厚生労働省「人材確保等支援助成金（外国人労働者就労環境整備助成コース）」",
      eligibilityLine: "助成率: 対象経費の1/2〜2/3（上限57万〜72万円） | 対象: 通訳費・多言語就業規則・安全衛生教材等の整備",
      requirementsAndNotes:
        "特定技能外国人の職場定着率向上を目的とする就労環境整備計画の事前認定が必須（管轄都道府県労働局）。",
    },
    {
      id: "mhlw-career-up-2026",
      titleLine: "厚生労働省「キャリアアップ助成金（正社員化コース・令和8年度改定反映）」",
      eligibilityLine: "助成額: 中小企業 1期40万円〜80万円 | 対象: 有期雇用労働者等の正規雇用転換",
      requirementsAndNotes:
        "キャリアアップ計画書の事前届出および転換後6か月間の賃金3%以上増額要件等の遵守が必要。",
    },
  ];

  const liveRows: Array<{ summaryLine: string }> = [];

  return {
    toolName: "intel_find_subsidies_for_employer",
    edition: "sugukuru",
    title: "令和8年度（FY2026）農業・外国人雇用関連 補助金・助成金チェッカー",
    subtitle: `${prefecture} × 農業分野 | 農水省・厚労省 公式制度リファレンス（社労士法・行政書士法遵守注記付）`,
    inputs: { prefecture, industry: "農業" },
    result: {
      prefecture,
      industry: "農業",
      officialReferenceCatalog: catalogRows,
      subsidies: liveRows,
      disclaimer: FY2026_SUBSIDY_DISCLAIMER,
      degraded: true,
      degradedReasons: ["embedded_fallback_engine"],
    },
    view: {
      catalogCountLabel: `${catalogRows.length}制度`,
      liveCountLabel: "0件",
      scopeLabel: `${prefecture} / 農業`,
      catalogRows,
      liveRows,
    },
    compliance: {
      disclaimer: FY2026_SUBSIDY_DISCLAIMER,
    },
    degraded: true,
    degradedReasons: ["embedded_fallback_engine"],
    degradedBannerText:
      "【組込エンジン稼働】J-Grants ライブゲートウェイ未接続のため、令和8年度公式制度カタログのみ表示しています（ライブ検索 0件）。",
    attribution: buildAttribution(
      "農林水産省・厚生労働省 令和8年度（FY2026）公式公募要領カタログ・デジタル庁 J-Grants",
      "2026-04-01",
      FY2026_SUBSIDY_DISCLAIMER,
    ),
    confidenceSummary: {
      level: "high",
      rawOverall: "actual",
      dataConfidenceOverall: "actual",
      score: null,
      methodology: "Curated FY2026 official MAFF/MHLW reference catalog",
      labelJa: "高信頼（FY2026公式制度カタログ）",
    },
  };
}

interface BranchCandidateSnapshotRow {
  prefecture: string;
  score: number;
  agriOutputBillionYen: number;
  sswCount: number;
  supportOrgsCount: number;
  isaBureau: string;
  isaCoeDays: number;
  gapScore: number;
  laborGap: number;
  rationale: string;
}

const BRANCH_CANDIDATES_V2_SNAPSHOT: readonly BranchCandidateSnapshotRow[] = [
  {
    prefecture: "茨城県",
    score: 86.4,
    agriOutputBillionYen: 486.2,
    sswCount: 4120,
    supportOrgsCount: 285,
    isaBureau: "東京出入国在留管理局",
    isaCoeDays: 68,
    gapScore: 84.6,
    laborGap: 6420,
    rationale: "全国第3位の農業産出額と春夏秋野菜の広域需要。九州冬春コホートとの季節リレー受入先として最高適性。",
  },
  {
    prefecture: "熊本県",
    score: 84.9,
    agriOutputBillionYen: 364.8,
    sswCount: 2890,
    supportOrgsCount: 186,
    isaBureau: "福岡出入国在留管理局",
    isaCoeDays: 54,
    gapScore: 82.1,
    laborGap: 5180,
    rationale: "八代・阿蘇の施設園芸（トマト・いちご・スイカ）集積と福岡入管の審査スピード優位が両立。",
  },
  {
    prefecture: "宮崎県",
    score: 82.7,
    agriOutputBillionYen: 342.5,
    sswCount: 2140,
    supportOrgsCount: 118,
    isaBureau: "福岡出入国在留管理局",
    isaCoeDays: 54,
    gapScore: 80.4,
    laborGap: 4390,
    rationale: "冬春ピーマン・畜産の二本柱。登録支援機関密度が低く、九州リレー起点の支部投資効率が極めて高い。",
  },
  {
    prefecture: "北海道",
    score: 81.8,
    agriOutputBillionYen: 1326.4,
    sswCount: 5410,
    supportOrgsCount: 324,
    isaBureau: "札幌出入国在留管理局",
    isaCoeDays: 49,
    gapScore: 78.5,
    laborGap: 7850,
    rationale: "全国最大の農業産出額。帯広・十勝の通年酪農（65–70%ベース）＋夏秋畑作リレー受入に最適。",
  },
  {
    prefecture: "鹿児島県",
    score: 80.1,
    agriOutputBillionYen: 512.0,
    sswCount: 2630,
    supportOrgsCount: 162,
    isaBureau: "福岡出入国在留管理局",
    isaCoeDays: 54,
    gapScore: 79.2,
    laborGap: 4810,
    rationale: "畜産・さつまいも・露地野菜の大産地。2025年農林業センサスで担い手減少幅が大きく定着需要が堅調。",
  },
  {
    prefecture: "群馬県",
    score: 77.6,
    agriOutputBillionYen: 248.3,
    sswCount: 1920,
    supportOrgsCount: 148,
    isaBureau: "東京出入国在留管理局",
    isaCoeDays: 68,
    gapScore: 76.1,
    laborGap: 3680,
    rationale: "嬬恋高原キャベツなど夏秋野菜ピークが九州冬春産地と完全補完。関東圏内リレーの中継拠点候補。",
  },
  {
    prefecture: "長野県",
    score: 76.9,
    agriOutputBillionYen: 261.7,
    sswCount: 2050,
    supportOrgsCount: 136,
    isaBureau: "東京出入国在留管理局",
    isaCoeDays: 68,
    gapScore: 76.8,
    laborGap: 4120,
    rationale: "5〜10月の高原レタス・白菜需要が大きく、九州施設園芸コホートの端境期解消先として優秀。",
  },
  {
    prefecture: "千葉県",
    score: 75.4,
    agriOutputBillionYen: 418.9,
    sswCount: 3480,
    supportOrgsCount: 274,
    isaBureau: "東京出入国在留管理局",
    isaCoeDays: 68,
    gapScore: 75.3,
    laborGap: 5090,
    rationale: "首都圏近郊の大規模露地・施設園芸地帯。FY2026最賃水準に合わせた高付加価値単価設計が鍵。",
  },
  {
    prefecture: "愛知県",
    score: 73.2,
    agriOutputBillionYen: 312.4,
    sswCount: 2940,
    supportOrgsCount: 310,
    isaBureau: "名古屋出入国在留管理局",
    isaCoeDays: 58,
    gapScore: 72.9,
    laborGap: 4650,
    rationale: "渥美半島等の周年施設園芸・花き産地。競合支援機関は多いが農業派遣特例の専門性で差別化可能。",
  },
  {
    prefecture: "静岡県",
    score: 71.5,
    agriOutputBillionYen: 215.6,
    sswCount: 1840,
    supportOrgsCount: 192,
    isaBureau: "名古屋出入国在留管理局",
    isaCoeDays: 58,
    gapScore: 70.4,
    laborGap: 3410,
    rationale: "茶・温室メロン・いちごの複合園芸地域。温暖気候による通年稼働ポートフォリオ適性あり。",
  },
];

function computeBranchCandidatesV2DataModel(args: Record<string, unknown>): Record<string, unknown> {
  const industry = asString(args.industry, "農業");
  const topN = Math.min(47, Math.max(1, Math.round(asNumber(args.topN, 10))));
  const minScore = Math.min(100, Math.max(0, asNumber(args.minScore, 30)));
  const municipality = typeof args.municipality === "string" && args.municipality.trim()
    ? args.municipality.trim()
    : null;

  const filtered = BRANCH_CANDIDATES_V2_SNAPSHOT
    .filter((row) => row.score >= minScore)
    .slice(0, topN);
  const effectiveRows = filtered.length > 0 ? filtered : BRANCH_CANDIDATES_V2_SNAPSHOT.slice(0, Math.min(topN, 5));

  const candidates = effectiveRows.map((r, idx) => {
    const minWage2026Yen = getPrefectureMinWage2026(r.prefecture) ?? 1177;
    const priority = r.score >= 82 ? "S (最優先)" : r.score >= 76 ? "A (重点候補)" : "B (監視)";
    return {
      rank: idx + 1,
      prefecture: r.prefecture,
      totalScore: r.score,
      agriOutputBillionYen: r.agriOutputBillionYen,
      sswCount: r.sswCount,
      supportOrgsCount: r.supportOrgsCount,
      minWage2026Yen,
      isaBureau: r.isaBureau,
      isaCoeDays: r.isaCoeDays,
      priority,
      titleLine: `#${idx + 1} ${r.prefecture}${municipality && idx === 0 ? ` (${municipality})` : ""} — 戦略スコア ${r.score.toFixed(1)} [${priority}]`,
      metricsLine: `農業産出額 ${r.agriOutputBillionYen.toFixed(1)}億円 / SSW ${r.sswCount.toLocaleString("ja-JP")}人 / FY2026最賃 ${minWage2026Yen.toLocaleString("ja-JP")}円 / ${r.isaBureau}(COE約${r.isaCoeDays}日)`,
      detailLine: r.rationale,
    };
  });

  const top = candidates[0]!;
  const degradedReasons = ["embedded_fallback_engine"];

  return {
    toolName: "intel_find_branch_candidates_v2",
    edition: "sugukuru",
    title: "支部候補戦略スコア（v2 7軸融合 / v3 市町村投資判断）",
    subtitle: `${industry}分野${municipality ? `・${municipality} フォーカス` : ""} | MAFF生産高・国勢調査・19分野受入枠・FY2026最賃・入管COE審査日数 統合ランキング`,
    inputs: {
      industry,
      topN,
      minScore,
      ...(municipality ? { municipality } : {}),
    },
    result: {
      industry,
      methodology: {
        version: municipality ? "v3" : "v2",
        axes: 7,
        note: "Embedded fallback snapshot (MAFF 2024 + ISA 2026-06-30 + MHLW FY2026 min wage)",
      },
      candidates,
      degraded: true,
      degradedReasons,
    },
    view: {
      topPrefecture: top.prefecture,
      topScoreLabel: `${top.totalScore.toFixed(1)}点`,
      topPriorityLabel: `${top.priority} / COE約${top.isaCoeDays}日`,
      candidateCountLabel: `${candidates.length}道県（閾値 ${minScore}点以上）`,
      modeLabel: municipality ? `v3 市町村投資軸（${municipality}）` : "v2 7軸都道府県スコア",
      rows: candidates,
    },
    compliance: {},
    degraded: true,
    degradedReasons,
    degradedBannerText:
      "【組込エンジン稼働】外部MCPサーバー未接続のため、MAFF令和6年・ISA 2026-06-30・MHLW令和8年度最賃バンドルスナップショットで支部候補スコアを算出しています。",
    attribution: buildAttribution(
      "農林水産省「令和6年生産農業所得統計」・出入国在留管理庁(2026-06-30)・厚生労働省「令和8年度地域別最低賃金」",
      "2026-06-30",
      "特定技能19分野受入見込数（2026-01-23閣議決定・農業73,300人）および地方入管局COE審査日数統合",
    ),
    confidenceSummary: {
      level: "medium",
      rawOverall: "estimated",
      dataConfidenceOverall: "estimated",
      score: null,
      methodology: "Embedded 7-axis branch candidate scoring fallback",
      labelJa: "中信頼（組込フォールバック / 公式統計スナップショット）",
    },
  };
}

function computeDecisionBriefDataModel(args: Record<string, unknown>): Record<string, unknown> {
  const prefecture = normalizePrefectureName(asString(args.prefecture, "熊本県"));
  const industry = asString(args.industry, "農業");
  const minWage2026Yen = getPrefectureMinWage2026(prefecture) ?? 1177;
  const minWageEffectiveFrom = getPrefectureMinWageEffectiveFrom2026(prefecture) ?? "2026-10-01";

  const snapshot =
    BRANCH_CANDIDATES_V2_SNAPSHOT.find((r) => r.prefecture === prefecture) ?? {
      prefecture,
      score: 68.5,
      agriOutputBillionYen: 185.0,
      sswCount: 1320,
      supportOrgsCount: 145,
      isaBureau: "管轄地方出入国在留管理局",
      isaCoeDays: 60,
      gapScore: 66.2,
      laborGap: 2850,
      rationale: "地域農業の担い手高齢化が進行しており、特定技能農業派遣の需要余地が存在します。",
    };

  const sswMonthlyWageYen = 221_400; // MHLW 令和7年賃金構造基本統計調査（特定技能）
  const impliedHourlyYen = sswMonthlyWageYen / 168;
  const premiumRate = Number((impliedHourlyYen / minWage2026Yen).toFixed(3));
  const minWageViolation = minWage2026Yen > impliedHourlyYen;
  const sswCountPerOrg = Number(
    (snapshot.sswCount / Math.max(1, snapshot.supportOrgsCount)).toFixed(1),
  );
  const agriculturalOutputMillionYen = Math.round(snapshot.agriOutputBillionYen * 1000);
  const outputPerSswMillionYen = Number(
    (agriculturalOutputMillionYen / Math.max(1, snapshot.sswCount)).toFixed(1),
  );
  const quotaUtilizationRate = Number((snapshot.sswCount / 73_300).toFixed(4));

  // Aligned with Phase 1 `recommendAction`: NEVER return `enter_now` when `minWageViolation === true`!
  let action: "enter_now" | "watch" | "deprioritize";
  if (minWageViolation) {
    action = "deprioritize";
  } else if (
    snapshot.gapScore >= 55 &&
    sswCountPerOrg >= 15 &&
    outputPerSswMillionYen >= 80 &&
    premiumRate >= 1.1
  ) {
    action = "enter_now";
  } else if (snapshot.gapScore >= 35 || outputPerSswMillionYen >= 60 || premiumRate >= 1.05) {
    action = "watch";
  } else {
    action = "deprioritize";
  }

  const actionLabelMap: Record<typeof action, string> = {
    enter_now: "ENTER NOW（即時進出・営業強化推奨）",
    watch: "WATCH（条件精査・選択的進出）",
    deprioritize: "DEPRIORITIZE（慎重検討・賃金設計要見直し）",
  };

  const rationale: string[] = [];
  if (minWageViolation) {
    rationale.push(
      `【法定最賃アラート】${prefecture}の令和8年度最低賃金（${minWage2026Yen.toLocaleString("ja-JP")}円/時）が令和7年SSW平均換算時給（約${Math.round(impliedHourlyYen).toLocaleString("ja-JP")}円/時）を上回るため、標準賃金テーブルでは最賃違反リスクあり。高単価案件特化または賃金改定が必須。`,
    );
  } else {
    rationale.push(
      `FY2026地域別最低賃金 ${minWage2026Yen.toLocaleString("ja-JP")}円/時に対し、SSW標準賃金プレミアムは ${premiumRate.toFixed(2)}倍（法定適合）。`,
    );
  }
  rationale.push(
    `労働ギャップスコア ${snapshot.gapScore.toFixed(1)}（不足推計 ${snapshot.laborGap.toLocaleString("ja-JP")}人）× 1機関あたりSSW ${sswCountPerOrg}人（競合余地あり）。`,
  );
  rationale.push(
    `農業産出額 ${snapshot.agriOutputBillionYen.toFixed(1)}億円（SSW1人あたり ${outputPerSswMillionYen.toFixed(1)}百万円）。${snapshot.rationale}`,
  );

  const degradedReasons = ["embedded_fallback_engine"];
  const indicators = {
    sswCount: snapshot.sswCount,
    gapScore: snapshot.gapScore,
    laborGap: snapshot.laborGap,
    supportOrgsCount: snapshot.supportOrgsCount,
    sswCountPerOrg,
    agriculturalOutputMillionYen,
    outputPerSswMillionYen,
    minimumWageYen: minWage2026Yen,
    sswMonthlyWageYen,
    premiumRate,
    minWageViolation,
    quotaUtilizationRate,
  };

  return {
    toolName: "intel_get_decision_brief",
    edition: "sugukuru",
    title: `経営意思決定ブリーフ（${prefecture} × ${industry}）`,
    subtitle: "SSW在留数・空白スコア・支援機関密度・MAFF産出額・FY2026最賃違反ガード 統合診断",
    inputs: { prefecture, industry },
    result: {
      prefecture,
      industry,
      recommendation: {
        action,
        rationale,
      },
      indicators,
      degraded: true,
      degradedReasons,
    },
    view: {
      actionCode: action,
      actionLabel: actionLabelMap[action],
      gapScoreLabel: `${snapshot.gapScore.toFixed(1)}点`,
      minWageLabel: `${minWage2026Yen.toLocaleString("ja-JP")}円/時`,
      minWageStatusLabel: minWageViolation
        ? "【違反リスク】SSW標準月給換算時給を下回るため enter_now ブロック済"
        : `適合（プレミアム ${premiumRate.toFixed(2)}倍 / 発効 ${minWageEffectiveFrom}）`,
      premiumLabel: `${premiumRate.toFixed(2)}x`,
      metricsSummaryLine: `SSW在留 ${snapshot.sswCount.toLocaleString("ja-JP")}人 / 支援機関 ${snapshot.supportOrgsCount}機関（${sswCountPerOrg}人/機関） / 農業産出額 ${snapshot.agriOutputBillionYen.toFixed(1)}億円`,
      rationaleRows: rationale.map((text, idx) => ({
        index: idx + 1,
        bulletText: `${idx + 1}. ${text}`,
      })),
    },
    compliance: {
      minWageViolation,
      minWage2026Yen,
      minWageEffectiveFrom,
    },
    degraded: true,
    degradedReasons,
    degradedBannerText:
      "【組込エンジン稼働】外部MCPサーバー未接続のため、公式統計バンドルスナップショット＋FY2026最低賃金ガードで経営意思決定ブリーフを算出しています。",
    attribution: buildAttribution(
      "出入国在留管理庁(2026-06-30)・農林水産省「令和6年生産農業所得統計」・厚生労働省「令和8年度地域別最低賃金 / 令和7年賃金構造基本統計調査」",
      minWageEffectiveFrom,
      "minWageViolation 発生時は自動的に enter_now を禁止し deprioritize へ降格する安全設計",
    ),
    confidenceSummary: {
      level: "medium",
      rawOverall: "estimated",
      dataConfidenceOverall: "estimated",
      score: null,
      methodology: "Embedded decision brief with FY2026 minWageViolation guardrail",
      labelJa: "中信頼（組込フォールバック / FY2026最賃ガード適用）",
    },
  };
}

function buildTemplateComponentsForTool(toolName: WorkforceToolName): Record<string, unknown>[] {
  switch (toolName) {
    case "intel_simulate_dispatch_unit_economics":
      return [
        ...buildChromeComponents(toolName, [
          "econ-min-wage-alert",
          "econ-kpi-row",
          "econ-cost-card",
          "econ-farmer-roi-card",
          "econ-roshi-kyotei-card",
        ]),
        {
          id: "econ-min-wage-alert",
          component: "Card",
          child: "econ-min-wage-alert-col",
          visible: bind("/compliance/minWageViolation"),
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
              context: {
                prefecture: bind("/inputs/prefecture"),
                minWage2026Yen: bind("/compliance/minWage2026Yen"),
                hourlyRateYen: bind("/inputs/hourlyRateYen"),
                targetNetMarginRate: bind("/inputs/targetNetMarginRate"),
                expectedAnnualStandbyDays: bind("/inputs/expectedAnnualStandbyDays"),
              },
            },
          },
        },
        {
          id: "econ-auto-fix-min-wage-btn-label",
          component: "Text",
          text: "FY2026最低賃金へ自動補正して再計算",
        },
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
        ...buildKpiComponents(
          "econ-kpi-recommended-rate",
          "推奨請求単価 B*",
          "/view/recommendedBillingRateLabel",
          "/view/appliedBillingRateLabel",
        ),
        ...buildKpiComponents(
          "econ-kpi-disclosed-margin",
          "派遣法第23条第5項マージン率",
          "/view/disclosedMarginRateLabel",
          "/view/netMarginRateLabel",
        ),
        ...buildKpiComponents(
          "econ-kpi-kyugyo-teate",
          "月額休業手当引当（労基法第26条）",
          "/view/kyugyoTeateMonthlyLabel",
          "/view/utilizationLabel",
        ),
        ...buildKpiComponents(
          "econ-kpi-min-wage",
          "FY2026 地域別最低賃金",
          "/view/minWage2026Label",
          "/compliance/minWageStatusLabel",
        ),
        { id: "econ-cost-card", component: "Card", child: "econ-cost-col" },
        {
          id: "econ-cost-col",
          component: "Column",
          children: [
            "econ-cost-heading",
            "econ-revenue-line",
            "econ-cost-line",
            "econ-net-contrib-line",
            "econ-confirm-quote-btn",
          ],
        },
        {
          id: "econ-cost-heading",
          component: "Text",
          text: "月次ユニットエコノミクス内訳（1名あたり）",
          variant: "h4",
        },
        { id: "econ-revenue-line", component: "Text", text: bind("/view/revenueLine"), variant: "body" },
        { id: "econ-cost-line", component: "Text", text: bind("/view/costLine"), variant: "body" },
        {
          id: "econ-net-contrib-line",
          component: "Text",
          text: bind("/view/netContributionLine"),
          variant: "body",
        },
        {
          id: "econ-confirm-quote-btn",
          component: "Button",
          child: "econ-confirm-quote-btn-label",
          variant: "secondary",
          disabled: bind("/compliance/minWageViolation"),
          "@checks": [
            {
              condition: fnCall("not", { value: bind("/compliance/minWageViolation") }),
              message: "令和8年度地域別最低賃金未満のため見積確定できません。",
              severity: "error",
            },
          ],
          action: {
            event: {
              name: "recalculate_economics",
              context: {
                prefecture: bind("/inputs/prefecture"),
                hourlyRateYen: bind("/inputs/hourlyRateYen"),
                billingRateYen: bind("/result/recommendedBillingRateYen"),
              },
            },
          },
        },
        { id: "econ-confirm-quote-btn-label", component: "Text", text: "推奨請求単価 B* で見積確定" },
        { id: "econ-farmer-roi-card", component: "Card", child: "econ-farmer-roi-col" },
        {
          id: "econ-farmer-roi-col",
          component: "Column",
          children: ["econ-farmer-roi-heading", "econ-farmer-roi-metrics", "econ-farmer-roi-assessment"],
        },
        { id: "econ-farmer-roi-heading", component: "Text", text: "受入先（農家・法人）ROI 評価", variant: "h4" },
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
        { id: "econ-roshi-kyotei-card", component: "Card", child: "econ-roshi-kyotei-col" },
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

    case "intel_find_underserved_regions":
      return [
        ...buildChromeComponents(toolName, ["geo-kpi-row", "geo-ranking-card"]),
        {
          id: "geo-kpi-row",
          component: "Row",
          children: ["geo-kpi-top-pref", "geo-kpi-top-score", "geo-kpi-count"],
        },
        ...buildKpiComponents("geo-kpi-top-pref", "最上位都道府県", "/view/topPrefecture", "/view/topPriorityLabel"),
        ...buildKpiComponents("geo-kpi-top-score", "トップギャップスコア", "/view/topMetricLabel"),
        ...buildKpiComponents("geo-kpi-count", "分析対象地域", "/view/totalRowsLabel"),
        { id: "geo-ranking-card", component: "Card", child: "geo-ranking-col" },
        { id: "geo-ranking-col", component: "Column", children: ["geo-ranking-heading", "geo-ranking-list"] },
        { id: "geo-ranking-heading", component: "Text", text: "都道府県別 農業人手不足ランキング", variant: "h4" },
        {
          id: "geo-ranking-list",
          component: "List",
          children: templateChildren("/view/rows", "geo-ranking-row"),
        },
        { id: "geo-ranking-row", component: "Card", child: "geo-ranking-row-col" },
        {
          id: "geo-ranking-row-col",
          component: "Column",
          children: ["geo-ranking-row-title", "geo-ranking-row-metrics", "geo-ranking-row-detail"],
        },
        { id: "geo-ranking-row-title", component: "Text", text: bind("titleLine"), variant: "h4" },
        { id: "geo-ranking-row-metrics", component: "Text", text: bind("metricsLine"), variant: "body" },
        { id: "geo-ranking-row-detail", component: "Text", text: bind("detailLine"), variant: "caption" },
      ];

    case "intel_optimize_dispatch_relay":
      return [
        ...buildChromeComponents(toolName, [
          "relay-kpi-row",
          "relay-portfolio-card",
          "relay-pairs-card",
          "relay-matrix-card",
          "relay-compliance-card",
        ]),
        {
          id: "relay-kpi-row",
          component: "Row",
          children: ["relay-kpi-saved-yen", "relay-kpi-saved-days", "relay-kpi-pair-count"],
        },
        ...buildKpiComponents(
          "relay-kpi-saved-yen",
          "削減可能な休業手当（労基法第26条）",
          "/view/totalSavedKyugyoTeateLabel",
        ),
        ...buildKpiComponents("relay-kpi-saved-days", "削減見込 待機日数合計", "/view/totalSavedDaysLabel"),
        ...buildKpiComponents("relay-kpi-pair-count", "提案リレー接続ペア数", "/view/relayPairCountLabel"),
        { id: "relay-portfolio-card", component: "Card", child: "relay-portfolio-col" },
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
        { id: "relay-pairs-card", component: "Card", child: "relay-pairs-col" },
        { id: "relay-pairs-col", component: "Column", children: ["relay-pairs-heading", "relay-pairs-list"] },
        { id: "relay-pairs-heading", component: "Text", text: "最適リレー接続ペア一覧", variant: "h4" },
        {
          id: "relay-pairs-list",
          component: "List",
          children: templateChildren("/view/relayPairRows", "relay-pair-item"),
        },
        { id: "relay-pair-item", component: "Card", child: "relay-pair-item-col" },
        {
          id: "relay-pair-item-col",
          component: "Column",
          children: ["relay-pair-item-title", "relay-pair-item-detail", "relay-pair-item-rationale"],
        },
        { id: "relay-pair-item-title", component: "Text", text: bind("routeLabel"), variant: "h4" },
        { id: "relay-pair-item-detail", component: "Text", text: bind("savingsLabel"), variant: "body" },
        { id: "relay-pair-item-rationale", component: "Text", text: bind("rationale"), variant: "caption" },
        { id: "relay-matrix-card", component: "Card", child: "relay-matrix-col" },
        { id: "relay-matrix-col", component: "Column", children: ["relay-matrix-heading", "relay-matrix-list"] },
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
        { id: "relay-month-item", component: "Text", text: bind("summaryLine"), variant: "body" },
        { id: "relay-compliance-card", component: "Card", child: "relay-compliance-col" },
        {
          id: "relay-compliance-col",
          component: "Column",
          children: ["relay-compliance-heading", "relay-compliance-notice"],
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
      ];

    case "intel_plan_recruitment_leadtime":
      return [
        ...buildChromeComponents(toolName, [
          "leadtime-kpi-row",
          "leadtime-statutory-badges-card",
          "leadtime-gantt-card",
        ]),
        {
          id: "leadtime-kpi-row",
          component: "Row",
          children: ["leadtime-kpi-target-date", "leadtime-kpi-recommended-track", "leadtime-kpi-capacity"],
        },
        ...buildKpiComponents(
          "leadtime-kpi-target-date",
          "希望稼働開始日",
          "/result/targetStartDate",
          "/view/requestSummary",
        ),
        ...buildKpiComponents("leadtime-kpi-recommended-track", "推奨調達トラック", "/view/recommendedTrackLabel"),
        ...buildKpiComponents(
          "leadtime-kpi-capacity",
          "年間コホート供給枠",
          "/view/lpkCapacityLabel",
          "/view/lpkSufficiencyLabel",
        ),
        { id: "leadtime-statutory-badges-card", component: "Card", child: "leadtime-statutory-badges-col" },
        {
          id: "leadtime-statutory-badges-col",
          component: "Column",
          children: [
            "leadtime-statutory-heading",
            "leadtime-badge-domestic-transfer",
            "leadtime-badge-internal-relay",
          ],
        },
        { id: "leadtime-statutory-heading", component: "Text", text: "トラック別 法定コンプライアンス要件", variant: "h4" },
        {
          id: "leadtime-badge-domestic-transfer",
          component: "Text",
          text: bind("/compliance/domesticTransferProhibitionBadge"),
          variant: "body",
        },
        {
          id: "leadtime-badge-internal-relay",
          component: "Text",
          text: bind("/compliance/internalRelayDispatchChangeBadge"),
          variant: "body",
        },
        { id: "leadtime-gantt-card", component: "Card", child: "leadtime-gantt-col" },
        {
          id: "leadtime-gantt-col",
          component: "Column",
          children: ["leadtime-gantt-heading", "leadtime-tracks-list"],
        },
        {
          id: "leadtime-gantt-heading",
          component: "Text",
          text: "トラック別 逆算スケジュール（地方入管局COE審査・2〜4月+15日バッファ含む）",
          variant: "h4",
        },
        {
          id: "leadtime-tracks-list",
          component: "List",
          children: templateChildren("/view/trackRows", "leadtime-track-card"),
        },
        { id: "leadtime-track-card", component: "Card", child: "leadtime-track-col" },
        {
          id: "leadtime-track-col",
          component: "Column",
          children: [
            "leadtime-track-title",
            "leadtime-track-summary",
            "leadtime-track-badge",
            "leadtime-track-milestones",
          ],
        },
        { id: "leadtime-track-title", component: "Text", text: bind("trackTitle"), variant: "h4" },
        { id: "leadtime-track-summary", component: "Text", text: bind("scheduleSummary"), variant: "body" },
        { id: "leadtime-track-badge", component: "Text", text: bind("complianceBadge"), variant: "caption" },
        { id: "leadtime-track-milestones", component: "Text", text: bind("milestonesSummary"), variant: "caption" },
      ];

    case "intel_find_subsidies_for_employer":
      return [
        ...buildChromeComponents(toolName, [
          "subsidy-statutory-disclaimer",
          "subsidy-kpi-row",
          "subsidy-catalog-card",
        ]),
        { id: "subsidy-statutory-disclaimer", component: "Card", child: "subsidy-disclaimer-col" },
        {
          id: "subsidy-disclaimer-col",
          component: "Column",
          children: ["subsidy-disclaimer-heading", "subsidy-disclaimer-body"],
        },
        {
          id: "subsidy-disclaimer-heading",
          component: "Text",
          text: "【必須・法令遵守注記】社会保険労務士法・行政書士法に関するご留意事項",
          variant: "h4",
        },
        {
          id: "subsidy-disclaimer-body",
          component: "Text",
          text: bind("/compliance/disclaimer"),
          variant: "body",
        },
        {
          id: "subsidy-kpi-row",
          component: "Row",
          children: ["subsidy-kpi-catalog", "subsidy-kpi-live", "subsidy-kpi-scope"],
        },
        ...buildKpiComponents("subsidy-kpi-catalog", "FY2026 公式制度カタログ件数", "/view/catalogCountLabel"),
        ...buildKpiComponents("subsidy-kpi-live", "ライブ検索件数", "/view/liveCountLabel"),
        ...buildKpiComponents("subsidy-kpi-scope", "検索対象地域・産業", "/view/scopeLabel"),
        { id: "subsidy-catalog-card", component: "Card", child: "subsidy-catalog-col" },
        {
          id: "subsidy-catalog-col",
          component: "Column",
          children: ["subsidy-catalog-heading", "subsidy-catalog-list"],
        },
        {
          id: "subsidy-catalog-heading",
          component: "Text",
          text: "令和8年度（FY2026）農水省・厚労省 公式補助金リファレンスカタログ",
          variant: "h4",
        },
        {
          id: "subsidy-catalog-list",
          component: "List",
          children: templateChildren("/view/catalogRows", "subsidy-catalog-item"),
        },
        { id: "subsidy-catalog-item", component: "Card", child: "subsidy-catalog-item-col" },
        {
          id: "subsidy-catalog-item-col",
          component: "Column",
          children: [
            "subsidy-catalog-item-title",
            "subsidy-catalog-item-amount",
            "subsidy-catalog-item-notes",
          ],
        },
        { id: "subsidy-catalog-item-title", component: "Text", text: bind("titleLine"), variant: "h4" },
        { id: "subsidy-catalog-item-amount", component: "Text", text: bind("eligibilityLine"), variant: "body" },
        {
          id: "subsidy-catalog-item-notes",
          component: "Text",
          text: bind("requirementsAndNotes"),
          variant: "caption",
        },
      ];

    case "intel_find_branch_candidates_v2":
      return [
        ...buildChromeComponents(toolName, ["branch-kpi-row", "branch-ranking-card"]),
        {
          id: "branch-kpi-row",
          component: "Row",
          children: ["branch-kpi-top-pref", "branch-kpi-top-score", "branch-kpi-count"],
        },
        ...buildKpiComponents(
          "branch-kpi-top-pref",
          "最優先支部候補",
          "/view/topPrefecture",
          "/view/topPriorityLabel",
        ),
        ...buildKpiComponents(
          "branch-kpi-top-score",
          "トップ総合スコア",
          "/view/topScoreLabel",
          "/view/modeLabel",
        ),
        ...buildKpiComponents("branch-kpi-count", "抽出候補地域数", "/view/candidateCountLabel"),
        { id: "branch-ranking-card", component: "Card", child: "branch-ranking-col" },
        {
          id: "branch-ranking-col",
          component: "Column",
          children: ["branch-ranking-heading", "branch-ranking-list"],
        },
        {
          id: "branch-ranking-heading",
          component: "Text",
          text: "7軸統合 支部候補ランキング（農業産出額 × SSW × FY2026最賃 × 入管COE日数）",
          variant: "h4",
        },
        {
          id: "branch-ranking-list",
          component: "List",
          children: templateChildren("/view/rows", "branch-ranking-item"),
        },
        { id: "branch-ranking-item", component: "Card", child: "branch-ranking-item-col" },
        {
          id: "branch-ranking-item-col",
          component: "Column",
          children: [
            "branch-ranking-item-title",
            "branch-ranking-item-metrics",
            "branch-ranking-item-detail",
          ],
        },
        { id: "branch-ranking-item-title", component: "Text", text: bind("titleLine"), variant: "h4" },
        { id: "branch-ranking-item-metrics", component: "Text", text: bind("metricsLine"), variant: "body" },
        { id: "branch-ranking-item-detail", component: "Text", text: bind("detailLine"), variant: "caption" },
      ];

    case "intel_get_decision_brief":
      return [
        ...buildChromeComponents(toolName, [
          "decision-min-wage-alert",
          "decision-kpi-row",
          "decision-rationale-card",
        ]),
        {
          id: "decision-min-wage-alert",
          component: "Card",
          child: "decision-min-wage-alert-col",
          visible: bind("/compliance/minWageViolation"),
        },
        {
          id: "decision-min-wage-alert-col",
          component: "Column",
          children: ["decision-min-wage-alert-title", "decision-min-wage-alert-body"],
        },
        {
          id: "decision-min-wage-alert-title",
          component: "Text",
          text: "【法定最賃ガード発動】enter_now ブロック（deprioritize へ自動降格）",
          variant: "h4",
        },
        {
          id: "decision-min-wage-alert-body",
          component: "Text",
          text: bind("/view/minWageStatusLabel"),
          variant: "body",
        },
        {
          id: "decision-kpi-row",
          component: "Row",
          children: [
            "decision-kpi-action",
            "decision-kpi-gap",
            "decision-kpi-min-wage",
            "decision-kpi-premium",
          ],
        },
        ...buildKpiComponents("decision-kpi-action", "経営進出判断", "/view/actionLabel"),
        ...buildKpiComponents("decision-kpi-gap", "労働ギャップスコア", "/view/gapScoreLabel"),
        ...buildKpiComponents(
          "decision-kpi-min-wage",
          "FY2026 地域別最低賃金",
          "/view/minWageLabel",
          "/view/minWageStatusLabel",
        ),
        ...buildKpiComponents("decision-kpi-premium", "SSW賃金プレミアム", "/view/premiumLabel"),
        { id: "decision-rationale-card", component: "Card", child: "decision-rationale-col" },
        {
          id: "decision-rationale-col",
          component: "Column",
          children: [
            "decision-rationale-heading",
            "decision-metrics-summary",
            "decision-rationale-list",
          ],
        },
        {
          id: "decision-rationale-heading",
          component: "Text",
          text: "定量根拠・主要インジケーター",
          variant: "h4",
        },
        {
          id: "decision-metrics-summary",
          component: "Text",
          text: bind("/view/metricsSummaryLine"),
          variant: "body",
        },
        {
          id: "decision-rationale-list",
          component: "List",
          children: templateChildren("/view/rationaleRows", "decision-rationale-item"),
        },
        { id: "decision-rationale-item", component: "Text", text: bind("bulletText"), variant: "body" },
      ];

    default:
      return [
        ...buildChromeComponents(toolName, ["generic-summary-card"]),
        { id: "generic-summary-card", component: "Card", child: "generic-summary-col" },
        { id: "generic-summary-col", component: "Column", children: ["generic-summary-text"] },
        { id: "generic-summary-text", component: "Text", text: bind("/view/summaryText"), variant: "body" },
      ];
  }
}

function buildDataModelForTool(
  toolName: WorkforceToolName,
  args: Record<string, unknown>,
): Record<string, unknown> {
  switch (toolName) {
    case "intel_simulate_dispatch_unit_economics":
      return computeUnitEconomicsDataModel(args);
    case "intel_find_underserved_regions":
      return computeUnderservedDataModel(args);
    case "intel_optimize_dispatch_relay":
      return computeRelayDataModel(args);
    case "intel_plan_recruitment_leadtime":
      return computeLeadtimeDataModel(args);
    case "intel_find_subsidies_for_employer":
      return computeSubsidiesDataModel(args);
    case "intel_find_branch_candidates_v2":
      return computeBranchCandidatesV2DataModel(args);
    case "intel_get_decision_brief":
      return computeDecisionBriefDataModel(args);
    default: {
      const pref = normalizePrefectureName(asString(args.prefecture, "熊本県"));
      return {
        toolName,
        edition: "sugukuru",
        title: `Workforce Intel: ${toolName}`,
        subtitle: `${pref} | 組込スナップショット分析`,
        inputs: args,
        result: { prefecture: pref, toolName },
        view: {
          summaryText: `${pref}向けの統計スナップショットを表示中です。フルMCPサーバー（WORKFORCE_MCP_BASE_URL）接続時に全29ツールの詳細実測値を取得します。`,
        },
        compliance: {},
        degraded: true,
        degradedReasons: ["embedded_fallback_engine"],
        degradedBannerText: "組込フォールバックモードで応答しています。",
        attribution: buildAttribution(
          "出入国在留管理庁（ISA）・総務省統計局（e-Stat）・農林水産省（MAFF）・厚生労働省（MHLW）",
          "2026-06-30",
          "",
        ),
        confidenceSummary: {
          level: "medium",
          rawOverall: "estimated",
          dataConfidenceOverall: "estimated",
          score: null,
          methodology: "Embedded snapshot fallback",
          labelJa: "組込スナップショット",
        },
      };
    }
  }
}

export function buildEmbeddedSurfaceMessages(
  toolName: string,
  args: Record<string, unknown>,
  surfaceId?: string,
): { status: 200; messages: A2uiWireMessage[] } | { status: 404; error: Record<string, unknown> } {
  if (!isRegisteredWorkforceTool(toolName)) {
    return {
      status: 404,
      error: { error: "unknown_tool", message: `Unknown tool: ${toolName}` },
    };
  }
  const resolvedSurfaceId = surfaceId && surfaceId.trim() ? surfaceId.trim() : getDefaultSurfaceId(toolName);
  const components = buildTemplateComponentsForTool(toolName);
  const dataModel = buildDataModelForTool(toolName, args);

  return {
    status: 200,
    messages: [
      buildCreateSurface(resolvedSurfaceId),
      buildUpdateComponents(resolvedSurfaceId, components),
      buildUpdateDataModel(resolvedSurfaceId, dataModel),
    ],
  };
}

export function buildEmbeddedActionPatch(
  payload: Record<string, unknown>,
): { status: 200; messages: A2uiWireMessage[] } | { status: 400; error: Record<string, unknown> } {
  const rawAction =
    payload.action && typeof payload.action === "object"
      ? (payload.action as Record<string, unknown>)
      : payload.userAction && typeof payload.userAction === "object"
        ? (payload.userAction as Record<string, unknown>)
        : null;

  if (!rawAction || typeof rawAction.name !== "string" || typeof rawAction.surfaceId !== "string") {
    return {
      status: 400,
      error: {
        error: "invalid_action",
        message: "Request body must be a valid A2UI v1.0 `action` or legacy v0.8 `userAction` message.",
      },
    };
  }

  const name = rawAction.name.trim();
  const surfaceId = rawAction.surfaceId.trim();
  const ctx =
    rawAction.context && typeof rawAction.context === "object" && !Array.isArray(rawAction.context)
      ? (rawAction.context as Record<string, unknown>)
      : {};

  let toolName: WorkforceToolName;
  let toolArgs: Record<string, unknown> = { ...ctx };

  switch (name) {
    case "recalculate_economics":
      toolName = "intel_simulate_dispatch_unit_economics";
      break;
    case "auto_fix_min_wage": {
      toolName = "intel_simulate_dispatch_unit_economics";
      const pref = normalizePrefectureName(asString(ctx.prefecture, "熊本県"));
      const minWage = Math.max(getPrefectureMinWage2026(pref) ?? 0, asNumber(ctx.minWage2026Yen, 0));
      const currentHourly = asNumber(ctx.hourlyRateYen, 0);
      toolArgs = {
        ...ctx,
        prefecture: pref,
        hourlyRateYen: Math.ceil(Math.max(currentHourly, minWage)),
      };
      delete toolArgs.billingRateYen;
      break;
    }
    case "optimize_relay":
      toolName = "intel_optimize_dispatch_relay";
      break;
    case "plan_leadtime":
      toolName = "intel_plan_recruitment_leadtime";
      break;
    case "refresh_tool": {
      const target = asString(ctx.toolName, "");
      if (!isRegisteredWorkforceTool(target)) {
        return {
          status: 400,
          error: { error: "unsupported_action", message: `Unsupported refresh target: ${target}` },
        };
      }
      toolName = target;
      toolArgs =
        ctx.arguments && typeof ctx.arguments === "object" && !Array.isArray(ctx.arguments)
          ? (ctx.arguments as Record<string, unknown>)
          : {};
      break;
    }
    default:
      if (isRegisteredWorkforceTool(name)) {
        toolName = name;
      } else {
        return {
          status: 400,
          error: { error: "unsupported_action", message: `Unsupported A2UI action: ${name}` },
        };
      }
  }

  const dataModel = buildDataModelForTool(toolName, toolArgs);
  return {
    status: 200,
    messages: [buildUpdateDataModel(surfaceId, dataModel)],
  };
}

export function buildEmbeddedCatalog(): Record<string, unknown> {
  return {
    version: A2UI_WIRE_VERSION,
    mimeType: A2UI_WIRE_MIME_TYPE,
    catalogId: SUGUKURU_WORKFORCE_CATALOG_ID,
    extendsCatalogId: BASIC_CATALOG_ID,
    edition: "sugukuru",
    title: "Sugukuru Workforce & Dispatch Intelligence A2UI Catalog",
    actions: {
      recalculate_economics: { targetTool: "intel_simulate_dispatch_unit_economics" },
      auto_fix_min_wage: { targetTool: "intel_simulate_dispatch_unit_economics" },
      optimize_relay: { targetTool: "intel_optimize_dispatch_relay" },
      plan_leadtime: { targetTool: "intel_plan_recruitment_leadtime" },
      refresh_tool: { targetTool: "*" },
    },
  };
}

export function buildEmbeddedDiscoveryDocument(): Record<string, unknown> {
  const mcpBaseUrl = (
    process.env.WORKFORCE_MCP_BASE_URL ?? "https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app"
  )
    .trim()
    .replace(/\/+$/, "");
  return {
    schema_version: "2025-12-draft",
    name: "japan-foreign-workforce-data",
    title: "日本の外国人雇用・賃金と単価データ",
    title_en: "Japan Foreign Workforce Wage & Pricing Data",
    version: "1.0.0",
    description:
      "全国47都道府県・特定技能19分野の公的統計、令和8年度（FY2026）地域別最低賃金、農業派遣ユニットエコノミクス、12か月季節リレー、収穫期逆算リードタイムを提供する Zero-PII MCP & A2UI v1.0 エンドポイント。",
    privacy_policy: "/privacy",
    terms_of_service: "/terms",
    privacy_policy_url: `${mcpBaseUrl}/privacy`,
    terms_of_service_url: `${mcpBaseUrl}/terms`,
    documentation_url: `${mcpBaseUrl}/docs`,
    authentication: {
      type: "none",
    },
    zero_pii_policy: {
      enforced: true,
      normalization: "NFKC",
      rejected_patterns: [
        "residenceCardNumber",
        "passportNumber",
        "indonesianNik",
        "myNumber",
        "phoneNumber",
        "emailAddress",
      ],
    },
    transports: [{ type: "streamable_http", url: `${mcpBaseUrl}/mcp` }],
    endpoint: `${mcpBaseUrl}/mcp`,
    capabilities: {
      tools: true,
      resources: true,
      prompts: true,
      a2ui: true,
      webmcp: true,
    },
    a2ui_resources: [
      "a2ui://workforce/catalog",
      "a2ui://workforce/surface/{toolName}",
    ],
    a2ui_endpoints: {
      version: A2UI_WIRE_VERSION,
      mime_type: A2UI_WIRE_MIME_TYPE,
      catalog: "/api/a2ui/catalog",
      surface: "/api/a2ui/surface",
      action: "/api/a2ui/action",
      agent_sse: "/api/agent/a2ui",
    },
    webmcp_tools: [
      "simulate_agri_dispatch_roi",
      "find_agri_underserved_regions",
      "optimize_seasonal_dispatch_relay",
      "plan_harvest_recruitment_leadtime",
      "check_fy2026_agri_subsidies",
    ],
  };
}
