/**
 * Archetype 3: Geographic Rankings, 47-Prefecture Cartogram & Branch Multi-Axis Scoring
 * - `intel_find_branch_candidates_v2`
 * - `intel_find_branch_candidates`
 * - `intel_find_underserved_regions`
 * - `intel_recommend_target_regions`
 * - `intel_compare_prefectures`
 * - `intel_compare_kyushu_prefectures`
 */

import type { McpEdition } from "../../core/index.js";
import { getWorkforceCatalogId, sanitizeValueForEdition } from "../catalog.js";
import type { A2uiComponent } from "../schema.js";
import {
  type ArchetypeBuilder,
  asArray,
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

const GEO_TITLES: Record<string, string> = {
  intel_find_branch_candidates_v2: "支部候補戦略スコア（v2 7軸 / v3 市町村投資軸）",
  intel_find_branch_candidates: "支部候補地域分析（v1 4指標モデル）",
  intel_find_underserved_regions: "空白地域分析（労働ギャップ × 支援機関密度）",
  intel_recommend_target_regions: "進出推奨地域ランキング",
  intel_compare_prefectures: "都道府県比較ランキング",
  intel_compare_kyushu_prefectures: "九州7県 8指標総合比較",
};

function isBranchTool(toolName: WorkforceToolName): boolean {
  return (
    toolName === "intel_find_branch_candidates_v2" || toolName === "intel_find_branch_candidates"
  );
}

function buildGeoRankingComponents(
  toolName: WorkforceToolName,
  edition: McpEdition,
): A2uiComponent[] {
  const domainCatalogId = getWorkforceCatalogId(edition);
  const showRadar = isBranchTool(toolName);
  const bodyIds = showRadar
    ? ["geo-kpi-row", "geo-top-radar-card", "geo-ranking-card"]
    : ["geo-kpi-row", "geo-ranking-card"];

  const chrome = buildSurfaceChrome({ toolName, edition, bodyIds });

  const components: A2uiComponent[] = [
    ...chrome,
    {
      id: "geo-kpi-row",
      component: "Row",
      children: ["geo-kpi-top-pref", "geo-kpi-top-score", "geo-kpi-count"],
    },
    ...buildKpiCardComponents(
      "geo-kpi-top-pref",
      "最上位都道府県",
      "/view/topPrefecture",
      "/view/topPriorityLabel",
    ),
    ...buildKpiCardComponents("geo-kpi-top-score", "トップスコア / 指標", "/view/topMetricLabel"),
    ...buildKpiCardComponents("geo-kpi-count", "対象地域数", "/view/totalRowsLabel"),
  ];

  if (showRadar) {
    components.push(
      {
        id: "geo-top-radar-card",
        component: "Card",
        child: "geo-top-radar-col",
        "@catalogId": domainCatalogId,
        "@metadata": {
          domainComponent: "BranchAxisRadar",
        },
      },
      {
        id: "geo-top-radar-col",
        component: "Column",
        children: ["geo-top-radar-heading", "geo-top-radar-axes"],
      },
      {
        id: "geo-top-radar-heading",
        component: "Text",
        text: "最上位候補 軸別スコア内訳",
        variant: "h4",
      },
      {
        id: "geo-top-radar-axes",
        component: "Text",
        text: bind("/view/topAxisBreakdownLine"),
        variant: "body",
      },
    );
  }

  components.push(
    {
      id: "geo-ranking-card",
      component: "Card",
      child: "geo-ranking-col",
      "@catalogId": domainCatalogId,
      "@metadata": {
        domainComponent: "JapanCartogram47",
      },
    },
    {
      id: "geo-ranking-col",
      component: "Column",
      children: ["geo-ranking-heading", "geo-ranking-list"],
    },
    {
      id: "geo-ranking-heading",
      component: "Text",
      text: "都道府県ランキング・根拠一覧",
      variant: "h4",
    },
    {
      id: "geo-ranking-list",
      component: "List",
      children: templateChildren("/view/rows", "geo-ranking-row"),
    },
    {
      id: "geo-ranking-row",
      component: "Card",
      child: "geo-ranking-row-col",
    },
    {
      id: "geo-ranking-row-col",
      component: "Column",
      children: ["geo-ranking-row-title", "geo-ranking-row-metrics", "geo-ranking-row-detail"],
    },
    {
      id: "geo-ranking-row-title",
      component: "Text",
      text: bind("titleLine"),
      variant: "h4",
    },
    {
      id: "geo-ranking-row-metrics",
      component: "Text",
      text: bind("metricsLine"),
      variant: "body",
    },
    {
      id: "geo-ranking-row-detail",
      component: "Text",
      text: bind("detailLine"),
      variant: "caption",
    },
  );

  return components;
}

function formatAxisRecord(record: unknown): string {
  if (!record || typeof record !== "object" || Array.isArray(record)) return "—";
  return Object.entries(record as Record<string, unknown>)
    .filter(([, v]) => typeof v === "number")
    .map(([k, v]) => `${k}: ${(v as number).toFixed(1)}`)
    .join(" / ");
}

export const geoRankingBuilder: ArchetypeBuilder = {
  tools: [
    "intel_find_branch_candidates_v2",
    "intel_find_branch_candidates",
    "intel_find_underserved_regions",
    "intel_recommend_target_regions",
    "intel_compare_prefectures",
    "intel_compare_kyushu_prefectures",
  ],

  buildTemplate(toolName: WorkforceToolName, edition: McpEdition, surfaceId: string) {
    const components = buildGeoRankingComponents(toolName, edition);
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
    const industry = asString(structuredContent.industry, asString(args.industry, "農業"));
    let normalizedRows: Array<Record<string, unknown>> = [];
    let topAxisBreakdownLine = "—";
    let topCandidate: Record<string, unknown> | null = null;

    if (
      toolName === "intel_find_branch_candidates_v2" ||
      toolName === "intel_find_branch_candidates"
    ) {
      const candidates = asArray<Record<string, unknown>>(structuredContent.candidates);
      topCandidate = candidates[0] ?? null;
      if (topCandidate) {
        topAxisBreakdownLine =
          topCandidate.axisScores !== undefined
            ? formatAxisRecord(topCandidate.axisScores)
            : formatAxisRecord(topCandidate.breakdown);
      }
      normalizedRows = candidates.map((c, idx) => {
        const score = asNumber(c.totalScore, asNumber(c.branchScore, 0));
        const pref = asString(c.prefecture);
        const priority = asString(c.priority, score >= 75 ? "immediate" : score >= 60 ? "high" : "medium");
        const reasons = asArray<string>(c.reasons);
        return {
          rank: idx + 1,
          prefecture: pref,
          score,
          priority,
          titleLine: `#${idx + 1} ${pref} — スコア ${score.toFixed(1)} (${priority})`,
          metricsLine:
            c.axisScores !== undefined
              ? `7軸内訳: ${formatAxisRecord(c.axisScores)}`
              : `支援機関 ${asNumber(c.supportOrgCount)}社 / SSW ${formatCount(asNumber(c.foreignWorkerCount))} / 労働ギャップ ${asNumber(c.laborGap).toLocaleString("ja-JP")}`,
          detailLine: reasons.length > 0 ? reasons.join("・") : formatAxisRecord(c.breakdown),
        };
      });
    } else if (toolName === "intel_find_underserved_regions") {
      const regions = asArray<Record<string, unknown>>(structuredContent.regions);
      normalizedRows = regions.map((r, idx) => ({
        rank: idx + 1,
        prefecture: asString(r.prefecture),
        score: asNumber(r.gapScore, 0),
        priority: asNumber(r.gapScore, 0) >= 65 ? "high" : "medium",
        titleLine: `#${idx + 1} ${asString(r.prefecture)} — ギャップスコア ${asNumber(r.gapScore).toFixed(1)}`,
        metricsLine: `労働ギャップ ${asNumber(r.laborGap).toLocaleString("ja-JP")} / 外国人依存度 ${formatPercent(asNumber(r.foreignDependencyRate))} / 支援機関密度 ${asNumber(r.supportOrgDensity).toFixed(2)}`,
        detailLine: asString(r.rationale),
      }));
    } else if (toolName === "intel_recommend_target_regions") {
      const recs = asArray<Record<string, unknown>>(structuredContent.recommendations);
      normalizedRows = recs.map((r, idx) => ({
        rank: idx + 1,
        prefecture: asString(r.prefecture),
        score: asNumber(r.gapScore, 0),
        priority: asString(r.priority, "medium"),
        titleLine: `#${idx + 1} ${asString(r.prefecture)} — ギャップスコア ${asNumber(r.gapScore).toFixed(1)} [${asString(r.priority)}]`,
        metricsLine: `短期推計需要: ${formatCount(asNumber(r.estimatedDemand))}`,
        detailLine: asArray<string>(r.reasons).join("・"),
      }));
    } else if (toolName === "intel_compare_prefectures") {
      const rows = asArray<Record<string, unknown>>(structuredContent.rows);
      const metric = asString(structuredContent.metric, "gapScore");
      normalizedRows = rows.map((r) => ({
        rank: asNumber(r.rank, 0),
        prefecture: asString(r.prefecture),
        score: asNumber(r.value, 0),
        priority: asNumber(r.rank, 99) === 1 ? "top" : "ranked",
        titleLine: `#${asNumber(r.rank)} ${asString(r.prefecture)} (${metric})`,
        metricsLine: `${asString(r.label)} (値: ${asNumber(r.value).toLocaleString("ja-JP")})`,
        detailLine: `比較指標: ${metric}`,
      }));
    } else {
      // intel_compare_kyushu_prefectures
      const rows = asArray<Record<string, unknown>>(structuredContent.rows);
      normalizedRows = rows.map((r) => ({
        rank: asNumber(r.totalRank, 0),
        prefecture: asString(r.prefecture),
        score: asNumber(r.gapScore, 0),
        priority: `総合${asNumber(r.totalRank)}位`,
        titleLine: `総合${asNumber(r.totalRank)}位 ${asString(r.prefecture)} — ギャップ ${asNumber(r.gapScore).toFixed(1)}`,
        metricsLine: `SSW ${formatCount(asNumber(r.sswCount))} / 従事者 ${formatCount(asNumber(r.totalWorkers), "人")} / 高齢化率 ${formatPercent(asNumber(r.agingRate))} / 支援機関密度 ${asNumber(r.supportOrgDensity).toFixed(2)}`,
        detailLine: `成長率 ${formatPercent(asNumber(r.growthRate))} / 平均賃金 ${typeof r.averageWage === "number" ? `${r.averageWage.toLocaleString("ja-JP")}円` : "未取得"} / 有効求人倍率 ${typeof r.jobToApplicantRatio === "number" ? r.jobToApplicantRatio.toFixed(2) : "未取得"}`,
      }));
    }

    const firstRow = normalizedRows[0];
    const dataModel = buildBaseDataModel({
      toolName,
      edition,
      title: GEO_TITLES[toolName] ?? "地域分析ランキング",
      subtitle: `対象分野: ${industry}`,
      args,
      structuredContent,
      view: {
        topPrefecture: firstRow ? asString(firstRow.prefecture, "—") : "該当なし",
        topPriorityLabel: firstRow ? `優先度: ${asString(firstRow.priority, "—")}` : "",
        topMetricLabel: firstRow ? `${asNumber(firstRow.score, 0).toFixed(1)}` : "—",
        totalRowsLabel: `${normalizedRows.length}地域`,
        topAxisBreakdownLine,
        topCandidate,
        candidates: asArray<Record<string, unknown>>(structuredContent.candidates),
        rows: normalizedRows,
      },
    });

    return [buildUpdateDataModelMessage(surfaceId, dataModel, edition)];
  },
};
