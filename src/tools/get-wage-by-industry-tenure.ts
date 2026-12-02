import type { IntelEngine } from "../core/index.js";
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
    title: "業界×勤続年数別 平均賃金（一般労働者）",
    description:
      "一般労働者（男女計・学歴計）の産業×勤続年数階級別 所定内給与額（月給）を返す。" +
      " Returns scheduled monthly wage by industry and tenure-year bracket for general workers.",
    inputSchema: GetWageByIndustryTenureInputSchema,
    outputSchema: GetWageByIndustryTenureOutputSchema,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    spanName: "get_wage_by_industry_tenure",
    spanAttributes: (args) => ({
      industry: String(args.industry ?? "all-industries"),
      year: args.year ?? "latest",
    }),
    handler: async (args) => {
      const result = await engine.getWageByIndustryTenure(args);
      const requestedSpecificIndustry = Boolean(args.industry);
      const matchedAny = result.rows.length > 0;
      const note = !matchedAny
        ? "指定された産業の勤続年数別データがバンドル CSV に未収録です。data/wage-by-industry-tenure.csv を確認するか、産業を未指定（産業計）でお試しください。"
        : requestedSpecificIndustry
          ? "本 CSV は厚労省「賃金構造基本統計調査」概況の主要表に基づく抜粋です。産業中分類の細密データは e-Stat 第2表（Excel）を参照してください。"
          : "産業計（all industries）の勤続年数階級別 月給を返却。年間賞与は別表のため null。";

      return {
        ...result,
        degraded: !matchedAny,
        degradedReasons: !matchedAny
          ? ["指定された産業の勤続年数別データが未収録です / Industry tenure rows not found"]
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
          overall: matchedAny ? ("actual" as const) : ("missing" as const),
          perField: {
            monthlyWageYen: "actual" as const,
            annualBonusYen: "missing" as const,
            estimatedAnnualIncomeYen: "missing" as const,
          },
          methodology:
            "概況の勤続年数別表（男女計・学歴計・産業計）を採用。産業中分類クロス（業界 × 勤続）は CSV に収録された範囲で返却。",
        },
      };
    },
  });
}
