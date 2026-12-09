import type { IntelEngine } from "../core/index.js";
import {
  GetWageByVisaStatusInputSchema,
  GetWageByVisaStatusOutputSchema,
} from "../types/intel.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerStandardTool } from "./register-standard-tool.js";

/**
 * intel_get_wage_by_visa_status ツールを登録する。
 */
export function registerGetWageByVisaStatus(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
): void {
  registerStandardTool(server, {
    name: "intel_get_wage_by_visa_status",
    title: "外国人労働者 在留資格別賃金推移 / Foreign Worker Wages by Visa Status",
    description:
      "在留資格区分別の所定内月給・年次推移・CAGRを返す（厚労省 令和7年賃金構造基本統計調査対応）。" +
      " Returns foreign worker scheduled monthly wages, trends, and CAGR by visa status (through 2025).",
    inputSchema: GetWageByVisaStatusInputSchema,
    outputSchema: GetWageByVisaStatusOutputSchema,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    spanName: "get_wage_by_visa_status",
    spanAttributes: (args) => ({
      visaStatus: String(args.visaStatus ?? "all"),
      fromYear: args.fromYear ?? 2019,
      toYear: args.toYear ?? "latest",
    }),
    handler: async (args) => {
      const result = await engine.getWageByVisaStatus(args);
      const distinctYears = new Set(result.rows.map((r) => r.year));
      const hasMultipleYears = distinctYears.size >= 2;
      const missingData = result.rows.length === 0;

      return {
        ...result,
        degraded: missingData,
        degradedReasons: missingData
          ? ["該当する在留資格別賃金データが 0 件です / No matching visa-status wage rows"]
          : [],
        attribution: {
          sourceId: "mhlw-wage-by-visa-status",
          source:
            "厚生労働省 賃金構造基本統計調査（外国人労働者第1表・令和7年/2025年まで収録）/ MHLW Basic Survey on Wage Structure — Foreign Workers Table 1",
          sourceUrl: "https://www.mhlw.go.jp/toukei/itiran/roudou/chingin/kouzou/z2025/index.html",
          license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
          note: missingData
            ? "該当する条件のデータがありません（2019 年以降が対象。特定技能は 2020 年から集計開始）。"
            : "値は 6 月分の所定内給与額（月額）。所得税等控除前。超過労働手当・年間賞与は別途。",
        },
        confidence: {
          overall: missingData ? ("missing" as const) : ("actual" as const),
          perField: {
            monthlyWageYen: "actual" as const,
            ageAvgYears: "actual" as const,
            tenureAvgYears: "actual" as const,
            yoyGrowthRate: hasMultipleYears ? ("actual" as const) : ("missing" as const),
            cagr: hasMultipleYears ? ("actual" as const) : ("missing" as const),
          },
          methodology:
            "厚労省「賃金構造基本統計調査 外国人労働者第1表」（令和元年〜令和7年）を年次・在留資格別に集計し、前年比成長率および期間 CAGR を算出。",
        },
      };
    },
  });
}
