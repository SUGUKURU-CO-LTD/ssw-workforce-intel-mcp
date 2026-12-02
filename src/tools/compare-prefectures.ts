import type { IntelEngine } from "../core/index.js";
import {
  ComparePrefecturesInputSchema,
  ComparePrefecturesOutputSchema,
} from "../types/intel.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { UI_URIS } from "../mcp-server.js";
import {
  getEStatFallbackStatus,
  mergeDegradedState,
  registerStandardTool,
} from "./register-standard-tool.js";

/**
 * intel_compare_prefectures ツールを登録する。
 */
export function registerComparePrefectures(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
  isCsvFallback = false,
): void {
  registerStandardTool(server, {
    name: "intel_compare_prefectures",
    title: "都道府県比較",
    description:
      "複数の都道府県を指定した指標（ギャップスコア・SSW数・労働力ギャップ等）で比較ランキング化する。" +
      " Compare multiple prefectures by a specified metric (gap score, SSW count, labor gap, etc.)." +
      " Membandingkan beberapa prefektur berdasarkan metrik tertentu (skor gap, jumlah SSW, gap tenaga kerja, dll.).",
    inputSchema: ComparePrefecturesInputSchema,
    outputSchema: ComparePrefecturesOutputSchema,
    annotations: {
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    ui: {
      resourceUri: UI_URIS.gapDashboard,
      entrypoints: { aux_pane: true },
    },
    spanName: "compare_prefectures",
    spanAttributes: (args) => ({
      industry: String(args.industry ?? "all"),
      metric: String(args.metric ?? "gapScore"),
    }),
    handler: async (args) => {
      const result = await engine.comparePrefectures(args);
      const estatStatus = getEStatFallbackStatus(engine, isCsvFallback);
      const degradedState = mergeDegradedState(result.degraded, result.degradedReasons, [
        estatStatus.isFallback ? estatStatus.reason : undefined,
      ]);

      const metricConfidence =
        args.metric === "sswCount"
          ? ("actual" as const)
          : degradedState.degraded
            ? ("degraded" as const)
            : ("mixed" as const);

      return {
        ...result,
        ...degradedState,
        attribution: {
          source: "出入国在留管理庁 在留外国人統計 / Immigration Services Agency",
          sourceUrl: "https://www.moj.go.jp/isa/policies/statistics/toukei_ichiran_touroku.html",
          license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
          asOf: result.asOf,
        },
        confidence: {
          overall: metricConfidence,
          perField: {
            sswCount: "actual" as const,
            gapScore: "estimated" as const,
            laborGap: "estimated" as const,
            supportOrgDensity: result.confidence?.perField.supportOrgs ?? ("actual" as const),
          },
          ...(result.confidence?.methodology ? { methodology: result.confidence.methodology } : {}),
        },
      };
    },
  });
}
