import type { IntelEngine } from "../core/index.js";
import {
  GetWageByVisaStatusInputSchema,
  GetWageByVisaStatusOutputSchema,
} from "../types/intel.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { withToolSpan } from "../observability.js";

/**
 * intel_get_wage_by_visa_status ツールを登録する。
 * Register the intel_get_wage_by_visa_status tool.
 * Mendaftarkan tool intel_get_wage_by_visa_status.
 */
export function registerGetWageByVisaStatus(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
): void {
  server.registerTool(
    "intel_get_wage_by_visa_status",
    {
      title: "外国人労働者の賃金（在留資格別・年次推移）",
      description:
        "外国人労働者の在留資格区分別の所定内給与額（月給）と年次推移、CAGR を返す。" +
        " Returns scheduled monthly wage and annual trend (CAGR) by foreign worker visa-status category." +
        " Mengembalikan upah bulanan dan tren tahunan (CAGR) berdasarkan kategori status visa pekerja asing.",
      inputSchema: GetWageByVisaStatusInputSchema.shape,
      outputSchema: GetWageByVisaStatusOutputSchema.shape,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args: Record<string, unknown>) => {
      const parsed = GetWageByVisaStatusInputSchema.safeParse(args);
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
        "get_wage_by_visa_status",
        {
          visaStatus: String(parsed.data.visaStatus ?? "all"),
          fromYear: parsed.data.fromYear ?? 2019,
          toYear: parsed.data.toYear ?? "latest",
        },
        async () => {
          const result = await engine.getWageByVisaStatus(parsed.data);
          // 行データ自体は実測値。単年時はトレンド指標のみ missing として示す。
          // Row data itself is actual; trend fields are marked missing for single-year slices.
          // Data baris adalah aktual; bidang tren ditandai missing untuk potongan satu tahun.
          const distinctYears = new Set(result.rows.map((r) => r.year));
          const hasMultipleYears = distinctYears.size >= 2;
          const withAttribution = {
            ...result,
            attribution: {
              sourceId: "mhlw-wage-by-visa-status",
              source:
                "厚生労働省 賃金構造基本統計調査（外国人労働者第1表）/ MHLW Basic Survey on Wage Structure — Foreign Workers Table 1",
              sourceUrl:
                "https://www.mhlw.go.jp/toukei/itiran/roudou/chingin/kouzou/z2023/index.html",
              license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
              note:
                result.rows.length === 0
                  ? "該当する条件のデータがありません（2019 年以降が対象。特定技能は 2020 年から集計開始）。"
                  : "値は 6 月分の所定内給与額（月額）。所得税等控除前。超過労働手当を含まず。年間賞与は別途。",
            },
            confidence: {
              overall: (result.rows.length > 0 ? "actual" : "missing") as "actual" | "missing",
              perField: {
                monthlyWageYen: "actual" as const,
                ageAvgYears: "actual" as const,
                tenureAvgYears: "actual" as const,
                yoyGrowthRate: hasMultipleYears ? ("actual" as const) : ("missing" as const),
                cagr: hasMultipleYears ? ("actual" as const) : ("missing" as const),
              },
              methodology:
                "厚労省「賃金構造基本統計調査 外国人労働者第1表」を年次・在留資格別に手動キュレーションし、" +
                "前年比成長率および期間 CAGR を算出。",
            },
          };
          const validated = GetWageByVisaStatusOutputSchema.parse(withAttribution);

          return {
            content: [{ type: "text", text: JSON.stringify(validated, null, 2) }],
            structuredContent: validated,
          };
        },
      );
    },
  );
}
