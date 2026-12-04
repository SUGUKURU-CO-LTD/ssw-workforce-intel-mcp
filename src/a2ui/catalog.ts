/**
 * Edition-Aware A2UI v1.0 Trusted Component & Action Catalog.
 *
 * Enforces strict Zero-Leak isolation when `edition === "public"`:
 * ZERO proprietary or internal strings may appear in public catalog definitions,
 * surface templates, or DataModel values.
 */

import type { McpEdition } from "../core/index.js";
import { A2UI_MIME_TYPE, A2UI_VERSION } from "./schema.js";

export const BASIC_CATALOG_ID =
  "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json" as const;

export const SUGUKURU_WORKFORCE_CATALOG_ID =
  "https://sugu-kuru.co.jp/a2ui/v1/workforce-catalog.json" as const;

export const PUBLIC_WORKFORCE_CATALOG_ID =
  "urn:japan-foreign-workforce-data:a2ui:v1:catalog" as const;

/**
 * Forbidden substrings that MUST NEVER appear in any `MCP_EDITION=public` output.
 * Mirrors `scripts/verify-public-release.ts`.
 */
export const PUBLIC_FORBIDDEN_PATTERNS = [
  "drapt",
  "aios",
  "SugukuruOS",
  "ras-api",
  "zip-builder",
  "admin-web",
  "drapt_design",
  "sugukuru-data",
  "sugukuru-contracts",
  "スグクル",
  "Sugukuru",
  "クレモ",
  "ヨファ",
  "吉原",
  "ラジュ",
] as const;

const PUBLIC_TEXT_REPLACEMENTS: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /https?:\/\/github\.com\/SUGUKURU-CO-LTD\/[^\s"'<>]+/gi,
    "https://www.moj.go.jp/isa/applications/ssw/nyuukokukanri07_00215.html",
  ],
  [/sugukuru-contracts\.json/gi, "sending-org-capacity-model.json"],
  [/スグクル株式会社/g, "登録支援機関・派遣元事業者"],
  [/スグクル提携のロンボクLPK/g, "海外教育訓練機関（LPK等）"],
  [/スグクル/g, "登録支援機関・派遣元事業者"],
  [/SugukuruOS/gi, "WorkforceOS"],
  [/sugukuru-data/gi, "workforce-data"],
  [/sugukuru-contracts/gi, "workforce-contracts"],
  [/Sugukuru/gi, "Workforce"],
  [/drapt_design/gi, "design-system"],
  [/drapt/gi, "internal-app"],
  [/zip-builder/gi, "document-builder"],
  [/admin-web/gi, "portal-web"],
  [/ras-api/gi, "backend-api"],
  [/aios/gi, "platform"],
  [/クレモ/g, "担当者"],
  [/ヨファ/g, "担当者"],
  [/吉原/g, "担当者"],
  [/ラジュ/g, "担当者"],
];

/**
 * Scans any JSON-serializable value for forbidden proprietary strings.
 */
export function findPublicEditionLeaks(value: unknown): string[] {
  const serialized = typeof value === "string" ? value : JSON.stringify(value);
  if (!serialized) return [];
  const lower = serialized.toLowerCase();
  return PUBLIC_FORBIDDEN_PATTERNS.filter((kw) => lower.includes(kw.toLowerCase()));
}

/**
 * Sanitizes a string for `public` edition so zero forbidden patterns remain.
 */
export function sanitizeStringForEdition(text: string, edition: McpEdition): string {
  if (edition !== "public") return text;
  let cleaned = text;
  for (const [pattern, replacement] of PUBLIC_TEXT_REPLACEMENTS) {
    cleaned = cleaned.replace(pattern, replacement);
  }
  return cleaned;
}

/**
 * Recursively sanitizes any structured value (strings, arrays, plain objects)
 * when `edition === "public"`. Returns the input untouched in `"sugukuru"` edition.
 */
export function sanitizeValueForEdition<T>(value: T, edition: McpEdition): T {
  if (edition !== "public") return value;
  if (typeof value === "string") {
    return sanitizeStringForEdition(value, edition) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValueForEdition(item, edition)) as unknown as T;
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const safeKey = sanitizeStringForEdition(k, edition);
      out[safeKey] = sanitizeValueForEdition(v, edition);
    }
    return out as T;
  }
  return value;
}

export function getWorkforceCatalogId(edition: McpEdition): string {
  return edition === "public" ? PUBLIC_WORKFORCE_CATALOG_ID : SUGUKURU_WORKFORCE_CATALOG_ID;
}

export interface WorkforceCatalogComponentSpec {
  id: string;
  title: string;
  description: string;
  fallbackBasicComponent: string;
  requiredBindings: readonly string[];
  guardrails?: readonly string[];
}

export interface WorkforceCatalogActionSpec {
  name: string;
  title: string;
  description: string;
  targetTool: string;
  contextFields: readonly string[];
}

export interface WorkforceA2uiCatalog {
  version: typeof A2UI_VERSION;
  mimeType: typeof A2UI_MIME_TYPE;
  catalogId: string;
  extendsCatalogId: typeof BASIC_CATALOG_ID;
  edition: McpEdition;
  title: string;
  description: string;
  components: Record<string, WorkforceCatalogComponentSpec>;
  functions: Record<string, { description: string; args: readonly string[] }>;
  actions: Record<string, WorkforceCatalogActionSpec>;
}

export function getWorkforceCatalog(edition: McpEdition): WorkforceA2uiCatalog {
  const isPublic = edition === "public";
  const catalog: WorkforceA2uiCatalog = {
    version: A2UI_VERSION,
    mimeType: A2UI_MIME_TYPE,
    catalogId: getWorkforceCatalogId(edition),
    extendsCatalogId: BASIC_CATALOG_ID,
    edition,
    title: isPublic
      ? "Japan Foreign Workforce Wage & Pricing Data A2UI Catalog"
      : "Sugukuru Workforce & Dispatch Intelligence A2UI Catalog",
    description: isPublic
      ? "Trusted A2UI v1.0 domain component and action catalog for Japan foreign workforce statistics, dispatch unit economics, seasonal relay planning, leadtime schedules, and statutory compliance."
      : "Trusted A2UI v1.0 domain component and action catalog for Sugukuru SSW workforce intelligence, agricultural dispatch unit economics, zero-standby seasonal relay optimization, leadtime planning, and statutory compliance.",
    components: {
      PricingSimulatorCard: {
        id: "PricingSimulatorCard",
        title: "派遣単価・ユニットエコノミクス シミュレーターカード",
        description:
          "Monthly unit economics card displaying recommended billing rate B*, Worker Dispatch Act Art. 23(5) disclosed margin rate, Labor Standards Act Art. 26 standby allowance, FY2026 minimum wage guard, and client ROI.",
        fallbackBasicComponent: "Card",
        requiredBindings: [
          "/result/recommendedBillingRateYen",
          "/result/disclosedMarginRate",
          "/result/kyugyoTeateMonthlyYen",
          "/compliance/minWageViolation",
          "/compliance/minWage2026Yen",
          "/compliance/roshiKyoteiNotice",
          "/result/farmerRoi",
        ],
        guardrails: [
          "FY2026 minimum wage check disables quote confirmation when minWageViolation === true",
          "Labor Standards Act Art. 12/26 standby allowance disclosure",
          "Worker Dispatch Act Art. 23(5) margin rate & Art. 30-4 roshi-kyotei notice",
        ],
      },
      RelayMatrix12M: {
        id: "RelayMatrix12M",
        title: "12か月リレー稼働率マトリクス",
        description:
          "12-month before/after utilization matrix and seasonal relay pair list with saved standby allowance and 14-day dispatch_change filing alerts.",
        fallbackBasicComponent: "List",
        requiredBindings: [
          "/result/relayPairs",
          "/result/monthlyUtilizationForecast",
          "/result/totalSavedKyugyoTeateYen",
          "/result/complianceActions",
          "/result/portfolioMixRecommendation",
        ],
        guardrails: ["ISA dispatch_change notification required within 14 days after transferDate"],
      },
      LeadtimeGantt: {
        id: "LeadtimeGantt",
        title: "採用・在留申請リードタイム逆算ガント",
        description:
          "Reverse-scheduled recruitment leadtime chart across overseas LPK, domestic transfer, and internal relay tracks with regional ISA bureau COE days and Feb-Apr peak buffer.",
        fallbackBasicComponent: "List",
        requiredBindings: [
          "/result/tracks",
          "/result/recommendedTrack",
          "/result/lpkCapacityStatus",
        ],
        guardrails: [
          "domestic_transfer: work prohibited until ISA status-change approval",
          "internal_relay: dispatch_change notification required within 14 days after startDate",
        ],
      },
      JapanCartogram47: {
        id: "JapanCartogram47",
        title: "全国47都道府県 カートグラム・ランキング",
        description:
          "47-prefecture regional gap score, SSW headcount, and branch priority visualization with ranked drill-down cards.",
        fallbackBasicComponent: "List",
        requiredBindings: ["/view/rows"],
      },
      BranchAxisRadar: {
        id: "BranchAxisRadar",
        title: "支部候補 多次元スコアレーダー",
        description:
          "Multi-axis radar and breakdown view supporting both v2/v3 7-axis branch scores and v1 4-factor branch scores.",
        fallbackBasicComponent: "Card",
        requiredBindings: ["/view/candidates", "/view/topCandidate"],
      },
      SubsidyCatalogCard: {
        id: "SubsidyCatalogCard",
        title: "FY2026 公的補助金・助成金カタログカード",
        description:
          "Curated FY2026 MAFF/MHLW subsidy catalog and live J-Grants search results paired with mandatory statutory disclaimer.",
        fallbackBasicComponent: "List",
        requiredBindings: [
          "/result/officialReferenceCatalog",
          "/result/subsidies",
          "/compliance/disclaimer",
        ],
        guardrails: [
          "Non-removable statutory disclaimer under Social Insurance Labor Consultant Act & Administrative Scrivener Act",
        ],
      },
      ComplianceGuardBanner: {
        id: "ComplianceGuardBanner",
        title: "法令遵守・縮退警告バナー",
        description:
          "High-visibility compliance, minimum wage violation, statutory disclaimer, and degraded-mode warning banner.",
        fallbackBasicComponent: "Card",
        requiredBindings: ["/degraded", "/degradedReasons"],
      },
      AttributionFooter: {
        id: "AttributionFooter",
        title: "公式統計データ帰属フッター",
        description:
          "Official data source, license, reference date, and confidence summary footer required on every surface.",
        fallbackBasicComponent: "Card",
        requiredBindings: ["/attribution/source", "/attribution/license", "/attribution/asOf"],
      },
    },
    functions: {
      not: {
        description: "Boolean logical negation used in @checks conditions.",
        args: ["value"],
      },
      eq: {
        description: "Strict equality comparison for declarative validation rules.",
        args: ["left", "right"],
      },
      gte: {
        description: "Greater-than-or-equal numeric comparison.",
        args: ["left", "right"],
      },
      formatYen: {
        description: "Formats a numeric JPY amount with thousands separators.",
        args: ["value"],
      },
      formatPercent: {
        description: "Formats a 0..1 ratio as a percentage string.",
        args: ["value"],
      },
    },
    actions: {
      recalculate_economics: {
        name: "recalculate_economics",
        title: "ユニットエコノミクス再計算",
        description:
          "Re-runs intel_simulate_dispatch_unit_economics with updated wage, billing, standby, or margin parameters.",
        targetTool: "intel_simulate_dispatch_unit_economics",
        contextFields: [
          "prefecture",
          "municipality",
          "cropTypes",
          "hourlyRateYen",
          "billingRateYen",
          "targetNetMarginRate",
          "monthlyScheduledHours",
          "overtimeHoursMonthly",
          "expectedAnnualStandbyDays",
          "farmerAlternativeCostMonthlyYen",
          "expectedAvoidedCropLossYenMonthly",
        ],
      },
      auto_fix_min_wage: {
        name: "auto_fix_min_wage",
        title: "FY2026最低賃金へ自動補正",
        description:
          "Adjusts hourlyRateYen to at least the prefecture's FY2026 statutory minimum wage and re-runs intel_simulate_dispatch_unit_economics.",
        targetTool: "intel_simulate_dispatch_unit_economics",
        contextFields: [
          "prefecture",
          "minWage2026Yen",
          "hourlyRateYen",
          "cropTypes",
          "targetNetMarginRate",
          "expectedAnnualStandbyDays",
        ],
      },
      optimize_relay: {
        name: "optimize_relay",
        title: "リレー配置再最適化",
        description:
          "Re-runs intel_optimize_dispatch_relay with updated standby headcount, cohorts, and open deal demands.",
        targetTool: "intel_optimize_dispatch_relay",
        contextFields: [
          "standbyHeadcount",
          "activeSiteCohorts",
          "openDealDemands",
          "avgHourlyRateYen",
          "dailyHousingSupportFixedYen",
        ],
      },
      plan_leadtime: {
        name: "plan_leadtime",
        title: "リードタイム再逆算",
        description:
          "Re-runs intel_plan_recruitment_leadtime with updated targetStartDate, prefecture, headcount, or recruitment track.",
        targetTool: "intel_plan_recruitment_leadtime",
        contextFields: [
          "targetStartDate",
          "currentDate",
          "prefecture",
          "requestedCount",
          "track",
          "entryJapaneseLevel",
          "asatPassed",
        ],
      },
      refresh_tool: {
        name: "refresh_tool",
        title: "最新データで再取得",
        description: "Re-executes the backing MCP tool with its current arguments.",
        targetTool: "*",
        contextFields: ["toolName", "arguments"],
      },
    },
  };

  return sanitizeValueForEdition(catalog, edition);
}
