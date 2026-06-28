import type { IntelEngine } from "../core/index.js";
import {
  RecommendTargetRegionsInputSchema,
  RecommendTargetRegionsOutputSchema,
} from "../types/intel.js";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { UI_URIS } from "../mcp-server.js";
import { withToolSpan } from "../observability.js";

/**
 * intel_recommend_target_regions ツールを登録する。
 * Register the intel_recommend_target_regions tool.
 * Mendaftarkan tool intel_recommend_target_regions.
 */
export function registerRecommendTargetRegions(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
  isCsvFallback = false,
): void {
  registerAppTool(
    server,
    "intel_recommend_target_regions",
    {
      description:
        "ギャップスコアと市場空白度に基づき、新規進出すべき優先地域を上位 N 件推奨する。" +
        " Recommend top N priority regions for new market entry based on gap score and market whitespace." +
        " Rekomendasikan N wilayah prioritas teratas untuk masuk pasar baru berdasarkan skor gap dan ruang pasar.",
      inputSchema: RecommendTargetRegionsInputSchema.shape,
      outputSchema: RecommendTargetRegionsOutputSchema.shape,
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: UI_URIS.marketMap } },
    },
    async (args: Record<string, unknown>) => {
      const sanitized = args;
      const parsed = RecommendTargetRegionsInputSchema.safeParse(sanitized);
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
        "recommend_target_regions",
        { industry: String(parsed.data.industry ?? "all") },
        async () => {
          const result = await engine.recommendTargetRegions(parsed.data);
          const withAttribution = {
            ...result,
            attribution: {
              source: "Workforce Intel（出入国在留管理庁・厚生労働省データ合成）",
              sourceUrl:
                "https://www.moj.go.jp/isa/policies/statistics/toukei_ichiran_touroku.html",
              license: "政府標準利用規約（CC BY compatible）",
              note: "ギャップスコアは複合指標。推奨は参考情報であり投資判断の根拠にはなりません。",
            },
            confidence: {
              overall: "mixed" as const,
              perField: {
                sswCount: "actual" as const,
                gapScore: "estimated" as const,
                estimatedDemand: "estimated" as const,
                laborGap: "estimated" as const,
              },
              methodology:
                "SSW 在留者数は実測値。ギャップスコアは実測 SSW + 推計労働統計の複合指標。需要推計は 10% 増分仮定。",
            },
          };
          const validated = RecommendTargetRegionsOutputSchema.parse(withAttribution);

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
