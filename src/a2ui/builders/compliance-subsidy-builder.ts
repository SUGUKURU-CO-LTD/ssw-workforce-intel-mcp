/**
 * Archetype 6: Subsidies, Statutory Disclaimers, Business Opportunities & Competitor Intel
 * - `intel_find_subsidies_for_employer` (MANDATORY non-removable FY2026_SUBSIDY_DISCLAIMER)
 * - `intel_find_business_opportunities`
 * - `intel_competitor_intel`
 */

import type { McpEdition } from "../../core/index.js";
import { FY2026_SUBSIDY_DISCLAIMER } from "../../tools/official-data-cache.js";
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
  templateChildren,
  type WorkforceToolName,
} from "./common.js";

function buildSubsidyComponents(edition: McpEdition): A2uiComponent[] {
  const domainCatalogId = getWorkforceCatalogId(edition);
  const chrome = buildSurfaceChrome({
    toolName: "intel_find_subsidies_for_employer",
    edition,
    bodyIds: [
      "subsidy-statutory-disclaimer",
      "subsidy-kpi-row",
      "subsidy-catalog-card",
      "subsidy-live-card",
    ],
  });

  return [
    ...chrome,
    // MANDATORY NON-REMOVABLE 社会保険労務士法 / 行政書士法 DISCLAIMER BANNER
    {
      id: "subsidy-statutory-disclaimer",
      component: "Card",
      child: "subsidy-disclaimer-col",
      "@catalogId": domainCatalogId,
      "@metadata": {
        domainComponent: "ComplianceGuardBanner",
        variant: "statutory-disclaimer",
        nonRemovable: true,
        statutoryBasis: "社会保険労務士法・行政書士法（FY2026_SUBSIDY_DISCLAIMER）",
      },
    },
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
    ...buildKpiCardComponents(
      "subsidy-kpi-catalog",
      "FY2026 公式制度カタログ件数",
      "/view/catalogCountLabel",
    ),
    ...buildKpiCardComponents("subsidy-kpi-live", "J-Grants ライブ検索件数", "/view/liveCountLabel"),
    ...buildKpiCardComponents("subsidy-kpi-scope", "検索対象地域・産業", "/view/scopeLabel"),
    // Curated FY2026 Official Reference Catalog
    {
      id: "subsidy-catalog-card",
      component: "Card",
      child: "subsidy-catalog-col",
      "@catalogId": domainCatalogId,
      "@metadata": {
        domainComponent: "SubsidyCatalogCard",
      },
    },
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
    {
      id: "subsidy-catalog-item",
      component: "Card",
      child: "subsidy-catalog-item-col",
    },
    {
      id: "subsidy-catalog-item-col",
      component: "Column",
      children: [
        "subsidy-catalog-item-title",
        "subsidy-catalog-item-amount",
        "subsidy-catalog-item-notes",
      ],
    },
    {
      id: "subsidy-catalog-item-title",
      component: "Text",
      text: bind("titleLine"),
      variant: "h4",
    },
    {
      id: "subsidy-catalog-item-amount",
      component: "Text",
      text: bind("eligibilityLine"),
      variant: "body",
    },
    {
      id: "subsidy-catalog-item-notes",
      component: "Text",
      text: bind("requirementsAndNotes"),
      variant: "caption",
    },
    // Live J-Grants Results
    {
      id: "subsidy-live-card",
      component: "Card",
      child: "subsidy-live-col",
    },
    {
      id: "subsidy-live-col",
      component: "Column",
      children: ["subsidy-live-heading", "subsidy-live-list"],
    },
    {
      id: "subsidy-live-heading",
      component: "Text",
      text: "J-Grants ライブ公募検索結果",
      variant: "h4",
    },
    {
      id: "subsidy-live-list",
      component: "List",
      children: templateChildren("/view/liveRows", "subsidy-live-item"),
    },
    {
      id: "subsidy-live-item",
      component: "Text",
      text: bind("summaryLine"),
      variant: "body",
    },
  ];
}

function buildBusinessOpportunitiesComponents(edition: McpEdition): A2uiComponent[] {
  const chrome = buildSurfaceChrome({
    toolName: "intel_find_business_opportunities",
    edition,
    bodyIds: ["opp-kpi-row", "opp-list-card"],
  });

  return [
    ...chrome,
    {
      id: "opp-kpi-row",
      component: "Row",
      children: ["opp-kpi-count", "opp-kpi-gap"],
    },
    ...buildKpiCardComponents("opp-kpi-count", "検出ビジネス機会件数", "/view/countLabel"),
    ...buildKpiCardComponents("opp-kpi-gap", "地域ギャップコンテキスト", "/view/gapContextLabel"),
    {
      id: "opp-list-card",
      component: "Card",
      child: "opp-list-col",
    },
    {
      id: "opp-list-col",
      component: "Column",
      children: ["opp-list-heading", "opp-list"],
    },
    {
      id: "opp-list-heading",
      component: "Text",
      text: "補助金・公的入札 機会一覧",
      variant: "h4",
    },
    {
      id: "opp-list",
      component: "List",
      children: templateChildren("/view/opportunityRows", "opp-item"),
    },
    {
      id: "opp-item",
      component: "Text",
      text: bind("summaryLine"),
      variant: "body",
    },
  ];
}

function buildCompetitorIntelComponents(edition: McpEdition): A2uiComponent[] {
  const chrome = buildSurfaceChrome({
    toolName: "intel_competitor_intel",
    edition,
    bodyIds: ["comp-kpi-row", "comp-corp-card"],
  });

  return [
    ...chrome,
    {
      id: "comp-kpi-row",
      component: "Row",
      children: ["comp-kpi-orgs", "comp-kpi-dispatch", "comp-kpi-density"],
    },
    ...buildKpiCardComponents(
      "comp-kpi-orgs",
      "登録支援機関数",
      "/view/supportOrgsLabel",
      "/result/supportOrgs/source",
    ),
    ...buildKpiCardComponents(
      "comp-kpi-dispatch",
      "関連派遣事業者（法人番号API）",
      "/view/dispatchCountLabel",
      "/result/dispatchCompanies/source",
    ),
    ...buildKpiCardComponents("comp-kpi-density", "競合密度レベル", "/result/competitorDensityLevel"),
    {
      id: "comp-corp-card",
      component: "Card",
      child: "comp-corp-col",
    },
    {
      id: "comp-corp-col",
      component: "Column",
      children: ["comp-corp-heading", "comp-corp-list"],
    },
    {
      id: "comp-corp-heading",
      component: "Text",
      text: "国税庁 法人番号API 照合リスト",
      variant: "h4",
    },
    {
      id: "comp-corp-list",
      component: "List",
      children: templateChildren("/view/corporateRows", "comp-corp-item"),
    },
    {
      id: "comp-corp-item",
      component: "Text",
      text: bind("summaryLine"),
      variant: "body",
    },
  ];
}

export const complianceSubsidyBuilder: ArchetypeBuilder = {
  tools: [
    "intel_find_subsidies_for_employer",
    "intel_find_business_opportunities",
    "intel_competitor_intel",
  ],

  buildTemplate(toolName: WorkforceToolName, edition: McpEdition, surfaceId: string) {
    let components: A2uiComponent[];
    switch (toolName) {
      case "intel_find_subsidies_for_employer":
        components = buildSubsidyComponents(edition);
        break;
      case "intel_find_business_opportunities":
        components = buildBusinessOpportunitiesComponents(edition);
        break;
      default:
        components = buildCompetitorIntelComponents(edition);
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
    if (toolName === "intel_find_subsidies_for_employer") {
      const catalog = asArray<Record<string, unknown>>(
        structuredContent.officialReferenceCatalog,
      );
      const liveSubsidies = asArray<Record<string, unknown>>(structuredContent.subsidies);
      const searchContext = (structuredContent.searchContext ?? {}) as Record<string, unknown>;
      const disclaimer = asString(structuredContent.disclaimer, FY2026_SUBSIDY_DISCLAIMER) || FY2026_SUBSIDY_DISCLAIMER;

      const dataModel = buildBaseDataModel({
        toolName,
        edition,
        title: "受入農家・企業向け補助金検索（FY2026対応）",
        subtitle: "J-Grants ライブ検索 + 令和8年度 農水省・厚労省 公式制度リファレンスカタログ",
        args,
        structuredContent: {
          ...structuredContent,
          disclaimer,
        },
        view: {
          catalogCountLabel: `${catalog.length}制度`,
          liveCountLabel: `${liveSubsidies.length}件`,
          scopeLabel: `${asString(searchContext.prefecture, asString(args.prefecture, "全国"))} × ${asString(searchContext.industry, asString(args.industry, "農業"))}`,
          catalogRows: catalog.map((item) => ({
            ...item,
            titleLine: `${asString(item.title)} [${asString(item.ministry)} / ${asString(item.fiscalYear)}]`,
            eligibilityLine: `上限目安: ${asString(item.maxAmount)} / 対象: ${asString(item.eligibilitySummary)}`,
          })),
          liveRows: liveSubsidies.map((s) => ({
            ...s,
            summaryLine: `[${asString(s.status)}] ${asString(s.title)} / 上限 ${asString(s.maxAmount, "要確認")} / 締切 ${asString(s.deadline, "要確認")} (${asString(s.relevanceReason)})`,
          })),
        },
        compliance: {
          disclaimer,
          nonRemovable: true,
          statutoryBasis: "社会保険労務士法・行政書士法",
        },
      });
      return [buildUpdateDataModelMessage(surfaceId, dataModel, edition)];
    }

    if (toolName === "intel_find_business_opportunities") {
      const opportunities = asArray<Record<string, unknown>>(structuredContent.opportunities);
      const gapContext =
        structuredContent.gapContext && typeof structuredContent.gapContext === "object"
          ? (structuredContent.gapContext as Record<string, unknown>)
          : null;

      const dataModel = buildBaseDataModel({
        toolName,
        edition,
        title: "補助金・公的入札 ビジネス機会検索",
        subtitle: `${asString(args.industry, "全分野")} / ${asString(args.prefecture, "全国")}`,
        args,
        structuredContent,
        view: {
          countLabel: `${opportunities.length}件`,
          gapContextLabel: gapContext
            ? `${asString(gapContext.prefecture)} (${asString(gapContext.industry)}) ギャップ ${asNumber(gapContext.gapScore).toFixed(1)}`
            : "ギャップコンテキストなし",
          opportunityRows: opportunities.map((o) => ({
            ...o,
            summaryLine: `[${asString(o.type).toUpperCase()} / 適合度 ${(asNumber(o.matchScore) * 100).toFixed(0)}%] ${asString(o.title)} — ${asString(o.rationale)} (${asString(o.source)})`,
          })),
        },
      });
      return [buildUpdateDataModelMessage(surfaceId, dataModel, edition)];
    }

    // intel_competitor_intel
    const supportOrgs = (structuredContent.supportOrgs ?? {}) as Record<string, unknown>;
    const dispatchCompanies = (structuredContent.dispatchCompanies ?? {}) as Record<string, unknown>;
    const corporateNumbers = asArray<Record<string, unknown>>(structuredContent.corporateNumbers);

    const dataModel = buildBaseDataModel({
      toolName,
      edition,
      title: `競合環境分析: ${asString(structuredContent.prefecture)} × ${asString(structuredContent.industry)}`,
      subtitle: "登録支援機関登録簿 + 国税庁法人番号API 競合マッピング",
      args,
      structuredContent,
      view: {
        supportOrgsLabel: `${asNumber(supportOrgs.count, 0).toLocaleString("ja-JP")}社`,
        dispatchCountLabel:
          typeof dispatchCompanies.count === "number"
            ? `${dispatchCompanies.count.toLocaleString("ja-JP")}社`
            : "未接続",
        corporateRows: corporateNumbers.map((c) => ({
          ...c,
          summaryLine: `${asString(c.name)} (${asString(c.prefecture)} / 法人番号: ${asString(c.corporateNumber)})`,
        })),
      },
    });
    return [buildUpdateDataModelMessage(surfaceId, dataModel, edition)];
  },
};
