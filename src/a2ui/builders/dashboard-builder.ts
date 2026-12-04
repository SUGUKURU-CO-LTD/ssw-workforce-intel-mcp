/**
 * Archetype 4: Composite Regional, Decision Brief & Supply Dashboards
 * - `intel_get_regional_dashboard`
 * - `intel_get_decision_brief`
 * - `intel_get_indonesian_supply`
 * - `intel_get_sending_org_capacity`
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
  formatCount,
  formatPercent,
  formatYen,
  templateChildren,
  type WorkforceToolName,
} from "./common.js";

function buildRegionalDashboardComponents(edition: McpEdition): A2uiComponent[] {
  const chrome = buildSurfaceChrome({
    toolName: "intel_get_regional_dashboard",
    edition,
    bodyIds: ["reg-kpi-row-1", "reg-kpi-row-2", "reg-ssw-list-card"],
  });

  return [
    ...chrome,
    {
      id: "reg-kpi-row-1",
      component: "Row",
      children: ["reg-kpi-ssw", "reg-kpi-agri-workers", "reg-kpi-aging"],
    },
    ...buildKpiCardComponents("reg-kpi-ssw", "SSW在留者数", "/view/sswTotalLabel"),
    ...buildKpiCardComponents(
      "reg-kpi-agri-workers",
      "基幹的農業従事者（2025年センサス）",
      "/view/agriWorkersLabel",
      "/view/avgAgeLabel",
    ),
    ...buildKpiCardComponents(
      "reg-kpi-aging",
      "65歳以上比率 / ギャップスコア",
      "/view/agingRateLabel",
      "/view/gapScoreLabel",
    ),
    {
      id: "reg-kpi-row-2",
      component: "Row",
      children: ["reg-kpi-wage", "reg-kpi-jobs", "reg-kpi-orgs"],
    },
    ...buildKpiCardComponents(
      "reg-kpi-wage",
      "農業平均月給",
      "/view/wageLabel",
      "/result/wage/source",
    ),
    ...buildKpiCardComponents(
      "reg-kpi-jobs",
      "有効求人倍率",
      "/view/jobRatioLabel",
      "/result/jobOpenings/source",
    ),
    ...buildKpiCardComponents("reg-kpi-orgs", "登録支援機関数", "/view/supportOrgsLabel"),
    {
      id: "reg-ssw-list-card",
      component: "Card",
      child: "reg-ssw-list-col",
    },
    {
      id: "reg-ssw-list-col",
      component: "Column",
      children: ["reg-ssw-list-heading", "reg-ssw-list"],
    },
    {
      id: "reg-ssw-list-heading",
      component: "Text",
      text: "分野別 SSW在留者内訳",
      variant: "h4",
    },
    {
      id: "reg-ssw-list",
      component: "List",
      children: templateChildren("/view/sswIndustryRows", "reg-ssw-item"),
    },
    {
      id: "reg-ssw-item",
      component: "Text",
      text: bind("summaryLine"),
      variant: "body",
    },
  ];
}

function buildDecisionBriefComponents(edition: McpEdition): A2uiComponent[] {
  const domainCatalogId = getWorkforceCatalogId(edition);
  const chrome = buildSurfaceChrome({
    toolName: "intel_get_decision_brief",
    edition,
    bodyIds: [
      "brief-min-wage-guard",
      "brief-verdict-card",
      "brief-kpi-row",
      "brief-rationale-card",
    ],
  });

  return [
    ...chrome,
    {
      id: "brief-min-wage-guard",
      component: "Card",
      child: "brief-min-wage-guard-text",
      visible: bind("/compliance/minWageViolation"),
      "@catalogId": domainCatalogId,
      "@metadata": {
        domainComponent: "ComplianceGuardBanner",
        variant: "error",
        statutoryBasis: "FY2026最低賃金違反ガード（enter_now自動抑止）",
      },
    },
    {
      id: "brief-min-wage-guard-text",
      component: "Text",
      text: "【FY2026最賃違反ガード発動】令和7年SSW賃金が令和8年度地域別最低賃金月額を下回るため、enter_now 推奨を自動抑止しています。",
      variant: "body",
    },
    {
      id: "brief-verdict-card",
      component: "Card",
      child: "brief-verdict-col",
    },
    {
      id: "brief-verdict-col",
      component: "Column",
      children: ["brief-verdict-label", "brief-verdict-action"],
    },
    {
      id: "brief-verdict-label",
      component: "Text",
      text: "総合進出判定",
      variant: "caption",
    },
    {
      id: "brief-verdict-action",
      component: "Text",
      text: bind("/view/actionBadge"),
      variant: "h2",
    },
    {
      id: "brief-kpi-row",
      component: "Row",
      children: ["brief-kpi-ssw", "brief-kpi-gap", "brief-kpi-output", "brief-kpi-premium"],
    },
    ...buildKpiCardComponents("brief-kpi-ssw", "SSW在留者数", "/view/sswCountLabel"),
    ...buildKpiCardComponents("brief-kpi-gap", "空白地域スコア", "/view/gapScoreLabel"),
    ...buildKpiCardComponents(
      "brief-kpi-output",
      "SSW1人あたり農業産出額",
      "/view/outputPerSswLabel",
    ),
    ...buildKpiCardComponents(
      "brief-kpi-premium",
      "FY2026最賃プレミアム",
      "/view/premiumRateLabel",
      "/view/minWageLabel",
    ),
    {
      id: "brief-rationale-card",
      component: "Card",
      child: "brief-rationale-col",
    },
    {
      id: "brief-rationale-col",
      component: "Column",
      children: ["brief-rationale-heading", "brief-rationale-list"],
    },
    {
      id: "brief-rationale-heading",
      component: "Text",
      text: "判定根拠",
      variant: "h4",
    },
    {
      id: "brief-rationale-list",
      component: "List",
      children: templateChildren("/result/recommendation/rationale", "brief-rationale-item"),
    },
    {
      id: "brief-rationale-item",
      component: "Text",
      text: bind("."),
      variant: "body",
    },
  ];
}

function buildIndonesianSupplyComponents(edition: McpEdition): A2uiComponent[] {
  const chrome = buildSurfaceChrome({
    toolName: "intel_get_indonesian_supply",
    edition,
    bodyIds: ["id-kpi-row", "id-exams-card", "id-industries-card"],
  });

  return [
    ...chrome,
    {
      id: "id-kpi-row",
      component: "Row",
      children: ["id-kpi-total", "id-kpi-share", "id-kpi-cagr"],
    },
    ...buildKpiCardComponents("id-kpi-total", "インドネシア人SSW推計数", "/view/totalLabel"),
    ...buildKpiCardComponents("id-kpi-share", "ISA構成比 (2026-06)", "/view/shareLabel"),
    ...buildKpiCardComponents("id-kpi-cagr", "3年CAGR", "/view/cagrLabel"),
    {
      id: "id-exams-card",
      component: "Card",
      child: "id-exams-col",
    },
    {
      id: "id-exams-col",
      component: "Column",
      children: ["id-exams-heading", "id-exam-jft", "id-exam-asat1", "id-exam-asat2"],
    },
    {
      id: "id-exams-heading",
      component: "Text",
      text: "日本語・技能試験 合格実績（JFT-Basic / NCA ASAT）",
      variant: "h4",
    },
    {
      id: "id-exam-jft",
      component: "Text",
      text: bind("/view/jftLine"),
      variant: "body",
    },
    {
      id: "id-exam-asat1",
      component: "Text",
      text: bind("/view/asat1Line"),
      variant: "body",
    },
    {
      id: "id-exam-asat2",
      component: "Text",
      text: bind("/view/asat2Line"),
      variant: "caption",
    },
    {
      id: "id-industries-card",
      component: "Card",
      child: "id-industries-col",
    },
    {
      id: "id-industries-col",
      component: "Column",
      children: ["id-industries-heading", "id-industries-list"],
    },
    {
      id: "id-industries-heading",
      component: "Text",
      text: "分野別 インドネシア人SSW分布",
      variant: "h4",
    },
    {
      id: "id-industries-list",
      component: "List",
      children: templateChildren("/view/industryRows", "id-industry-item"),
    },
    {
      id: "id-industry-item",
      component: "Text",
      text: bind("summaryLine"),
      variant: "body",
    },
  ];
}

function buildSendingOrgCapacityComponents(edition: McpEdition): A2uiComponent[] {
  const chrome = buildSurfaceChrome({
    toolName: "intel_get_sending_org_capacity",
    edition,
    bodyIds: ["send-kpi-row", "send-channels-card", "send-industries-card"],
  });

  return [
    ...chrome,
    {
      id: "send-kpi-row",
      component: "Row",
      children: ["send-kpi-kp2mi", "send-kpi-contracted", "send-kpi-capacity"],
    },
    ...buildKpiCardComponents("send-kpi-kp2mi", "KP2MI認定機関数", "/view/kp2miTotalLabel"),
    ...buildKpiCardComponents("send-kpi-contracted", "提携・集計機関数", "/view/contractedOrgsLabel"),
    ...buildKpiCardComponents("send-kpi-capacity", "年間総送出キャパシティ", "/view/annualCapacityLabel"),
    {
      id: "send-channels-card",
      component: "Card",
      child: "send-channels-col",
    },
    {
      id: "send-channels-col",
      component: "Column",
      children: ["send-channels-heading", "send-channels-summary"],
    },
    {
      id: "send-channels-heading",
      component: "Text",
      text: "チャネル別コホート枠・リードタイム目安（Zero-PII 集計）",
      variant: "h4",
    },
    {
      id: "send-channels-summary",
      component: "Text",
      text: bind("/view/channelSummaryLine"),
      variant: "body",
    },
    {
      id: "send-industries-card",
      component: "Card",
      child: "send-industries-col",
    },
    {
      id: "send-industries-col",
      component: "Column",
      children: ["send-industries-heading", "send-industries-list"],
    },
    {
      id: "send-industries-heading",
      component: "Text",
      text: "分野別 送出機関・年間供給枠",
      variant: "h4",
    },
    {
      id: "send-industries-list",
      component: "List",
      children: templateChildren("/view/industryRows", "send-industry-item"),
    },
    {
      id: "send-industry-item",
      component: "Text",
      text: bind("summaryLine"),
      variant: "body",
    },
  ];
}

export const dashboardBuilder: ArchetypeBuilder = {
  tools: [
    "intel_get_regional_dashboard",
    "intel_get_decision_brief",
    "intel_get_indonesian_supply",
    "intel_get_sending_org_capacity",
  ],

  buildTemplate(toolName: WorkforceToolName, edition: McpEdition, surfaceId: string) {
    let components: A2uiComponent[];
    switch (toolName) {
      case "intel_get_regional_dashboard":
        components = buildRegionalDashboardComponents(edition);
        break;
      case "intel_get_decision_brief":
        components = buildDecisionBriefComponents(edition);
        break;
      case "intel_get_indonesian_supply":
        components = buildIndonesianSupplyComponents(edition);
        break;
      default:
        components = buildSendingOrgCapacityComponents(edition);
        break;
    }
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
    if (toolName === "intel_get_regional_dashboard") {
      const ssw = (structuredContent.ssw ?? {}) as Record<string, unknown>;
      const labor = (structuredContent.labor ?? {}) as Record<string, unknown>;
      const wage = (structuredContent.wage ?? {}) as Record<string, unknown>;
      const jobOpenings = (structuredContent.jobOpenings ?? {}) as Record<string, unknown>;
      const supportOrgs = (structuredContent.supportOrgs ?? {}) as Record<string, unknown>;
      const byIndustry = asArray<Record<string, unknown>>(ssw.byIndustry);

      const dataModel = buildBaseDataModel({
        toolName,
        edition,
        title: `${asString(structuredContent.prefecture, asString(args.prefecture))} 総合ダッシュボード`,
        subtitle: "SSW在留者 × 2025年農林業センサス × 賃金 × 有効求人 × 登録支援機関",
        args,
        structuredContent,
        view: {
          sswTotalLabel: formatCount(asNumber(ssw.total, 0)),
          agriWorkersLabel: formatCount(asNumber(labor.agriculturalWorkers, 0), "人"),
          avgAgeLabel:
            typeof labor.averageAgeCoreAgri === "number"
              ? `平均年齢 ${labor.averageAgeCoreAgri}歳`
              : "平均年齢未取得",
          agingRateLabel: formatPercent(asNumber(labor.agingRate, 0)),
          gapScoreLabel: `ギャップスコア ${asNumber(labor.gapScore, 0).toFixed(1)}`,
          wageLabel:
            typeof wage.agricultureMean === "number" ? formatYen(wage.agricultureMean) : "未取得",
          jobRatioLabel:
            typeof jobOpenings.ratio === "number" ? `${jobOpenings.ratio.toFixed(2)}倍` : "未取得",
          supportOrgsLabel: `${asNumber(supportOrgs.count, 0).toLocaleString("ja-JP")}機関`,
          sswIndustryRows: byIndustry.map((row) => ({
            ...row,
            summaryLine: `#${asNumber(row.rank)} ${asString(row.industry)}: ${formatCount(asNumber(row.count))}`,
          })),
        },
      });
      return [buildUpdateDataModelMessage(surfaceId, dataModel, edition)];
    }

    if (toolName === "intel_get_decision_brief") {
      const rec = (structuredContent.recommendation ?? {}) as Record<string, unknown>;
      const ind = (structuredContent.indicators ?? {}) as Record<string, unknown>;
      const action = asString(rec.action, "watch");
      const minWageViolation = asBoolean(ind.minWageViolation, false);
      const actionLabelMap: Record<string, string> = {
        enter_now: "ENTER NOW（即時進出推奨）",
        watch: "WATCH（経過観察・条件精査）",
        deprioritize: "DEPRIORITIZE（優先度低・慎重判断）",
      };

      const dataModel = buildBaseDataModel({
        toolName,
        edition,
        title: `経営意思決定ブリーフ: ${asString(structuredContent.prefecture)} × ${asString(structuredContent.industry)}`,
        subtitle: "FY2026最低賃金・令和7年SSW賃金・産出額・競合密度・枠消化率の統合判定",
        args,
        structuredContent,
        view: {
          actionBadge: actionLabelMap[action] ?? action,
          sswCountLabel: formatCount(asNumber(ind.sswCount, 0)),
          gapScoreLabel: typeof ind.gapScore === "number" ? ind.gapScore.toFixed(1) : "—",
          outputPerSswLabel:
            typeof ind.outputPerSswMillionYen === "number"
              ? `${ind.outputPerSswMillionYen.toLocaleString("ja-JP")}百万円`
              : "—",
          premiumRateLabel:
            typeof ind.premiumRate === "number" ? `${ind.premiumRate.toFixed(2)}倍` : "—",
          minWageLabel:
            typeof ind.minimumWageYen === "number"
              ? `FY2026最賃 ${ind.minimumWageYen}円/時`
              : "最賃未取得",
        },
        compliance: {
          minWageViolation,
          minimumWageYen: ind.minimumWageYen ?? null,
        },
      });
      return [buildUpdateDataModelMessage(surfaceId, dataModel, edition)];
    }

    if (toolName === "intel_get_indonesian_supply") {
      const growth = (structuredContent.growth ?? {}) as Record<string, unknown>;
      const tests = (structuredContent.testResults ?? {}) as Record<string, unknown>;
      const jft = (tests.jftBasic ?? {}) as Record<string, unknown>;
      const asat = (tests.sswAgriculture ?? {}) as Record<string, unknown>;
      const tier2 =
        tests.asatTier2Benchmark && typeof tests.asatTier2Benchmark === "object"
          ? (tests.asatTier2Benchmark as Record<string, unknown>)
          : null;
      const byIndustry = asArray<Record<string, unknown>>(structuredContent.byIndustry);

      const dataModel = buildBaseDataModel({
        toolName,
        edition,
        title: "インドネシア人特定技能 供給・試験実績ダッシュボード",
        subtitle: "ISA 2026-06構成比(25.2%)・JFT-Basic・全国農業会議所ASAT 1号/2号統計",
        args,
        structuredContent,
        view: {
          totalLabel: formatCount(asNumber(structuredContent.totalIndonesianSsw, 0)),
          shareLabel: formatPercent(asNumber(structuredContent.indonesiaShareApplied, 0.252)),
          cagrLabel:
            typeof growth.threeYearCagr === "number"
              ? formatPercent(growth.threeYearCagr)
              : "算出不可",
          jftLine: `JFT-Basic（国際交流基金）: 合格者 ${typeof jft.passers === "number" ? formatCount(jft.passers) : "—"} / 合格率 ${typeof jft.passRate === "number" ? formatPercent(jft.passRate) : "54.4%"} (基準日: ${asString(jft.asOf, "—")})`,
          asat1Line: `ASAT農業1号（全国農業会議所）: 合格者 ${typeof asat.passers === "number" ? formatCount(asat.passers) : "—"} / 合格率 ${typeof asat.passRate === "number" ? formatPercent(asat.passRate) : "90.1%"} (基準日: ${asString(asat.asOf, "—")})`,
          asat2Line: tier2
            ? `ASAT2号ベンチマーク: 合格率 ${formatPercent(asNumber(tier2.typicalPassRate2025))} (${asString(tier2.note)})`
            : "ASAT2号ベンチマーク情報なし",
          industryRows: byIndustry.slice(0, 19).map((r) => ({
            ...r,
            summaryLine: `${asString(r.industry)}: ${formatCount(asNumber(r.count))} (分野内比率 ${formatPercent(asNumber(r.shareInIndustry))})`,
          })),
        },
      });
      return [buildUpdateDataModelMessage(surfaceId, dataModel, edition)];
    }

    // intel_get_sending_org_capacity
    const byIndustry = asArray<Record<string, unknown>>(structuredContent.byIndustry);
    const channelSummary =
      structuredContent.channelSummary && typeof structuredContent.channelSummary === "object"
        ? (structuredContent.channelSummary as Record<string, unknown>)
        : {};
    const lpk = (channelSummary.lombok_lpk ?? {}) as Record<string, unknown>;
    const domestic = (channelSummary.domestic_transfer ?? {}) as Record<string, unknown>;
    const lpkLabel = edition === "public" ? "海外教育訓練機関（LPK等）" : "ロンボクLPK";

    const dataModel = buildBaseDataModel({
      toolName,
      edition,
      title: "インドネシア送出機関（KP2MI / SISKOP2MI）供給キャパシティ",
      subtitle: `${asString(structuredContent.agencyName, "KP2MI / SISKOP2MI")} — Zero-PII 集計キャパシティ`,
      args,
      structuredContent,
      view: {
        kp2miTotalLabel: `${asNumber(structuredContent.kp2miApprovedTotal, 0).toLocaleString("ja-JP")}機関`,
        contractedOrgsLabel: `${asNumber(structuredContent.totalContractedOrgs, 0).toLocaleString("ja-JP")}機関`,
        annualCapacityLabel: formatCount(asNumber(structuredContent.totalAnnualCapacity, 0), "名/年"),
        channelSummaryLine: `${lpkLabel}: 月間${asNumber(lpk.monthlyCohortSlots, 0)}名枠・年間${asNumber(lpk.annualCapacity, 0)}名（目安${asNumber(lpk.typicalLeadTimeDays, 180)}日） / 国内転職: 月間${asNumber(domestic.monthlyCohortSlots, 0)}名枠・年間${asNumber(domestic.annualCapacity, 0)}名（目安${asNumber(domestic.typicalLeadTimeDays, 85)}日）`,
        industryRows: byIndustry.map((r) => ({
          ...r,
          summaryLine: `${asString(r.industry)}: ${asNumber(r.orgs)}機関 / 年間供給枠 ${formatCount(asNumber(r.capacity))}`,
        })),
      },
    });
    return [buildUpdateDataModelMessage(surfaceId, dataModel, edition)];
  },
};
