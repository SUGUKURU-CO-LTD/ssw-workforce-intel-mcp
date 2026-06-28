import type { IntelEngine } from "../core/index.js";
import {
  GetWageByIndustryTenureInputSchema,
  GetWageByIndustryTenureOutputSchema,
} from "../types/intel.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { withToolSpan } from "../observability.js";

/**
 * intel_get_wage_by_industry_tenure ツールを登録する。
 * Register the intel_get_wage_by_industry_tenure tool.
 * Mendaftarkan tool intel_get_wage_by_industry_tenure.
 */
export function registerGetWageByIndustryTenure(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
): void {
  server.registerTool(
    "intel_get_wage_by_industry_tenure",
    {
      title: "業界×勤続年数別 平均賃金（一般労働者）",
      description:
        "一般労働者（男女計・学歴計）の産業×勤続年数階級別 所定内給与額（月給）を返す。" +
        " Returns scheduled monthly wage by industry and tenure-year bracket for general workers." +
        " Mengembalikan upah bulanan per industri dan kelas masa kerja untuk pekerja umum.",
      inputSchema: GetWageByIndustryTenureInputSchema.shape,
      outputSchema: GetWageByIndustryTenureOutputSchema.shape,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args: Record<string, unknown>) => {
      const parsed = GetWageByIndustryTenureInputSchema.safeParse(args);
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
        "get_wage_by_industry_tenure",
        {
          industry: String(parsed.data.industry ?? "all-industries"),
          year: parsed.data.year ?? "latest",
        },
        async () => {
          const result = await engine.getWageByIndustryTenure(parsed.data);
          const requestedSpecificIndustry = Boolean(parsed.data.industry);
          const matchedAny = result.rows.length > 0;
          const note = !matchedAny
            ? "指定された産業の勤続年数別データがバンドル CSV に未収録です。" +
              "data/wage-by-industry-tenure.csv に追記するか、産業を未指定（産業計）でお試しください。"
            : requestedSpecificIndustry
              ? "本 CSV は厚労省「賃金構造基本統計調査」概況の主要表に基づく抜粋です。" +
                "産業中分類の細密データは e-Stat 第2表（Excel）を参照してください。"
              : "産業計（all industries）の勤続年数階級別 月給を返却。年間賞与は別表のため null。";
          const withAttribution = {
            ...result,
            attribution: {
              sourceId: "estat-wage-structure",
              source:
                "厚生労働省 賃金構造基本統計調査 結果の概況 / MHLW Basic Survey on Wage Structure — Summary",
              sourceUrl:
                "https://www.mhlw.go.jp/toukei/itiran/roudou/chingin/kouzou/z2023/index.html",
              license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
              note,
            },
            confidence: {
              overall: (matchedAny ? "actual" : "missing") as "actual" | "missing",
              perField: {
                monthlyWageYen: "actual" as const,
                annualBonusYen: "missing" as const,
                estimatedAnnualIncomeYen: "missing" as const,
              },
              methodology:
                "概況の勤続年数別表（男女計・学歴計・産業計）を採用。" +
                "産業中分類クロス（業界 × 勤続）は CSV に追加された行数の範囲で返却。",
            },
          };
          const validated = GetWageByIndustryTenureOutputSchema.parse(withAttribution);

          return {
            content: [{ type: "text", text: JSON.stringify(validated, null, 2) }],
            structuredContent: validated,
          };
        },
      );
    },
  );
}
