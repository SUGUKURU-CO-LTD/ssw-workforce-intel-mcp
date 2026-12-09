import {
  type IntelEngine,
  JSIC_FOREIGN_WAGE_CATEGORIES,
  resolveWageIndustryMapping,
  SSW_INDUSTRY_NAMES,
} from "../core/index.js";
import {
  GetWageByIndustryInputSchema,
  GetWageByIndustryOutputSchema,
} from "../types/intel.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerStandardTool } from "./register-standard-tool.js";

/**
 * intel_get_wage_by_industry ツールを登録する。
 */
export function registerGetWageByIndustry(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
): void {
  registerStandardTool(server, {
    name: "intel_get_wage_by_industry",
    title: "外国人労働者 産業別賃金 / Foreign Worker Wages by Industry",
    description:
      "外国人労働者の産業別 所定内月給・推計年収を返す（特定技能19分野はJSIC大分類または特定技能全国ベンチマークへ自動対応）。" +
      " Returns foreign worker monthly wages by industry across JSIC categories and all 19 SSW fields.",
    inputSchema: GetWageByIndustryInputSchema,
    outputSchema: GetWageByIndustryOutputSchema,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    spanName: "get_wage_by_industry",
    spanAttributes: (args) => ({
      industry: String(args.industry ?? "all"),
      year: args.year ?? "latest",
    }),
    handler: async (args) => {
      const mapping = args.industry ? resolveWageIndustryMapping(args.industry) : null;
      if (mapping?.type === "unknown") {
        return {
          isError: true as const,
          error: {
            message: `産業・分野「${args.industry}」を特定できません。 / Unrecognized industry "${args.industry}".`,
            candidates: [...SSW_INDUSTRY_NAMES, ...JSIC_FOREIGN_WAGE_CATEGORIES],
          },
        };
      }

      const result = await engine.getWageByIndustry(args);
      const missingData = result.rows.length === 0;
      const isBenchmarkFallback = mapping?.type === "ssw_benchmark";
      const matchedCategory =
        mapping?.type === "jsic"
          ? mapping.jsicCategory
          : isBenchmarkFallback
            ? "特定技能（全国平均ベンチマーク）"
            : undefined;

      const note = missingData
        ? "指定された条件に合致する産業データがありません。"
        : isBenchmarkFallback
          ? `特定技能「${mapping.sswIndustry}」は外国人労働者第1表の産業大分類に単独公表区分がないため、同調査の「特定技能」全国平均ベンチマーク（${result.rows[0]?.year ?? result.year}年）を返却しています。推計年収 = 月給 × 12。`
          : mapping?.type === "jsic" && mapping.sswIndustry
            ? `特定技能「${mapping.sswIndustry}」を JSIC 大分類「${mapping.jsicCategory}」に対応付けて返却しています。推計年収 = 月給 × 12（賞与別途）。`
            : "推計年収 = 月給 × 12（賞与は含みません）。表章記号 X（標本誤差大）の産業は除外。";

      return {
        ...result,
        ...(matchedCategory ? { matchedCategory } : {}),
        degraded: missingData,
        degradedReasons: missingData
          ? ["指定条件に合致する産業別賃金データが 0 件です / No matching industry wage rows"]
          : [],
        attribution: {
          sourceId: "mhlw-wage-by-industry-foreign",
          source:
            "厚生労働省 賃金構造基本統計調査（外国人労働者第1表）/ MHLW Basic Survey on Wage Structure — Foreign Workers Table 1",
          sourceUrl: "https://www.mhlw.go.jp/toukei/itiran/roudou/chingin/kouzou/z2025/index.html",
          license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
          note,
        },
        confidence: {
          overall: missingData
            ? ("missing" as const)
            : isBenchmarkFallback
              ? ("estimated" as const)
              : ("actual" as const),
          perField: {
            monthlyWageYen: isBenchmarkFallback ? ("estimated" as const) : ("actual" as const),
            estimatedAnnualIncomeYen: "estimated" as const,
            ageAvgYears: isBenchmarkFallback ? ("estimated" as const) : ("actual" as const),
            tenureAvgYears: isBenchmarkFallback ? ("estimated" as const) : ("actual" as const),
          },
          methodology:
            "外国人労働者第1表（産業大分類別・男女計）を採用。非対象分野は特定技能全国平均ベンチマークで補完。",
        },
      };
    },
  });
}
