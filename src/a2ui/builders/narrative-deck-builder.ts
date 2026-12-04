/**
 * Archetype 7: Narrative Proposal Decks, Insight Articles & Hypothesis Validation
 * - `intel_generate_sales_pitch_pack`
 * - `intel_generate_insight_article`
 * - `intel_validate_hypothesis`
 */

import type { McpEdition } from "../../core/index.js";
import { FY2026_SUBSIDY_DISCLAIMER } from "../../tools/official-data-cache.js";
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
  templateChildren,
  type WorkforceToolName,
} from "./common.js";

function buildSalesPitchComponents(edition: McpEdition): A2uiComponent[] {
  const domainCatalogId = getWorkforceCatalogId(edition);
  const chrome = buildSurfaceChrome({
    toolName: "intel_generate_sales_pitch_pack",
    edition,
    bodyIds: [
      "pitch-kpi-row",
      "pitch-summary-card",
      "pitch-evidence-card",
      "pitch-subsidy-disclaimer",
    ],
  });

  return [
    ...chrome,
    {
      id: "pitch-kpi-row",
      component: "Row",
      children: ["pitch-kpi-area", "pitch-kpi-count", "pitch-kpi-track"],
    },
    ...buildKpiCardComponents("pitch-kpi-area", "対象地域・品目", "/view/areaCropsLabel"),
    ...buildKpiCardComponents(
      "pitch-kpi-count",
      "提案人数・希望開始月",
      "/view/countStartLabel",
    ),
    ...buildKpiCardComponents("pitch-kpi-track", "推奨調達トラック", "/view/recommendedTrackLabel"),
    {
      id: "pitch-summary-card",
      component: "Card",
      child: "pitch-summary-col",
    },
    {
      id: "pitch-summary-col",
      component: "Column",
      children: ["pitch-summary-heading", "pitch-summary-text"],
    },
    {
      id: "pitch-summary-heading",
      component: "Text",
      text: "エグゼクティブサマリー",
      variant: "h4",
    },
    {
      id: "pitch-summary-text",
      component: "Text",
      text: bind("/result/executiveSummary"),
      variant: "body",
    },
    {
      id: "pitch-evidence-card",
      component: "Card",
      child: "pitch-evidence-col",
    },
    {
      id: "pitch-evidence-col",
      component: "Column",
      children: ["pitch-evidence-heading", "pitch-evidence-list"],
    },
    {
      id: "pitch-evidence-heading",
      component: "Text",
      text: "引用根拠ブロック（2025農林業センサス・産出額・受入枠・農業派遣特例・KP2MI・FY2026補助金）",
      variant: "h4",
    },
    {
      id: "pitch-evidence-list",
      component: "List",
      children: templateChildren("/view/evidenceRows", "pitch-evidence-item"),
    },
    {
      id: "pitch-evidence-item",
      component: "Card",
      child: "pitch-evidence-item-col",
    },
    {
      id: "pitch-evidence-item-col",
      component: "Column",
      children: [
        "pitch-evidence-item-heading",
        "pitch-evidence-item-summary",
        "pitch-evidence-item-source",
      ],
    },
    {
      id: "pitch-evidence-item-heading",
      component: "Text",
      text: bind("heading"),
      variant: "h4",
    },
    {
      id: "pitch-evidence-item-summary",
      component: "Text",
      text: bind("summary"),
      variant: "body",
    },
    {
      id: "pitch-evidence-item-source",
      component: "Text",
      text: bind("sourceLine"),
      variant: "caption",
    },
    {
      id: "pitch-subsidy-disclaimer",
      component: "Card",
      child: "pitch-subsidy-disclaimer-text",
      "@catalogId": domainCatalogId,
      "@metadata": {
        domainComponent: "ComplianceGuardBanner",
        variant: "statutory-disclaimer",
        nonRemovable: true,
        statutoryBasis: "社会保険労務士法・行政書士法",
      },
    },
    {
      id: "pitch-subsidy-disclaimer-text",
      component: "Text",
      text: bind("/compliance/disclaimer"),
      variant: "caption",
    },
  ];
}

function buildInsightArticleComponents(edition: McpEdition): A2uiComponent[] {
  const chrome = buildSurfaceChrome({
    toolName: "intel_generate_insight_article",
    edition,
    bodyIds: ["article-kpi-row", "article-body-card", "article-signals-card"],
  });

  return [
    ...chrome,
    {
      id: "article-kpi-row",
      component: "Row",
      children: ["article-kpi-signals", "article-kpi-platform"],
    },
    ...buildKpiCardComponents("article-kpi-signals", "検出統計シグナル数", "/view/signalsCountLabel"),
    ...buildKpiCardComponents("article-kpi-platform", "配信先プラットフォーム", "/view/platformLabel"),
    {
      id: "article-body-card",
      component: "Card",
      child: "article-body-col",
    },
    {
      id: "article-body-col",
      component: "Column",
      children: ["article-title-text", "article-summary-text", "article-sections-list"],
    },
    {
      id: "article-title-text",
      component: "Text",
      text: bind("/view/articleTitle"),
      variant: "h3",
    },
    {
      id: "article-summary-text",
      component: "Text",
      text: bind("/view/articleSummary"),
      variant: "body",
    },
    {
      id: "article-sections-list",
      component: "List",
      children: templateChildren("/view/sectionRows", "article-section-item"),
    },
    {
      id: "article-section-item",
      component: "Text",
      text: bind("summaryLine"),
      variant: "body",
    },
    {
      id: "article-signals-card",
      component: "Card",
      child: "article-signals-col",
    },
    {
      id: "article-signals-col",
      component: "Column",
      children: ["article-signals-heading", "article-signals-list"],
    },
    {
      id: "article-signals-heading",
      component: "Text",
      text: "上位検出シグナル",
      variant: "h4",
    },
    {
      id: "article-signals-list",
      component: "List",
      children: templateChildren("/view/signalRows", "article-signal-item"),
    },
    {
      id: "article-signal-item",
      component: "Text",
      text: bind("summaryLine"),
      variant: "caption",
    },
  ];
}

function buildHypothesisValidationComponents(edition: McpEdition): A2uiComponent[] {
  const chrome = buildSurfaceChrome({
    toolName: "intel_validate_hypothesis",
    edition,
    bodyIds: ["hyp-verdict-row", "hyp-recommendation-card", "hyp-evidence-card"],
  });

  return [
    ...chrome,
    {
      id: "hyp-verdict-row",
      component: "Row",
      children: ["hyp-kpi-verdict", "hyp-kpi-score", "hyp-kpi-data-quality"],
    },
    ...buildKpiCardComponents("hyp-kpi-verdict", "仮説検証結果", "/view/verdictLabel"),
    ...buildKpiCardComponents("hyp-kpi-score", "裏付けスコア", "/view/confidenceScoreLabel"),
    ...buildKpiCardComponents(
      "hyp-kpi-data-quality",
      "データ品質 (dataConfidence)",
      "/confidenceSummary/dataConfidenceOverall",
    ),
    {
      id: "hyp-recommendation-card",
      component: "Card",
      child: "hyp-recommendation-col",
    },
    {
      id: "hyp-recommendation-col",
      component: "Column",
      children: ["hyp-hypothesis-text", "hyp-recommendation-text"],
    },
    {
      id: "hyp-hypothesis-text",
      component: "Text",
      text: bind("/view/hypothesisHeader"),
      variant: "h4",
    },
    {
      id: "hyp-recommendation-text",
      component: "Text",
      text: bind("/result/recommendation"),
      variant: "body",
    },
    {
      id: "hyp-evidence-card",
      component: "Card",
      child: "hyp-evidence-col",
    },
    {
      id: "hyp-evidence-col",
      component: "Column",
      children: ["hyp-evidence-heading", "hyp-evidence-list"],
    },
    {
      id: "hyp-evidence-heading",
      component: "Text",
      text: "検証エビデンス一覧",
      variant: "h4",
    },
    {
      id: "hyp-evidence-list",
      component: "List",
      children: templateChildren("/view/evidenceRows", "hyp-evidence-item"),
    },
    {
      id: "hyp-evidence-item",
      component: "Text",
      text: bind("summaryLine"),
      variant: "body",
    },
  ];
}

export const narrativeDeckBuilder: ArchetypeBuilder = {
  tools: [
    "intel_generate_sales_pitch_pack",
    "intel_generate_insight_article",
    "intel_validate_hypothesis",
  ],

  buildTemplate(toolName: WorkforceToolName, edition: McpEdition, surfaceId: string) {
    let components: A2uiComponent[];
    switch (toolName) {
      case "intel_generate_sales_pitch_pack":
        components = buildSalesPitchComponents(edition);
        break;
      case "intel_generate_insight_article":
        components = buildInsightArticleComponents(edition);
        break;
      default:
        components = buildHypothesisValidationComponents(edition);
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
    if (toolName === "intel_generate_sales_pitch_pack") {
      const blocks = asArray<Record<string, unknown>>(structuredContent.evidenceBlocks);
      const cropTypes = asArray<string>(structuredContent.cropTypes);
      const pref = asString(structuredContent.prefecture, asString(args.prefecture));
      const muni = asString(structuredContent.municipality);
      const track = asString(structuredContent.recommendedTrack, "lombok_lpk");
      const trackLabel =
        track === "lombok_lpk"
          ? edition === "public"
            ? "海外教育訓練機関（LPK等）育成トラック"
            : "ロンボクLPK育成トラック"
          : track === "domestic_transfer"
            ? "国内転職（在留資格変更）"
            : "社内リレー配置";

      const dataModel = buildBaseDataModel({
        toolName,
        edition,
        title: asString(structuredContent.title, "農業営業提案パック"),
        subtitle: "2025農林業センサス × 令和6年産出額 × SSW受入枠 × 農業派遣特例 × FY2026補助金",
        args,
        structuredContent,
        view: {
          areaCropsLabel: `${muni ? `${pref}${muni}` : pref} (${cropTypes.join("・")})`,
          countStartLabel: `${formatCount(asNumber(structuredContent.requestedCount, 3))} / ${asString(structuredContent.targetStartMonth)}`,
          recommendedTrackLabel: trackLabel,
          evidenceRows: blocks.map((b) => ({
            ...b,
            sourceLine: `出典: ${asString(b.source)} (基準日: ${asString(b.asOf)})`,
          })),
        },
        compliance: {
          disclaimer: FY2026_SUBSIDY_DISCLAIMER,
          nonRemovable: true,
        },
      });
      return [buildUpdateDataModelMessage(surfaceId, dataModel, edition)];
    }

    if (toolName === "intel_generate_insight_article") {
      const article = (structuredContent.article ?? {}) as Record<string, unknown>;
      const sections = asArray<Record<string, unknown>>(article.sections);
      const signals = asArray<Record<string, unknown>>(structuredContent.topSignals);

      const dataModel = buildBaseDataModel({
        toolName,
        edition,
        title: "統計シグナル記事草案",
        subtitle: `対象分野: ${asString(args.industry, "農業")} / プラットフォーム: ${asString(args.targetPlatform, "internal")}`,
        args,
        structuredContent,
        view: {
          signalsCountLabel: `${asNumber(structuredContent.signalsDetected, signals.length)}件`,
          platformLabel: asString(args.targetPlatform, "internal"),
          articleTitle: asString(article.title, "統計インサイト記事草案"),
          articleSummary: asString(article.summary, asString(article.lead, "")),
          sectionRows: sections.map((sec) => ({
            ...sec,
            summaryLine: `■ ${asString(sec.heading, asString(sec.title))}: ${asString(sec.body, asString(sec.content)).slice(0, 240)}`,
          })),
          signalRows: signals.map((sig) => ({
            ...sig,
            summaryLine: `[${asString(sig.type, "signal")}] ${asString(sig.headline, asString(sig.description, JSON.stringify(sig)))}`,
          })),
        },
      });
      return [buildUpdateDataModelMessage(surfaceId, dataModel, edition)];
    }

    // intel_validate_hypothesis
    const evidence = asArray<Record<string, unknown>>(structuredContent.evidence);
    const verdict = asString(structuredContent.verdict, "insufficient_data");
    const confidenceScore = asNumber(structuredContent.confidence, 0);
    const verdictLabelMap: Record<string, string> = {
      supported: "裏付けあり (supported)",
      partially_supported: "部分的に裏付け (partially_supported)",
      refuted: "反証・矛盾 (refuted)",
      insufficient_data: "データ不足 (insufficient_data)",
    };

    const dataModel = buildBaseDataModel({
      toolName,
      edition,
      title: "市場仮説検証レポート",
      subtitle: "全19分野 SSW統計 × ギャップ × 競合密度 × 受入枠クロス検証",
      args,
      structuredContent,
      view: {
        verdictLabel: verdictLabelMap[verdict] ?? verdict,
        confidenceScoreLabel: `${Math.round(confidenceScore * 100)}%`,
        hypothesisHeader: `検証仮説: 「${asString(structuredContent.hypothesis, asString(args.hypothesis))}」`,
        evidenceRows: evidence.map((e) => ({
          ...e,
          summaryLine: `[${asBoolean(e.supports) ? "支持" : "反証/注意"}] (${asString(e.source)}) ${asString(e.finding)}`,
        })),
      },
    });
    return [buildUpdateDataModelMessage(surfaceId, dataModel, edition)];
  },
};
