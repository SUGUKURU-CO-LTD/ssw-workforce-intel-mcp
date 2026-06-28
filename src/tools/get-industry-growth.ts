import type { IntelEngine } from "../core/index.js";
import {
  GetIndustryGrowthInputSchema,
  GetIndustryGrowthOutputSchema,
} from "../types/intel.js";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { UI_URIS } from "../mcp-server.js";
import { withToolSpan } from "../observability.js";

/**
 * intel_get_industry_growth ツールを登録する。
 * Register the intel_get_industry_growth tool.
 * Mendaftarkan tool intel_get_industry_growth.
 */
export function registerGetIndustryGrowth(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
  isCsvFallback = false,
): void {
  registerAppTool(
    server,
    "intel_get_industry_growth",
    {
      description:
        "特定技能分野の年次成長トレンドと CAGR を返す。" +
        " Returns annual growth trend and CAGR for a special skilled worker industry." +
        " Mengembalikan tren pertumbuhan tahunan dan CAGR untuk industri pekerja berkeahlian khusus.",
      inputSchema: GetIndustryGrowthInputSchema.shape,
      outputSchema: GetIndustryGrowthOutputSchema.shape,
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: UI_URIS.gapDashboard } },
    },
    async (args: Record<string, unknown>) => {
      const sanitized = args;
      const parsed = GetIndustryGrowthInputSchema.safeParse(sanitized);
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
        "get_industry_growth",
        {
          industry: String(parsed.data.industry ?? "all"),
          prefecture: String(parsed.data.prefecture ?? "all"),
        },
        async () => {
          const result = await engine.getIndustryGrowth(parsed.data);
          // 時系列データの有無で信頼度を判定
          // Determine confidence based on time series availability
          // Tentukan kepercayaan berdasarkan ketersediaan data deret waktu
          const hasTimeSeries = result.rows.filter((r) => r.sswCount > 0).length > 1;
          // バンドル CSV は全国合計のみ。prefecture が指定された場合の挙動を明記する。
          // The bundled CSV stores nationwide totals only; explain the behaviour when a prefecture is set.
          // CSV bundel hanya menyimpan total nasional; jelaskan perilaku saat prefektur ditentukan.
          const prefectureSpecified = Boolean(parsed.data.prefecture);
          const note = hasTimeSeries
            ? "MOJ 半期公表値（12月末速報値）の時系列を集計。最新年は e-Stat または公表 PDF。"
            : prefectureSpecified
              ? "都道府県別の過年度データはバンドル CSV に未収録です。全国合計（prefecture を省略）で再実行してください。"
              : "対象分野の過年度データが未収録です。data/ssw-stats-historical.csv に追記してください。";
          const withAttribution = {
            ...result,
            attribution: {
              source:
                "出入国在留管理庁 特定技能在留外国人数（公表値）/ ISA SSW Resident Counts (press release)",
              sourceUrl: "https://www.moj.go.jp/isa/applications/ssw/nyuukokukanri07_00215.html",
              license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
              note,
            },
            confidence: {
              overall: hasTimeSeries ? ("actual" as const) : ("estimated" as const),
              perField: {
                sswCount: hasTimeSeries ? ("actual" as const) : ("estimated" as const),
                yoyGrowthRate: hasTimeSeries ? ("actual" as const) : ("missing" as const),
                cagr: hasTimeSeries ? ("actual" as const) : ("missing" as const),
              },
              methodology: hasTimeSeries
                ? "MOJ 公表値（年次 12月末速報値）の時系列から実 YoY 成長率と CAGR を算出。"
                : "単一スナップショットのみ。疑似トレンドは最新年のみ実データ、他年度はゼロ埋め。",
            },
          };
          const validated = GetIndustryGrowthOutputSchema.parse(withAttribution);

          const displayOutput = isCsvFallback
            ? {
                ...validated,
                degraded: true,
                degradedReasons: [
                  "e-Stat API 失敗 → CSV にフォールバックしました / e-Stat API failed, fell back to CSV / API e-Stat gagal, fallback ke CSV",
                ],
              }
            : validated;

          return {
            content: [{ type: "text", text: JSON.stringify(displayOutput, null, 2) }],
            structuredContent: validated,
          };
        },
      );
    },
  );
}
