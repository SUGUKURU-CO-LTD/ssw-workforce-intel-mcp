import {
  type IntelEngine,
  JSIC_FOREIGN_WAGE_CATEGORIES,
  resolveWageIndustryMapping,
  SSW_INDUSTRY_NAMES,
} from "../core/index.js";
import {
  GetWageByIndustryTenureInputSchema,
  GetWageByIndustryTenureOutputSchema,
} from "../types/intel.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerStandardTool } from "./register-standard-tool.js";

/**
 * intel_get_wage_by_industry_tenure ツールを登録する。
 */
export function registerGetWageByIndustryTenure(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
): void {
  registerStandardTool(server, {
    name: "intel_get_wage_by_industry_tenure",
    title: "業界×勤続年数別 平均賃金 / Average Wage by Industry & Tenure",
    description:
      "一般労働者の勤続年数階級別（0年〜30年以上）所定内月給を返す（個別産業未収録時は「産業計」カーブへフォールバック）。" +
      " Returns general worker monthly wages by tenure bracket, falling back to all-industries curve when industry-specific cross-tab is unbundled.",
    inputSchema: GetWageByIndustryTenureInputSchema,
    outputSchema: GetWageByIndustryTenureOutputSchema,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    spanName: "get_wage_by_industry_tenure",
    spanAttributes: (args) => ({
      industry: String(args.industry ?? "all-industries"),
      year: args.year ?? "latest",
    }),
    handler: async (args) => {
      const mapping = args.industry ? resolveWageIndustryMapping(args.industry) : null;
      if (mapping?.type === "unknown") {
        return {
          isError: true as const,
          error: {
            message: `産業「${args.industry}」を特定できません。 / Unrecognized industry "${args.industry}".`,
            candidates: ["産業計", ...SSW_INDUSTRY_NAMES, ...JSIC_FOREIGN_WAGE_CATEGORIES],
          },
        };
      }

      const result = await engine.getWageByIndustryTenure(args);
      const matchedAny = result.rows.length > 0;
      const usedAllIndustriesFallback =
        Boolean(args.industry) &&
        mapping?.type !== "all_industries" &&
        matchedAny &&
        result.rows.every((r) => r.industry === "産業計");
      const matchedIndustry = result.rows[0]?.industry;

      const note = !matchedAny
        ? "該当年度の勤続年数別データが収録されていません。"
        : usedAllIndustriesFallback
          ? `「${args.industry}」の産業別×勤続年数クロス集計は未収録のため、厚労省公表の全国「産業計」賃金カーブ（matchedIndustry: "産業計"）を返却しています。`
          : "産業計（all industries）の勤続年数階級別 月給を返却。年間賞与は別表のため null。";

      return {
        ...result,
        ...(matchedIndustry ? { matchedIndustry } : {}),
        degraded: !matchedAny,
        degradedReasons: !matchedAny
          ? ["勤続年数別データが未収録です / Industry tenure rows not found"]
          : [],
        attribution: {
          sourceId: "estat-wage-structure",
          source:
            "厚生労働省 賃金構造基本統計調査 結果の概況 / MHLW Basic Survey on Wage Structure — Summary",
          sourceUrl: "https://www.mhlw.go.jp/toukei/itiran/roudou/chingin/kouzou/z2025/index.html",
          license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
          note,
        },
        confidence: {
          overall: !matchedAny
            ? ("missing" as const)
            : usedAllIndustriesFallback
              ? ("estimated" as const)
              : ("actual" as const),
          perField: {
            monthlyWageYen: "actual" as const,
            annualBonusYen: "missing" as const,
            estimatedAnnualIncomeYen: "missing" as const,
          },
          methodology:
            "概況の勤続年数別表（男女計・学歴計・産業計）を採用。個別産業クロス未収録時は「産業計」をフォールバック返却。",
        },
      };
    },
  });
}
