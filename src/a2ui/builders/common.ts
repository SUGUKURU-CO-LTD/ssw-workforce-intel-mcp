/**
 * Shared A2UI v1.0 Surface Builder primitives, tool registry metadata,
 * confidence/degraded/attribution normalizers, and common Basic Catalog blocks.
 */

import type { McpEdition } from "../../core/index.js";
import {
  BASIC_CATALOG_ID,
  getWorkforceCatalogId,
  sanitizeStringForEdition,
  sanitizeValueForEdition,
} from "../catalog.js";
import {
  A2UI_VERSION,
  type A2uiComponent,
  type ChildListTemplate,
  type CreateSurfaceMessage,
  type DataBinding,
  type FunctionCall,
  type UpdateComponentsMessage,
  type UpdateDataModelMessage,
} from "../schema.js";

/**
 * Exact list of all 29 registered Workforce Intel MCP tools.
 */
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

const WORKFORCE_TOOL_SET = new Set<string>(ALL_WORKFORCE_TOOL_NAMES);

export function isWorkforceToolName(name: string): name is WorkforceToolName {
  return WORKFORCE_TOOL_SET.has(name);
}

export const A2UI_URIS = {
  catalog: "a2ui://workforce/catalog",
  surfaceTemplate: "a2ui://workforce/surface/{toolName}",
  surfaceForTool: (toolName: string): string => `a2ui://workforce/surface/${toolName}`,
} as const;

export type SurfaceArchetype =
  | "simulator"
  | "timeline"
  | "geo-ranking"
  | "dashboard"
  | "stats-wage"
  | "compliance-subsidy"
  | "narrative-deck";

export interface ToolSurfaceMeta {
  toolName: WorkforceToolName;
  archetype: SurfaceArchetype;
  titleJa: string;
  publicTitleJa?: string;
  subtitleJa: string;
  publicSubtitleJa?: string;
}

export function getDefaultSurfaceId(toolName: string): string {
  const normalized = toolName.replace(/^intel_/, "").replace(/[^a-zA-Z0-9_-]/g, "-").replace(/_/g, "-");
  return `workforce-${normalized}`;
}

/**
 * Creates a strict A2UI v1.0 DataBinding (`{ "@path": path }`).
 */
export function bind(path: string): DataBinding {
  return { "@path": path };
}

/**
 * Creates a strict A2UI v1.0 FunctionCall (`{ "@call": name, args }`).
 */
export function fnCall(
  name: string,
  args: Record<string, unknown> = {},
  catalogId?: string,
): FunctionCall {
  return {
    "@call": name,
    args,
    ...(catalogId !== undefined ? { catalogId } : {}),
  };
}

/**
 * Creates an A2UI v1.0 ChildList template using unprefixed `path` + `componentId`.
 */
export function templateChildren(path: string, componentId: string): ChildListTemplate {
  return { path, componentId };
}

export interface NormalizedConfidenceSummary {
  level: "high" | "medium" | "low" | "degraded";
  rawOverall: string;
  dataConfidenceOverall: string | null;
  score: number | null;
  methodology: string | null;
  labelJa: string;
}

export interface NormalizedAttribution {
  source: string;
  sourceUrl: string | null;
  license: string;
  asOf: string;
  note: string;
  summaryLine: string;
}

export interface NormalizedSurfaceDataModel {
  toolName: string;
  edition: McpEdition;
  title: string;
  subtitle: string;
  inputs: Record<string, unknown>;
  result: Record<string, unknown>;
  view: Record<string, unknown>;
  compliance: Record<string, unknown>;
  degraded: boolean;
  degradedReasons: string[];
  degradedBannerText: string;
  attribution: NormalizedAttribution;
  confidenceSummary: NormalizedConfidenceSummary;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function asArray<T = Record<string, unknown>>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

export function asNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

export function asBoolean(value: unknown, fallback = false): boolean {
  return typeof value === "boolean" ? value : fallback;
}

export function formatYen(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return `${Math.round(value).toLocaleString("ja-JP")}円`;
}

export function formatPercent(ratio: number | null | undefined, digits = 1): string {
  if (typeof ratio !== "number" || !Number.isFinite(ratio)) return "—";
  return `${(ratio * 100).toFixed(digits)}%`;
}

export function formatCount(value: number | null | undefined, unit = "名"): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return `${Math.round(value).toLocaleString("ja-JP")}${unit}`;
}

/**
 * Normalizes confidence metadata across all 29 tools, explicitly handling:
 * - `intel_get_regional_dashboard`: `confidence.overall` (`"high" | "mixed" | "low"`) + `dataConfidence`
 * - `intel_validate_hypothesis`: numeric `confidence` (0..1) + `dataConfidence.overall`
 * - Standard tools: `confidence.overall` (`"actual" | "estimated" | "missing" | "mixed" | "degraded"`)
 */
export function normalizeConfidenceSummary(
  toolName: string,
  structuredContent: Record<string, unknown>,
  edition: McpEdition,
): NormalizedConfidenceSummary {
  const rawConfidence = structuredContent.confidence;
  const rawDataConfidence = asRecord(structuredContent.dataConfidence);
  const dataConfOverall =
    typeof rawDataConfidence.overall === "string" ? rawDataConfidence.overall : null;
  const dataConfMethodology =
    typeof rawDataConfidence.methodology === "string" ? rawDataConfidence.methodology : null;
  const isDegraded = asBoolean(structuredContent.degraded, false);

  // Case 1: intel_validate_hypothesis (numeric confidence + dataConfidence object)
  if (toolName === "intel_validate_hypothesis" || typeof rawConfidence === "number") {
    const score = typeof rawConfidence === "number" && Number.isFinite(rawConfidence)
      ? Math.round(rawConfidence * 100) / 100
      : null;
    const rawOverall = dataConfOverall ?? (isDegraded ? "degraded" : "estimated");
    const level: NormalizedConfidenceSummary["level"] =
      isDegraded || rawOverall === "degraded"
        ? "degraded"
        : score !== null && score >= 0.75
          ? "high"
          : score !== null && score >= 0.4
            ? "medium"
            : "low";
    const scoreLabel = score !== null ? `確信度 ${Math.round(score * 100)}%` : "確信度未算出";
    return sanitizeValueForEdition(
      {
        level,
        rawOverall,
        dataConfidenceOverall: dataConfOverall,
        score,
        methodology: dataConfMethodology,
        labelJa: `${scoreLabel}（データ品質: ${rawOverall}）`,
      },
      edition,
    );
  }

  // Case 2: intel_get_regional_dashboard (confidence.overall is "high" | "mixed" | "low")
  const confObj = asRecord(rawConfidence);
  const rawOverall =
    typeof confObj.overall === "string"
      ? confObj.overall
      : dataConfOverall ?? (isDegraded ? "degraded" : "estimated");
  const methodology =
    typeof confObj.methodology === "string" ? confObj.methodology : dataConfMethodology;

  let level: NormalizedConfidenceSummary["level"];
  if (isDegraded || rawOverall === "degraded" || dataConfOverall === "degraded") {
    level = "degraded";
  } else if (rawOverall === "high" || rawOverall === "actual") {
    level = "high";
  } else if (rawOverall === "mixed" || rawOverall === "estimated") {
    level = "medium";
  } else {
    level = "low";
  }

  const labelMap: Record<NormalizedConfidenceSummary["level"], string> = {
    high: "高信頼（公式実測値ベース）",
    medium: "中信頼（実測値＋推計値混合）",
    low: "低信頼（一部データ欠損）",
    degraded: "縮退モード（一部代替・未取得データあり）",
  };

  return sanitizeValueForEdition(
    {
      level,
      rawOverall,
      dataConfidenceOverall: dataConfOverall,
      score: null,
      methodology,
      labelJa: `${labelMap[level]} [${rawOverall}]`,
    },
    edition,
  );
}

/**
 * Extracts and normalizes attribution metadata, ensuring clean official citations
 * and strict zero-leak sanitization for `public` edition.
 */
export function normalizeAttribution(
  structuredContent: Record<string, unknown>,
  edition: McpEdition,
): NormalizedAttribution {
  const raw = asRecord(structuredContent.attribution);
  const source = asString(
    raw.source,
    asString(
      structuredContent.source,
      "出入国在留管理庁（ISA）・総務省統計局（e-Stat）・農林水産省（MAFF）・厚生労働省（MHLW）",
    ),
  );
  const sourceUrl = typeof raw.sourceUrl === "string" && raw.sourceUrl.length > 0 ? raw.sourceUrl : null;
  const defaultLicense = "政府標準利用規約 第2.0版（CC BY 4.0 互換）";
  const rawLicense = asString(raw.license, defaultLicense);
  const license =
    edition === "public"
      ? rawLicense
          .replace(/\s*\+\s*Proprietary\b/gi, "")
          .replace(/\bProprietary\s*\+\s*/gi, "")
          .replace(/\bProprietary\b/gi, "")
          .trim() || defaultLicense
      : rawLicense;
  const asOf = asString(
    raw.asOf,
    asString(structuredContent.asOf, new Date().toISOString().slice(0, 10)),
  );
  const note = asString(raw.note, "");

  const sanitized = sanitizeValueForEdition(
    {
      source,
      sourceUrl,
      license,
      asOf,
      note,
      summaryLine: `出典: ${source} | ライセンス: ${license} | 基準日: ${asOf}`,
    },
    edition,
  );
  return sanitized;
}

/**
 * Extracts degraded flag and reasons consistently across all tools.
 */
export function normalizeDegradedState(
  structuredContent: Record<string, unknown>,
  edition: McpEdition,
): { degraded: boolean; degradedReasons: string[]; degradedBannerText: string } {
  const rawReasons = asArray<unknown>(structuredContent.degradedReasons)
    .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    .map((item) => sanitizeStringForEdition(item, edition));
  const degraded = asBoolean(structuredContent.degraded, false) || rawReasons.length > 0;
  const degradedBannerText = degraded
    ? `【縮退モード通知】${rawReasons.length > 0 ? rawReasons.join(" / ") : "一部データソースがフォールバックまたは未取得です。"}`
    : "通常稼働（全必須データソース正常取得）";
  return {
    degraded,
    degradedReasons: rawReasons,
    degradedBannerText,
  };
}

/**
 * Creates a canonical A2UI v1.0 `createSurface` message.
 * Uses `BASIC_CATALOG_ID` as the primary wire catalog so ANY v1.0 Basic Catalog renderer
 * can render cleanly, while embedding `domainCatalogId` in `theme` for enhanced renderers.
 */
export function buildCreateSurfaceMessage(
  surfaceId: string,
  edition: McpEdition,
): CreateSurfaceMessage {
  return {
    version: A2UI_VERSION,
    createSurface: {
      surfaceId,
      catalogId: BASIC_CATALOG_ID,
      theme: {
        domainCatalogId: getWorkforceCatalogId(edition),
        edition,
        density: "comfortable",
        locale: "ja-JP",
      },
      sendDataModel: true,
    },
  };
}

/**
 * Wraps flat components into a canonical A2UI v1.0 `updateComponents` message.
 */
export function buildUpdateComponentsMessage(
  surfaceId: string,
  components: A2uiComponent[],
): UpdateComponentsMessage {
  return {
    version: A2UI_VERSION,
    updateComponents: {
      surfaceId,
      components,
    },
  };
}

/**
 * Wraps the normalized root DataModel into a canonical A2UI v1.0 `updateDataModel` message.
 * Always uses unprefixed `path: "/"` and required `value`.
 */
export function buildUpdateDataModelMessage(
  surfaceId: string,
  value: NormalizedSurfaceDataModel,
  edition: McpEdition,
): UpdateDataModelMessage {
  return {
    version: A2UI_VERSION,
    updateDataModel: {
      surfaceId,
      path: "/",
      value: sanitizeValueForEdition(value, edition),
    },
  };
}

/**
 * Builds the standard header, degraded-mode warning banner, and official attribution footer
 * shared across all 29 tool surfaces.
 */
export function buildSurfaceChrome(params: {
  toolName: WorkforceToolName;
  edition: McpEdition;
  bodyIds: string[];
}): A2uiComponent[] {
  const { toolName, edition, bodyIds } = params;
  const domainCatalogId = getWorkforceCatalogId(edition);

  return [
    {
      id: "root",
      component: "Column",
      children: ["surface-header", "degraded-banner", ...bodyIds, "attribution-footer"],
      "@metadata": {
        toolName,
        edition,
        domainCatalogId,
      },
    },
    {
      id: "surface-header",
      component: "Card",
      child: "surface-header-col",
      "@metadata": { role: "header", toolName },
    },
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
    {
      id: "surface-title",
      component: "Text",
      text: bind("/title"),
      variant: "h2",
    },
    {
      id: "surface-refresh-btn",
      component: "Button",
      child: "surface-refresh-btn-label",
      variant: "secondary",
      action: {
        event: {
          name: "refresh_tool",
          context: {
            toolName,
            arguments: bind("/inputs"),
          },
        },
      },
    },
    {
      id: "surface-refresh-btn-label",
      component: "Text",
      text: "最新データで再取得",
    },
    {
      id: "surface-subtitle",
      component: "Text",
      text: bind("/subtitle"),
      variant: "body",
    },
    {
      id: "surface-confidence-text",
      component: "Text",
      text: bind("/confidenceSummary/labelJa"),
      variant: "caption",
    },
    // Conditional degraded warning banner
    {
      id: "degraded-banner",
      component: "Card",
      child: "degraded-banner-col",
      visible: bind("/degraded"),
      "@catalogId": domainCatalogId,
      "@metadata": {
        domainComponent: "ComplianceGuardBanner",
        variant: "degraded",
        visibleWhen: bind("/degraded"),
      },
    },
    {
      id: "degraded-banner-col",
      component: "Column",
      children: ["degraded-banner-heading", "degraded-banner-summary", "degraded-reasons-list"],
    },
    {
      id: "degraded-banner-heading",
      component: "Text",
      text: "データ縮退・フォールバック通知",
      variant: "h4",
    },
    {
      id: "degraded-banner-summary",
      component: "Text",
      text: bind("/degradedBannerText"),
      variant: "body",
    },
    {
      id: "degraded-reasons-list",
      component: "List",
      children: templateChildren("/degradedReasons", "degraded-reason-item"),
    },
    {
      id: "degraded-reason-item",
      component: "Text",
      text: bind("."),
      variant: "caption",
    },
    // Mandatory AttributionFooter on every surface
    {
      id: "attribution-footer",
      component: "Card",
      child: "attribution-footer-col",
      "@catalogId": domainCatalogId,
      "@metadata": {
        domainComponent: "AttributionFooter",
        nonRemovable: true,
      },
    },
    {
      id: "attribution-footer-col",
      component: "Column",
      children: [
        "attribution-footer-heading",
        "attribution-footer-summary",
        "attribution-footer-note",
      ],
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

/**
 * Helper to create a labeled KPI tile (`Card` -> `Column` -> label `Text` + value `Text`).
 */
export function buildKpiCardComponents(
  id: string,
  label: string,
  valuePath: string,
  captionPath?: string,
): A2uiComponent[] {
  const colChildren = captionPath ? [`${id}-label`, `${id}-value`, `${id}-caption`] : [`${id}-label`, `${id}-value`];
  const components: A2uiComponent[] = [
    {
      id,
      component: "Card",
      child: `${id}-col`,
      "@metadata": { role: "kpi" },
    },
    {
      id: `${id}-col`,
      component: "Column",
      children: colChildren,
    },
    {
      id: `${id}-label`,
      component: "Text",
      text: label,
      variant: "caption",
    },
    {
      id: `${id}-value`,
      component: "Text",
      text: bind(valuePath),
      variant: "h3",
    },
  ];
  if (captionPath) {
    components.push({
      id: `${id}-caption`,
      component: "Text",
      text: bind(captionPath),
      variant: "caption",
    });
  }
  return components;
}

/**
 * Common interface implemented by each of the 7 UX archetype builders.
 */
export interface ArchetypeBuilder {
  readonly tools: readonly WorkforceToolName[];
  buildTemplate(
    toolName: WorkforceToolName,
    edition: McpEdition,
    surfaceId: string,
  ): [CreateSurfaceMessage, UpdateComponentsMessage];
  buildDataPatch(
    toolName: WorkforceToolName,
    args: Record<string, unknown>,
    structuredContent: Record<string, unknown>,
    edition: McpEdition,
    surfaceId: string,
  ): [UpdateDataModelMessage];
}

export function buildBaseDataModel(params: {
  toolName: WorkforceToolName;
  edition: McpEdition;
  title: string;
  subtitle: string;
  args: Record<string, unknown>;
  structuredContent: Record<string, unknown>;
  view: Record<string, unknown>;
  compliance?: Record<string, unknown>;
}): NormalizedSurfaceDataModel {
  const { toolName, edition, title, subtitle, args, structuredContent, view, compliance = {} } =
    params;
  const degradedState = normalizeDegradedState(structuredContent, edition);
  const attribution = normalizeAttribution(structuredContent, edition);
  const confidenceSummary = normalizeConfidenceSummary(toolName, structuredContent, edition);

  return sanitizeValueForEdition(
    {
      toolName,
      edition,
      title,
      subtitle,
      inputs: args,
      result: structuredContent,
      view,
      compliance,
      degraded: degradedState.degraded,
      degradedReasons: degradedState.degradedReasons,
      degradedBannerText: degradedState.degradedBannerText,
      attribution,
      confidenceSummary,
    },
    edition,
  );
}
