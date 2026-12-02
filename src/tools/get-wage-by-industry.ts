import type { IntelEngine } from "../core/index.js";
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
    title: "外国人労働者の産業別賃金",
    description:
      "外国人労働者の産業別 所定内給与額（月給・推計年収・平均年齢・平均勤続年数）を返す。" +
      " Returns scheduled monthly wage and estimated annual income for foreign workers by industry.",
    inputSchema: GetWageByIndustryInputSchema,
    outputSchema: GetWageByIndustryOutputSchema,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    spanName: "get_wage_by_industry",
    spanAttributes: (args) => ({
      industry: String(args.industry ?? "all"),
      year: args.year ?? "latest",
    }),
    handler: async (args) => {
      const result = await engine.getWageByIndustry(args);
      const missingData = result.rows.length === 0;

      return {
        ...result,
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
          note: missingData
            ? "指定された条件に合致する産業データがありません。バンドル CSV の対象産業をご確認ください: data/wage-by-industry-foreign.csv"
            : "推計年収 = 月給 × 12（賞与は含みません）。表章記号 X（標本誤差大）の産業は除外。",
        },
        confidence: {
          overall: missingData ? ("missing" as const) : ("actual" as const),
          perField: {
            monthlyWageYen: "actual" as const,
            estimatedAnnualIncomeYen: "estimated" as const,
            ageAvgYears: "actual" as const,
            tenureAvgYears: "actual" as const,
          },
          methodology:
            "外国人労働者第1表（産業大分類別・男女計）を採用。推計年収は月給×12 の単純概算で、賞与（年間特別給与）は含まれません。",
        },
      };
    },
  });
}
