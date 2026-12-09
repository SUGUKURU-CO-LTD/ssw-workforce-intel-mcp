import {
  type IntelEngine,
  normalizeIndustry,
  normalizePrefecture,
} from "../core/index.js";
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
    title: "都道府県比較ランキング / Prefecture Comparison",
    description:
      "2〜10都道府県をギャップスコア・SSW数・労働力ギャップ・支援機関密度で比較ランキング化する。" +
      " Ranks 2-10 prefectures by gapScore, sswCount, laborGap, or supportOrgDensity.",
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
      const indNorm = normalizeIndustry(args.industry);
      if (!indNorm.ok) {
        return {
          isError: true as const,
          error: { message: indNorm.error, candidates: indNorm.candidates },
        };
      }
      const normalizedPrefs: string[] = [];
      for (const rawPref of args.prefectures) {
        const prefNorm = normalizePrefecture(rawPref);
        if (!prefNorm.ok) {
          return {
            isError: true as const,
            error: { message: prefNorm.error, candidates: prefNorm.candidates },
          };
        }
        normalizedPrefs.push(prefNorm.value);
      }
      const result = await engine.comparePrefectures({
        ...args,
        industry: indNorm.value,
        prefectures: normalizedPrefs,
      });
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
