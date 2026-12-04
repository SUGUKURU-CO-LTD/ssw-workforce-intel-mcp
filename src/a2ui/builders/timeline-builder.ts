/**
 * Archetype 2: Reverse-Schedule Leadtime Gantt, Demand Forecasts & Growth Timelines
 * - `intel_plan_recruitment_leadtime`
 * - `intel_forecast_ssw_demand`
 * - `intel_get_industry_growth`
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
  templateChildren,
  type WorkforceToolName,
} from "./common.js";

function buildLeadtimeComponents(edition: McpEdition): A2uiComponent[] {
  const domainCatalogId = getWorkforceCatalogId(edition);
  const chrome = buildSurfaceChrome({
    toolName: "intel_plan_recruitment_leadtime",
    edition,
    bodyIds: [
      "leadtime-kpi-row",
      "leadtime-statutory-badges-card",
      "leadtime-gantt-card",
      "leadtime-lpk-capacity-card",
      "leadtime-replan-btn",
    ],
  });

  return [
    ...chrome,
    {
      id: "leadtime-kpi-row",
      component: "Row",
      children: [
        "leadtime-kpi-target-date",
        "leadtime-kpi-recommended-track",
        "leadtime-kpi-capacity",
      ],
    },
    ...buildKpiCardComponents(
      "leadtime-kpi-target-date",
      "希望稼働開始日",
      "/result/targetStartDate",
      "/view/requestSummary",
    ),
    ...buildKpiCardComponents(
      "leadtime-kpi-recommended-track",
      "推奨調達トラック",
      "/view/recommendedTrackLabel",
    ),
    ...buildKpiCardComponents(
      "leadtime-kpi-capacity",
      "年間コホート供給枠",
      "/view/lpkCapacityLabel",
      "/view/lpkSufficiencyLabel",
    ),
    // Mandatory Statutory Badges for domestic_transfer & internal_relay
    {
      id: "leadtime-statutory-badges-card",
      component: "Card",
      child: "leadtime-statutory-badges-col",
      "@catalogId": domainCatalogId,
      "@metadata": {
        domainComponent: "ComplianceGuardBanner",
        variant: "statutory",
        nonRemovable: true,
        statutoryBasis:
          "在留資格変更許可前就労禁止（domestic_transfer）および開始後14日以内dispatch_change随時届出（internal_relay）",
      },
    },
    {
      id: "leadtime-statutory-badges-col",
      component: "Column",
      children: [
        "leadtime-statutory-heading",
        "leadtime-badge-domestic-transfer",
        "leadtime-badge-internal-relay",
      ],
    },
    {
      id: "leadtime-statutory-heading",
      component: "Text",
      text: "トラック別 法定コンプライアンス要件",
      variant: "h4",
    },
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
    // Leadtime Gantt Track Cards (unprefixed `path` in ChildList template)
    {
      id: "leadtime-gantt-card",
      component: "Card",
      child: "leadtime-gantt-col",
      "@catalogId": domainCatalogId,
      "@metadata": {
        domainComponent: "LeadtimeGantt",
      },
    },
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
    {
      id: "leadtime-track-card",
      component: "Card",
      child: "leadtime-track-col",
    },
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
    {
      id: "leadtime-track-title",
      component: "Text",
      text: bind("trackTitle"),
      variant: "h4",
    },
    {
      id: "leadtime-track-summary",
      component: "Text",
      text: bind("scheduleSummary"),
      variant: "body",
    },
    {
      id: "leadtime-track-badge",
      component: "Text",
      text: bind("complianceBadge"),
      variant: "caption",
    },
    {
      id: "leadtime-track-milestones",
      component: "Text",
      text: bind("milestonesSummary"),
      variant: "caption",
    },
    // LPK Capacity Status Card
    {
      id: "leadtime-lpk-capacity-card",
      component: "Card",
      child: "leadtime-lpk-capacity-col",
    },
    {
      id: "leadtime-lpk-capacity-col",
      component: "Column",
      children: ["leadtime-lpk-capacity-heading", "leadtime-lpk-capacity-note"],
    },
    {
      id: "leadtime-lpk-capacity-heading",
      component: "Text",
      text: "海外教育訓練コホート供給枠ステータス",
      variant: "h4",
    },
    {
      id: "leadtime-lpk-capacity-note",
      component: "Text",
      text: bind("/result/lpkCapacityStatus/note"),
      variant: "body",
    },
    {
      id: "leadtime-replan-btn",
      component: "Button",
      child: "leadtime-replan-btn-label",
      variant: "primary",
      action: {
        event: {
          name: "plan_leadtime",
          context: {
            targetStartDate: bind("/inputs/targetStartDate"),
            currentDate: bind("/inputs/currentDate"),
            prefecture: bind("/inputs/prefecture"),
            requestedCount: bind("/inputs/requestedCount"),
            track: bind("/inputs/track"),
            entryJapaneseLevel: bind("/inputs/entryJapaneseLevel"),
            asatPassed: bind("/inputs/asatPassed"),
          },
        },
      },
    },
    {
      id: "leadtime-replan-btn-label",
      component: "Text",
      text: "リードタイムを再逆算",
    },
  ];
}

function buildForecastComponents(edition: McpEdition): A2uiComponent[] {
  const chrome = buildSurfaceChrome({
    toolName: "intel_forecast_ssw_demand",
    edition,
    bodyIds: ["forecast-kpi-row", "forecast-points-card", "forecast-methodology-card"],
  });

  return [
    ...chrome,
    {
      id: "forecast-kpi-row",
      component: "Row",
      children: ["forecast-kpi-industry", "forecast-kpi-months", "forecast-kpi-confidence"],
    },
    ...buildKpiCardComponents("forecast-kpi-industry", "対象分野", "/result/industry"),
    ...buildKpiCardComponents("forecast-kpi-months", "実測比較間隔", "/view/monthsBetweenLabel"),
    ...buildKpiCardComponents("forecast-kpi-confidence", "予測確度", "/view/confidenceLevelLabel"),
    {
      id: "forecast-points-card",
      component: "Card",
      child: "forecast-points-col",
    },
    {
      id: "forecast-points-col",
      component: "Column",
      children: ["forecast-points-heading", "forecast-points-list"],
    },
    {
      id: "forecast-points-heading",
      component: "Text",
      text: "6か月 / 12か月 / 24か月先 SSW需要予測（受入枠ロジスティック減衰）",
      variant: "h4",
    },
    {
      id: "forecast-points-list",
      component: "List",
      children: templateChildren("/view/forecastRows", "forecast-point-item"),
    },
    {
      id: "forecast-point-item",
      component: "Text",
      text: bind("summaryLine"),
      variant: "body",
    },
    {
      id: "forecast-methodology-card",
      component: "Card",
      child: "forecast-methodology-col",
    },
    {
      id: "forecast-methodology-col",
      component: "Column",
      children: ["forecast-methodology-text", "forecast-assumptions-list"],
    },
    {
      id: "forecast-methodology-text",
      component: "Text",
      text: bind("/result/methodology"),
      variant: "body",
    },
    {
      id: "forecast-assumptions-list",
      component: "List",
      children: templateChildren("/result/assumptions", "forecast-assumption-item"),
    },
    {
      id: "forecast-assumption-item",
      component: "Text",
      text: bind("."),
      variant: "caption",
    },
  ];
}

function buildGrowthComponents(edition: McpEdition): A2uiComponent[] {
  const chrome = buildSurfaceChrome({
    toolName: "intel_get_industry_growth",
    edition,
    bodyIds: ["growth-kpi-row", "growth-series-card"],
  });

  return [
    ...chrome,
    {
      id: "growth-kpi-row",
      component: "Row",
      children: ["growth-kpi-industry", "growth-kpi-cagr", "growth-kpi-years"],
    },
    ...buildKpiCardComponents("growth-kpi-industry", "対象分野・地域", "/view/scopeLabel"),
    ...buildKpiCardComponents("growth-kpi-cagr", "年平均成長率 (CAGR)", "/view/cagrLabel"),
    ...buildKpiCardComponents("growth-kpi-years", "実測データ年数", "/view/yearsLabel"),
    {
      id: "growth-series-card",
      component: "Card",
      child: "growth-series-col",
    },
    {
      id: "growth-series-col",
      component: "Column",
      children: ["growth-series-heading", "growth-series-list"],
    },
    {
      id: "growth-series-heading",
      component: "Text",
      text: "年次 SSW在留者数・前年比成長率トレンド",
      variant: "h4",
    },
    {
      id: "growth-series-list",
      component: "List",
      children: templateChildren("/view/growthRows", "growth-row-item"),
    },
    {
      id: "growth-row-item",
      component: "Text",
      text: bind("summaryLine"),
      variant: "body",
    },
  ];
}

function getTrackDisplayName(track: string, edition: McpEdition): string {
  switch (track) {
    case "lombok_lpk":
      return edition === "public"
        ? "海外教育訓練機関（LPK等）育成トラック (165〜245日)"
        : "ロンボクLPK 新規海外育成トラック (165〜245日)";
    case "domestic_transfer":
      return "国内転職・在留資格変更トラック (75〜95日)";
    case "internal_relay":
      return "社内リレー配置トラック (7〜14日)";
    default:
      return track;
  }
}

function getTrackComplianceBadge(track: string): string {
  switch (track) {
    case "domestic_transfer":
      return "【許可前就労不可】在留資格変更許可申請の審査中は新派遣先での就労禁止（work prohibited until ISA approval）";
    case "internal_relay":
      return "【事後14日以内届出必須】稼働開始日（startDate）から14日以内に管轄入管局へ dispatch_change 随時届出を提出";
    case "lombok_lpk":
      return "【事前要件】農業特定技能協議会事前加入・KP2MI/SISKOP2MI送出承認・COE取得が必須";
    default:
      return "法定在留・派遣要件を確認してください";
  }
}

export const timelineBuilder: ArchetypeBuilder = {
  tools: [
    "intel_plan_recruitment_leadtime",
    "intel_forecast_ssw_demand",
    "intel_get_industry_growth",
  ],

  buildTemplate(toolName: WorkforceToolName, edition: McpEdition, surfaceId: string) {
    let components: A2uiComponent[];
    switch (toolName) {
      case "intel_plan_recruitment_leadtime":
        components = buildLeadtimeComponents(edition);
        break;
      case "intel_forecast_ssw_demand":
        components = buildForecastComponents(edition);
        break;
      default:
        components = buildGrowthComponents(edition);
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
    if (toolName === "intel_plan_recruitment_leadtime") {
      const tracks = asArray<Record<string, unknown>>(structuredContent.tracks);
      const recommendedTrack =
        typeof structuredContent.recommendedTrack === "string"
          ? structuredContent.recommendedTrack
          : null;
      const lpkStatus =
        structuredContent.lpkCapacityStatus &&
        typeof structuredContent.lpkCapacityStatus === "object"
          ? (structuredContent.lpkCapacityStatus as Record<string, unknown>)
          : {};

      const trackRows = tracks.map((t) => {
        const trackId = asString(t.track);
        const feasible = asBoolean(t.feasible, false);
        const milestones = asArray<Record<string, unknown>>(t.milestones);
        return {
          ...t,
          trackTitle: `${getTrackDisplayName(trackId, edition)} [${feasible ? "間に合う" : "期限超過"}]`,
          scheduleSummary: `総リードタイム ${asNumber(t.totalLeadDays)}日 / 残余 ${asNumber(t.availableDaysUntilTarget)}日 / 着手期限 ${asString(t.latestStartBy)} / 管轄 ${asString(t.bureauJurisdiction)} (審査${asNumber(t.isaReviewDays)}日)`,
          complianceBadge: getTrackComplianceBadge(trackId),
          milestonesSummary: milestones
            .map(
              (m) =>
                `${asString(m.step)}: ${asString(m.startDate)}〜${asString(m.endDate)} (${asNumber(m.durationDays)}日)`,
            )
            .join(" → "),
        };
      });

      const dataModel = buildBaseDataModel({
        toolName,
        edition,
        title: "採用・在留申請リードタイム逆算プランナー",
        subtitle: `${asString(structuredContent.prefecture, asString(args.prefecture))} / 希望開始日 ${asString(structuredContent.targetStartDate, asString(args.targetStartDate))} / 要請 ${asNumber(structuredContent.requestedCount, asNumber(args.requestedCount, 1))}名`,
        args,
        structuredContent,
        view: {
          requestSummary: `${asString(structuredContent.prefecture)} / ${formatCount(asNumber(structuredContent.requestedCount, 1))}`,
          recommendedTrackLabel: recommendedTrack
            ? getTrackDisplayName(recommendedTrack, edition)
            : "期限内適合トラックなし（開始日調整要）",
          lpkCapacityLabel: formatCount(asNumber(lpkStatus.availableAnnualCapacity, 0), "名/年"),
          lpkSufficiencyLabel: asBoolean(lpkStatus.sufficientForRequest, false)
            ? "供給枠内"
            : "供給枠超過（複数チャネル併用要）",
          trackRows,
        },
        compliance: {
          domesticTransferProhibitionBadge: getTrackComplianceBadge("domestic_transfer"),
          internalRelayDispatchChangeBadge: getTrackComplianceBadge("internal_relay"),
          recommendedTrack,
        },
      });
      return [buildUpdateDataModelMessage(surfaceId, dataModel, edition)];
    }

    if (toolName === "intel_forecast_ssw_demand") {
      const forecasts = asArray<Record<string, unknown>>(structuredContent.forecasts);
      const monthsUsed =
        typeof structuredContent.monthsBetweenUsed === "number"
          ? structuredContent.monthsBetweenUsed
          : null;

      const dataModel = buildBaseDataModel({
        toolName,
        edition,
        title: "特定技能 需要予測（ロジスティック減衰モデル）",
        subtitle: `${asString(structuredContent.industry, asString(args.industry))} / ${asString(structuredContent.prefecture, "全国")} — 6m / 12m / 24m 予測`,
        args,
        structuredContent,
        view: {
          monthsBetweenLabel: monthsUsed !== null ? `${monthsUsed}か月実測差分` : "履歴不足（縮退）",
          confidenceLevelLabel: asString(structuredContent.confidenceLevel, "low"),
          forecastRows: forecasts.map((pt) => {
            const ci =
              pt.confidenceInterval && typeof pt.confidenceInterval === "object"
                ? (pt.confidenceInterval as Record<string, unknown>)
                : {};
            return {
              ...pt,
              summaryLine: `[${asString(pt.horizon)} / ${asString(pt.targetDate)}] 予測在留者 ${formatCount(asNumber(pt.predictedResidents))} (95%区間: ${formatCount(asNumber(ci.lower))}〜${formatCount(asNumber(ci.upper))}) / 枠消化率 ${formatPercent(asNumber(pt.predictedQuotaUtilization))} / 予測ギャップ ${formatCount(asNumber(pt.predictedGap))}`,
            };
          }),
        },
      });
      return [buildUpdateDataModelMessage(surfaceId, dataModel, edition)];
    }

    // intel_get_industry_growth
    const rows = asArray<Record<string, unknown>>(structuredContent.rows);
    const cagr = typeof structuredContent.cagr === "number" ? structuredContent.cagr : null;
    const availableYears = asArray<number>(structuredContent.availableYears);

    const dataModel = buildBaseDataModel({
      toolName,
      edition,
      title: "業界別成長トレンド・CAGR",
      subtitle: `${asString(structuredContent.industry, asString(args.industry))} / ${asString(structuredContent.prefecture, "全国")}`,
      args,
      structuredContent,
      view: {
        scopeLabel: `${asString(structuredContent.industry)}（${asString(structuredContent.prefecture, "全国")}）`,
        cagrLabel: cagr !== null ? formatPercent(cagr) : "算出不可（2年未満）",
        yearsLabel:
          availableYears.length > 0
            ? `${availableYears.length}年分 (${availableYears.join(", ")})`
            : `${rows.length}件`,
        growthRows: rows.map((r) => ({
          ...r,
          summaryLine: `${asNumber(r.year)}年: ${formatCount(asNumber(r.sswCount))}（前年比: ${typeof r.yoyGrowthRate === "number" ? formatPercent(r.yoyGrowthRate) : "初年度/比較なし"}）`,
        })),
      },
    });
    return [buildUpdateDataModelMessage(surfaceId, dataModel, edition)];
  },
};
