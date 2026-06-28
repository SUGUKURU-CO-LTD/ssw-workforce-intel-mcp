import type { IntelEngine } from "../core/index.js";
import {
  ComparePrefecturesInputSchema,
  ComparePrefecturesOutputSchema,
} from "../types/intel.js";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { UI_URIS } from "../mcp-server.js";
import { withToolSpan } from "../observability.js";

/**
 * intel_compare_prefectures ツールを登録する。
 * Register the intel_compare_prefectures tool.
 * Mendaftarkan tool intel_compare_prefectures.
 */
export function registerComparePrefectures(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
  isCsvFallback = false,
): void {
  registerAppTool(
    server,
    "intel_compare_prefectures",
    {
      description:
        "複数の都道府県を指定した指標（ギャップスコア・SSW数・労働力ギャップ等）で比較ランキング化する。" +
        " Compare multiple prefectures by a specified metric (gap score, SSW count, labor gap, etc.)." +
        " Membandingkan beberapa prefektur berdasarkan metrik tertentu (skor gap, jumlah SSW, gap tenaga kerja, dll.).",
      inputSchema: ComparePrefecturesInputSchema.shape,
      outputSchema: ComparePrefecturesOutputSchema.shape,
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: UI_URIS.gapDashboard } },
    },
    async (args: Record<string, unknown>) => {
      const sanitized = args;
      const parsed = ComparePrefecturesInputSchema.safeParse(sanitized);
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
        "compare_prefectures",
        {
          industry: String(parsed.data.industry ?? "all"),
          metric: String(parsed.data.metric ?? "gapScore"),
        },
        async () => {
          const result = await engine.comparePrefectures(parsed.data);
          // 指標ごとの信頼度を判定
          // Determine confidence per metric
          // Tentukan kepercayaan per metrik
          const metricConfidence =
            parsed.data.metric === "sswCount" ? ("actual" as const) : ("mixed" as const);

          const withAttribution = {
            ...result,
            attribution: {
              source: "出入国在留管理庁 在留外国人統計 / Immigration Services Agency",
              sourceUrl:
                "https://www.moj.go.jp/isa/policies/statistics/toukei_ichiran_touroku.html",
              license: "政府標準利用規約（CC BY compatible）",
              asOf: result.asOf,
            },
            confidence: {
              overall: metricConfidence,
              perField: {
                sswCount: "actual" as const,
                gapScore: "estimated" as const,
                laborGap: "estimated" as const,
                supportOrgDensity: "estimated" as const,
              },
            },
          };
          const validated = ComparePrefecturesOutputSchema.parse(withAttribution);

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
