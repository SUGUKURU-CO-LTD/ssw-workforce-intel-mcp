/**
 * Archetype 5: Statistical Tables, Quotas, Wages, Agricultural Output & Minimum Wage Premium
 * - `intel_get_ssw_stats`
 * - `intel_get_quota_status`
 * - `intel_get_competition_density`
 * - `intel_get_wage_by_visa_status`
 * - `intel_get_wage_by_industry`
 * - `intel_get_wage_by_industry_tenure`
 * - `intel_get_agricultural_output`
 * - `intel_get_minimum_wage_premium`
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

const STATS_TITLES: Record<string, { title: string; subtitle: string }> = {
  intel_get_ssw_stats: {
    title: "特定技能（SSW）在留者統計",
    subtitle: "出入国在留管理庁（ISA 2026-06）都道府県別・19分野別統計",
  },
  intel_get_quota_status: {
    title: "特定技能 受入見込数・残余枠ステータス",
    subtitle: "令和8年1月23日閣議決定（全19分野 805,700人 / 農業73,300人）対比",
  },
  intel_get_competition_density: {
    title: "登録支援機関 競合密度分析",
    subtitle: "出入国在留管理庁 登録支援機関登録簿（47都道府県）ベース",
  },
  intel_get_wage_by_visa_status: {
    title: "外国人労働者 在留資格別賃金推移",
    subtitle: "厚生労働省 賃金構造基本統計調査（令和7年 SSW 221,400円含む）",
  },
  intel_get_wage_by_industry: {
    title: "外国人労働者 産業別賃金スナップショット",
    subtitle: "厚生労働省 賃金構造基本統計調査（所定内給与・推計年収）",
  },
  intel_get_wage_by_industry_tenure: {
    title: "一般労働者 業界×勤続年数別 平均賃金",
    subtitle: "厚生労働省 賃金構造基本統計調査（勤続0年〜30+年階級）",
  },
  intel_get_agricultural_output: {
    title: "都道府県別 農業産出額・SSW1人あたり支払能力",
    subtitle: "農林水産省 令和6年（2024）生産農業所得統計確報 × SSW在留者クロス分析",
  },
  intel_get_minimum_wage_premium: {
    title: "FY2026 最低賃金プレミアム・最賃遵守チェック",
    subtitle: "令和7年（2025）SSW月給 ÷ 令和8年度（FY2026）地域別最低賃金月額",
  },
};

function buildStatsWageComponents(
  toolName: WorkforceToolName,
  edition: McpEdition,
): A2uiComponent[] {
  const domainCatalogId = getWorkforceCatalogId(edition);
  const isMinWage = toolName === "intel_get_minimum_wage_premium";
  const bodyIds = isMinWage
    ? ["stats-min-wage-alert", "stats-kpi-row", "stats-table-card"]
    : ["stats-kpi-row", "stats-table-card"];

  const chrome = buildSurfaceChrome({ toolName, edition, bodyIds });
  const components: A2uiComponent[] = [...chrome];

  if (isMinWage) {
    components.push(
      {
        id: "stats-min-wage-alert",
        component: "Card",
        child: "stats-min-wage-alert-text",
        visible: bind("/compliance/hasMinWageViolation"),
        "@catalogId": domainCatalogId,
        "@metadata": {
          domainComponent: "ComplianceGuardBanner",
          variant: "error",
          statutoryBasis: "最低賃金法・令和8年度（FY2026）地域別最低賃金",
        },
      },
      {
        id: "stats-min-wage-alert-text",
        component: "Text",
        text: bind("/compliance/minWageAlertText"),
        variant: "body",
      },
    );
  }

  components.push(
    {
      id: "stats-kpi-row",
      component: "Row",
      children: ["stats-kpi-1", "stats-kpi-2", "stats-kpi-3"],
    },
    ...buildKpiCardComponents("stats-kpi-1", "主要指標 1", "/view/kpi1Value", "/view/kpi1Label"),
    ...buildKpiCardComponents("stats-kpi-2", "主要指標 2", "/view/kpi2Value", "/view/kpi2Label"),
    ...buildKpiCardComponents("stats-kpi-3", "主要指標 3", "/view/kpi3Value", "/view/kpi3Label"),
    {
      id: "stats-table-card",
      component: "Card",
      child: "stats-table-col",
    },
    {
      id: "stats-table-col",
      component: "Column",
      children: ["stats-table-heading", "stats-table-list"],
    },
    {
      id: "stats-table-heading",
      component: "Text",
      text: bind("/view/tableHeading"),
      variant: "h4",
    },
    {
      id: "stats-table-list",
      component: "List",
      children: templateChildren("/view/rows", "stats-row-item"),
    },
    {
      id: "stats-row-item",
      component: "Card",
      child: "stats-row-col",
    },
    {
      id: "stats-row-col",
      component: "Column",
      children: ["stats-row-primary", "stats-row-secondary"],
    },
    {
      id: "stats-row-primary",
      component: "Text",
      text: bind("primaryLine"),
      variant: "body",
    },
    {
      id: "stats-row-secondary",
      component: "Text",
      text: bind("secondaryLine"),
      variant: "caption",
    },
  );

  return components;
}

export const statsWageBuilder: ArchetypeBuilder = {
  tools: [
    "intel_get_ssw_stats",
    "intel_get_quota_status",
    "intel_get_competition_density",
    "intel_get_wage_by_visa_status",
    "intel_get_wage_by_industry",
    "intel_get_wage_by_industry_tenure",
    "intel_get_agricultural_output",
    "intel_get_minimum_wage_premium",
  ],

  buildTemplate(toolName: WorkforceToolName, edition: McpEdition, surfaceId: string) {
    const components = buildStatsWageComponents(toolName, edition);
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
    const meta = STATS_TITLES[toolName] ?? { title: "統計データテーブル", subtitle: "" };
    const rawRows = asArray<Record<string, unknown>>(structuredContent.rows);
    let view: Record<string, unknown>;
    let compliance: Record<string, unknown> = {};

    switch (toolName) {
      case "intel_get_ssw_stats": {
        const total = rawRows.reduce((s, r) => s + asNumber(r.count, 0), 0);
        const sorted = [...rawRows].sort((a, b) => asNumber(b.count) - asNumber(a.count));
        const top = sorted[0];
        view = {
          kpi1Label: "合計SSW在留者数",
          kpi1Value: formatCount(total),
          kpi2Label: "最多都道府県",
          kpi2Value: top ? `${asString(top.prefecture)} (${formatCount(asNumber(top.count))})` : "—",
          kpi3Label: "対象レコード数",
          kpi3Value: `${rawRows.length}件`,
          tableHeading: "都道府県別 SSW在留者一覧",
          rows: sorted.slice(0, 47).map((r, idx) => ({
            ...r,
            primaryLine: `#${idx + 1} ${asString(r.prefecture)} — ${formatCount(asNumber(r.count))}`,
            secondaryLine: `分野: ${asString(r.industry)} / 基準日: ${asString(r.asOf)}`,
          })),
        };
        break;
      }

      case "intel_get_quota_status": {
        const totalQuota = asNumber(structuredContent.totalQuota, 0);
        const totalCurrent = asNumber(structuredContent.totalCurrent, 0);
        const totalRate = asNumber(structuredContent.totalUtilizationRate, 0);
        view = {
          kpi1Label: "5年受入見込枠 合計",
          kpi1Value: formatCount(totalQuota),
          kpi2Label: "現在在留者数 合計",
          kpi2Value: formatCount(totalCurrent),
          kpi3Label: "全体枠消化率",
          kpi3Value: formatPercent(totalRate),
          tableHeading: "分野別 5年受入枠・残余枠ステータス",
          rows: rawRows.map((r) => ({
            ...r,
            primaryLine: `${asString(r.industry)} [${asString(r.urgencyLevel)}] — 消化率 ${formatPercent(asNumber(r.utilizationRate))}`,
            secondaryLine: `現在 ${formatCount(asNumber(r.currentCount))} / 5年枠 ${typeof r.fiveYearQuota === "number" ? formatCount(r.fiveYearQuota) : "未設定"} / 残余 ${typeof r.remaining === "number" ? formatCount(r.remaining) : "—"}`,
          })),
        };
        break;
      }

      case "intel_get_competition_density": {
        const totalOrgs = rawRows.reduce((s, r) => s + asNumber(r.supportOrgsCount, 0), 0);
        const undersupplied = rawRows.filter((r) => r.densityLevel === "undersupplied").length;
        view = {
          kpi1Label: "対象登録支援機関数 合計",
          kpi1Value: `${totalOrgs.toLocaleString("ja-JP")}機関`,
          kpi2Label: "供給不足地域（undersupplied）",
          kpi2Value: `${undersupplied}都道府県`,
          kpi3Label: "対象都道府県数",
          kpi3Value: `${rawRows.length}地域`,
          tableHeading: "都道府県別 登録支援機関 競合密度一覧",
          rows: rawRows.slice(0, 47).map((r) => ({
            ...r,
            primaryLine: `${asString(r.prefecture)} [${asString(r.densityLevel)}] — 支援機関 ${asNumber(r.supportOrgsCount)}社`,
            secondaryLine: `1機関あたりSSW: ${typeof r.sswCountPerOrg === "number" ? r.sswCountPerOrg.toFixed(1) : "—"} / 派遣会社実数: ${typeof r.dispatchCompaniesActual === "number" ? `${r.dispatchCompaniesActual}社` : "未接続"}`,
          })),
        };
        break;
      }

      case "intel_get_wage_by_visa_status": {
        const latestYear = rawRows.reduce((m, r) => Math.max(m, asNumber(r.year, 0)), 0);
        const sswLatest = rawRows.find((r) => r.visaStatus === "ssw" && asNumber(r.year) === latestYear);
        const cagrMap = (structuredContent.cagrByVisaStatus ?? {}) as Record<string, unknown>;
        const sswCagr = typeof cagrMap.ssw === "number" ? cagrMap.ssw : null;
        view = {
          kpi1Label: "最新調査年",
          kpi1Value: latestYear > 0 ? `${latestYear}年` : "—",
          kpi2Label: "最新 SSW所定内月給",
          kpi2Value: sswLatest ? formatYen(asNumber(sswLatest.monthlyWageYen)) : "—",
          kpi3Label: "SSW賃金 期間CAGR",
          kpi3Value: sswCagr !== null ? formatPercent(sswCagr) : "—",
          tableHeading: "在留資格区分別 所定内給与・年齢・勤続年数推移",
          rows: rawRows.slice(0, 50).map((r) => ({
            ...r,
            primaryLine: `${asNumber(r.year)}年 [${asString(r.visaStatus)}] — 月給 ${formatYen(asNumber(r.monthlyWageYen))}`,
            secondaryLine: `平均年齢 ${asNumber(r.ageAvgYears).toFixed(1)}歳 / 勤続 ${asNumber(r.tenureAvgYears).toFixed(1)}年 / 前年比 ${typeof r.yoyGrowthRate === "number" ? formatPercent(r.yoyGrowthRate) : "—"}`,
          })),
        };
        break;
      }

      case "intel_get_wage_by_industry": {
        const year = asNumber(structuredContent.year, 2025);
        const sorted = [...rawRows].sort(
          (a, b) => asNumber(b.monthlyWageYen) - asNumber(a.monthlyWageYen),
        );
        const top = sorted[0];
        view = {
          kpi1Label: "調査年",
          kpi1Value: `${year}年`,
          kpi2Label: "最高賃金産業",
          kpi2Value: top ? `${asString(top.industry)} (${formatYen(asNumber(top.monthlyWageYen))})` : "—",
          kpi3Label: "収録産業数",
          kpi3Value: `${rawRows.length}産業`,
          tableHeading: "産業別 外国人労働者賃金一覧",
          rows: sorted.map((r) => ({
            ...r,
            primaryLine: `${asString(r.industry)} — 月給 ${formatYen(asNumber(r.monthlyWageYen))}`,
            secondaryLine: `推計年収 ${formatYen(asNumber(r.estimatedAnnualIncomeYen))} / 平均年齢 ${asNumber(r.ageAvgYears).toFixed(1)}歳 / 勤続 ${asNumber(r.tenureAvgYears).toFixed(1)}年`,
          })),
        };
        break;
      }

      case "intel_get_wage_by_industry_tenure": {
        const year = asNumber(structuredContent.year, 2025);
        const maxWage = rawRows.reduce((m, r) => Math.max(m, asNumber(r.monthlyWageYen, 0)), 0);
        view = {
          kpi1Label: "調査年",
          kpi1Value: `${year}年`,
          kpi2Label: "最高勤続帯月給",
          kpi2Value: maxWage > 0 ? formatYen(maxWage) : "—",
          kpi3Label: "階級レコード数",
          kpi3Value: `${rawRows.length}件`,
          tableHeading: "業界×勤続年数階級別 平均賃金（一般労働者）",
          rows: rawRows.slice(0, 60).map((r) => ({
            ...r,
            primaryLine: `${asString(r.industry)} [勤続 ${asString(r.tenureBand)}年] — 月給 ${formatYen(asNumber(r.monthlyWageYen))}`,
            secondaryLine: `年間賞与 ${typeof r.annualBonusYen === "number" ? formatYen(r.annualBonusYen) : "—"} / 推計年収 ${typeof r.estimatedAnnualIncomeYen === "number" ? formatYen(r.estimatedAnnualIncomeYen) : "—"}`,
          })),
        };
        break;
      }

      case "intel_get_agricultural_output": {
        const perSsw = asArray<Record<string, unknown>>(structuredContent.perSswAnalysis);
        const totalMillion = rawRows.reduce((s, r) => s + asNumber(r.outputMillionYen, 0), 0);
        const topRow = rawRows[0];
        const usePerSsw = perSsw.length > 0;
        view = {
          kpi1Label: "対象農業産出額 合計",
          kpi1Value: `${Math.round(totalMillion / 100).toLocaleString("ja-JP")}億円`,
          kpi2Label: "最多産出都道府県",
          kpi2Value: topRow
            ? `${asString(topRow.prefecture)} (${Math.round(asNumber(topRow.outputMillionYen) / 100).toLocaleString("ja-JP")}億円)`
            : "—",
          kpi3Label: "対象都道府県数",
          kpi3Value: `${rawRows.length}地域`,
          tableHeading: usePerSsw
            ? "都道府県別 農業産出額 & SSW1人あたり産出額（支払能力指標）"
            : "都道府県別 農業産出額（令和6年確報）",
          rows: usePerSsw
            ? perSsw.slice(0, 47).map((r) => ({
                ...r,
                primaryLine: `#${asNumber(r.rank)} ${asString(r.prefecture)} — 産出額 ${Math.round(asNumber(r.outputMillionYen) / 100).toLocaleString("ja-JP")}億円`,
                secondaryLine: `農業SSW ${formatCount(asNumber(r.sswCount))} / SSW1人あたり産出額 ${typeof r.outputPerSswMillionYen === "number" ? `${r.outputPerSswMillionYen.toLocaleString("ja-JP")}百万円` : "—"}`,
              }))
            : rawRows.slice(0, 47).map((r, idx) => ({
                ...r,
                primaryLine: `#${idx + 1} ${asString(r.prefecture)} — ${Math.round(asNumber(r.outputMillionYen) / 100).toLocaleString("ja-JP")}億円`,
                secondaryLine: `対象年: ${asNumber(r.year)}年 / 県コード: ${asString(r.prefCode)}`,
              })),
        };
        break;
      }

      default: {
        // intel_get_minimum_wage_premium
        const metadata = (structuredContent.metadata ?? {}) as Record<string, unknown>;
        const violationCount = asNumber(
          metadata.violationCount,
          rawRows.filter((r) => asBoolean(r.minWageViolation, false)).length,
        );
        const sswMonthly =
          typeof structuredContent.sswMonthlyWageYen === "number"
            ? structuredContent.sswMonthlyWageYen
            : null;
        const hasViolation = violationCount > 0;
        compliance = {
          hasMinWageViolation: hasViolation,
          violationCount,
          fiscalYear: asNumber(metadata.fiscalYear, 2026),
          minWageAlertText: hasViolation
            ? `【FY2026最低賃金違反警告】${violationCount}都道府県で令和7年SSW全国平均月給が令和8年度地域別最低賃金月額（${asNumber(structuredContent.monthlyHours, 168)}h基準）を下回っています。個別賃金設計時は地域別最低賃金以上の設定が必須です。`
            : "対象全都道府県で最低賃金基準を満たしています。",
        };
        view = {
          kpi1Label: "基準 SSW月給（令和7年）",
          kpi1Value: sswMonthly !== null ? formatYen(sswMonthly) : "—",
          kpi2Label: "FY2026最賃未満 該当県数",
          kpi2Value: `${violationCount}県`,
          kpi3Label: "換算月間労働時間",
          kpi3Value: `${asNumber(structuredContent.monthlyHours, 168)}時間`,
          tableHeading: "都道府県別 FY2026最低賃金プレミアム・法令適合一覧",
          rows: rawRows.slice(0, 47).map((r) => {
            const violated = asBoolean(r.minWageViolation, false);
            return {
              ...r,
              primaryLine: `#${asNumber(r.rank)} ${asString(r.prefecture)} — 最賃 ${asNumber(r.minimumWageYen)}円/時 / プレミアム ${typeof r.premiumRate === "number" ? `${r.premiumRate.toFixed(3)}倍` : "—"} ${violated ? "【最賃未満警告】" : "【適合】"}`,
              secondaryLine: `最賃月額換算 ${formatYen(asNumber(r.minimumMonthlyYen))} / 発効日 ${asString(r.effectiveFrom)}`,
            };
          }),
        };
        break;
      }
    }

    const dataModel = buildBaseDataModel({
      toolName,
      edition,
      title: meta.title,
      subtitle: meta.subtitle,
      args,
      structuredContent,
      view,
      compliance,
    });

    return [buildUpdateDataModelMessage(surfaceId, dataModel, edition)];
  },
};
