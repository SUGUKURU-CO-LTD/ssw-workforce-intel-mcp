import type { IntelEngine } from "../core/index.js";
import { GetSswStatsInputSchema, GetSswStatsOutputSchema } from "../types/intel.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { UI_URIS } from "../mcp-server.js";
import {
  getEStatFallbackStatus,
  mergeDegradedState,
  registerStandardTool,
} from "./register-standard-tool.js";

const DEFAULT_ATTRIBUTION = {
  source: "出入国在留管理庁 在留外国人統計",
  sourceUrl: "https://www.moj.go.jp/isa/policies/statistics/toukei_ichiran_touroku.html",
  license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
};

/**
 * intel_get_ssw_stats MCP tool の実装（MCP App 化、registerStandardTool 使用）。
 * riskLevel: R0（読み取り専用）
 */
export function registerGetSswStats(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
  isCsvFallback = false,
): void {
  registerStandardTool(server, {
    name: "intel_get_ssw_stats",
    title: "SSW 在留者統計",
    description:
      "特定技能在留者の都道府県別・分野別統計を取得する。Get per-prefecture SSW resident statistics. Mendapatkan statistik penduduk SSW per prefektur.",
    inputSchema: GetSswStatsInputSchema,
    outputSchema: GetSswStatsOutputSchema,
    annotations: {
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    ui: {
      resourceUri: UI_URIS.statsTable,
      entrypoints: { aux_pane: true },
    },
    spanName: "intel_get_ssw_stats",
    spanAttributes: (args) => ({
      "tool.industry": args.industry,
      "tool.csv_fallback": isCsvFallback,
    }),
    handler: async (args) => {
      const result = await engine.getSswStats(args);
      const estatStatus = getEStatFallbackStatus(engine, isCsvFallback);
      const degradedState = mergeDegradedState(result.degraded, result.degradedReasons, [
        estatStatus.isFallback ? estatStatus.reason : undefined,
      ]);

      return {
        ...result,
        ...degradedState,
        attribution: {
          ...DEFAULT_ATTRIBUTION,
          asOf: result.fetchedAt.slice(0, 10),
        },
        confidence: {
          overall: degradedState.degraded
            ? ("degraded" as const)
            : (result.confidence?.overall ?? ("actual" as const)),
          perField: {
            sswCount: result.rows.length > 0 ? ("actual" as const) : ("missing" as const),
          },
          methodology: estatStatus.isFallback
            ? "ISA 2026-06-30 公表値バンドル CSV フォールバックにより取得。"
            : "e-Stat API / ISA 在留外国人統計から取得。",
        },
      };
    },
  });
}
