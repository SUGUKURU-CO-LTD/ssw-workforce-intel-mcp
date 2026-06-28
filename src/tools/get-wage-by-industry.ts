import type { IntelEngine } from "../core/index.js";
import {
  GetWageByIndustryInputSchema,
  GetWageByIndustryOutputSchema,
} from "../types/intel.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { withToolSpan } from "../observability.js";

/**
 * intel_get_wage_by_industry ツールを登録する。
 * Register the intel_get_wage_by_industry tool.
 * Mendaftarkan tool intel_get_wage_by_industry.
 */
export function registerGetWageByIndustry(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
): void {
  server.registerTool(
    "intel_get_wage_by_industry",
    {
      title: "外国人労働者の産業別賃金",
      description:
        "外国人労働者の産業別 所定内給与額（月給・推計年収・平均年齢・平均勤続年数）を返す。" +
        " Returns scheduled monthly wage and estimated annual income for foreign workers by industry." +
        " Mengembalikan upah bulanan dan estimasi pendapatan tahunan untuk pekerja asing per industri.",
      inputSchema: GetWageByIndustryInputSchema.shape,
      outputSchema: GetWageByIndustryOutputSchema.shape,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args: Record<string, unknown>) => {
      const parsed = GetWageByIndustryInputSchema.safeParse(args);
      if (!parsed.success) {
        return {
          content: [
            {
              type: "text",
              text: `入力エラー: ${parsed.error.message} / Input error: ${parsed.error.message}`,
            },
          ],
          isError: true,
        };
      }

      return withToolSpan(
        "get_wage_by_industry",
        {
          industry: String(parsed.data.industry ?? "all"),
          year: parsed.data.year ?? "latest",
        },
        async () => {
          const result = await engine.getWageByIndustry(parsed.data);
          const withAttribution = {
            ...result,
            attribution: {
              sourceId: "mhlw-wage-by-industry-foreign",
              source:
                "厚生労働省 賃金構造基本統計調査（外国人労働者第1表）/ MHLW Basic Survey on Wage Structure — Foreign Workers Table 1",
              sourceUrl:
                "https://www.mhlw.go.jp/toukei/itiran/roudou/chingin/kouzou/z2023/index.html",
              license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
              note:
                result.rows.length === 0
                  ? "指定された条件に合致する産業データがありません。バンドル CSV の対象産業をご確認ください: data/wage-by-industry-foreign.csv"
                  : "推計年収 = 月給 × 12（賞与は含みません）。表章記号 X（標本誤差大）の産業は除外。",
            },
            confidence: {
              overall: (result.rows.length > 0 ? "actual" : "missing") as "actual" | "missing",
              perField: {
                monthlyWageYen: "actual" as const,
                estimatedAnnualIncomeYen: "estimated" as const,
                ageAvgYears: "actual" as const,
                tenureAvgYears: "actual" as const,
              },
              methodology:
                "外国人労働者第1表（産業大分類別・男女計）を採用。推計年収は月給×12 の単純概算で、" +
                "賞与（年間特別給与）は含まれない点に注意。",
            },
          };
          const validated = GetWageByIndustryOutputSchema.parse(withAttribution);

          return {
            content: [{ type: "text", text: JSON.stringify(validated, null, 2) }],
            structuredContent: validated,
          };
        },
      );
    },
  );
}
