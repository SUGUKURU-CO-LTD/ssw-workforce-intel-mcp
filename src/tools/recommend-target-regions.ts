import { type IntelEngine, normalizeIndustry } from "../core/index.js";
import {
  RecommendTargetRegionsInputSchema,
  RecommendTargetRegionsOutputSchema,
} from "../types/intel.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { UI_URIS } from "../mcp-server.js";
import {
  getEStatFallbackStatus,
  mergeDegradedState,
  registerStandardTool,
} from "./register-standard-tool.js";

/**
 * intel_recommend_target_regions ツールを登録する。
 */
export function registerRecommendTargetRegions(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
  isCsvFallback = false,
): void {
  registerStandardTool(server, {
    name: "intel_recommend_target_regions",
    title: "進出推奨地域ランキング / Target Region Recommendations",
    description:
      "ギャップスコアに基づき進出優先度の高い都道府県上位N件を推奨する。" +
      " Recommends top N target prefectures ranked by gap score and estimated demand.",
    inputSchema: RecommendTargetRegionsInputSchema,
    outputSchema: RecommendTargetRegionsOutputSchema,
    annotations: {
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    ui: { resourceUri: UI_URIS.marketMap },
    spanName: "recommend_target_regions",
    spanAttributes: (args) => ({ industry: String(args.industry ?? "all") }),
    handler: async (args) => {
      const indNorm = normalizeIndustry(args.industry);
      if (!indNorm.ok) {
        return {
          isError: true as const,
          error: { message: indNorm.error, candidates: indNorm.candidates },
        };
      }
      const result = await engine.recommendTargetRegions({
        ...args,
        industry: indNorm.value,
      });
      const estatStatus = getEStatFallbackStatus(engine, isCsvFallback);
      const degradedState = mergeDegradedState(result.degraded, result.degradedReasons, [
        estatStatus.isFallback ? estatStatus.reason : undefined,
      ]);

      return {
        ...result,
        ...degradedState,
        attribution: {
          source: "Workforce Intel（出入国在留管理庁・農林水産省データ合成）",
          sourceUrl: "https://www.moj.go.jp/isa/policies/statistics/toukei_ichiran_touroku.html",
          license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
          note: "ギャップスコアは複合指標。推奨は参考情報であり投資判断の根拠にはなりません。",
        },
        confidence: {
          overall: degradedState.degraded ? ("degraded" as const) : ("mixed" as const),
          perField: {
            sswCount: "actual" as const,
            gapScore: "estimated" as const,
            estimatedDemand: "estimated" as const,
            laborGap: "estimated" as const,
          },
          methodology:
            "SSW 在留者数は実測値。ギャップスコアは実測 SSW + 2025年農林業センサス/労働統計の複合指標。需要推計は現状ギャップの 10% 増分仮定。",
        },
      };
    },
  });
}
