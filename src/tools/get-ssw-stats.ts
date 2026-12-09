import {
  type IntelEngine,
  normalizeIndustry,
  normalizePrefecture,
} from "../core/index.js";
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
    title: "特定技能 在留者統計 / SSW Resident Statistics",
    description:
      "特定技能在留者の都道府県別・19分野別統計を返す（分野省略時は全19分野を集計）。" +
      " Returns SSW resident counts by prefecture and across all 19 industries (aggregates all 19 when industry is omitted).",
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
      "tool.industry": args.industry ?? "all",
      "tool.csv_fallback": isCsvFallback,
    }),
    handler: async (args) => {
      let industry: string | undefined;
      if (args.industry !== undefined) {
        const indNorm = normalizeIndustry(args.industry);
        if (!indNorm.ok) {
          return {
            isError: true as const,
            error: { message: indNorm.error, candidates: indNorm.candidates },
          };
        }
        industry = indNorm.value;
      }

      let prefecture: string | undefined;
      if (args.prefecture !== undefined) {
        const prefNorm = normalizePrefecture(args.prefecture);
        if (!prefNorm.ok) {
          return {
            isError: true as const,
            error: { message: prefNorm.error, candidates: prefNorm.candidates },
          };
        }
        prefecture = prefNorm.value;
      }

      const result = await engine.getSswStats({
        ...(industry !== undefined ? { industry } : {}),
        ...(prefecture !== undefined ? { prefecture } : {}),
        ...(args.asOf !== undefined ? { asOf: args.asOf } : {}),
      });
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
            : "出入国在留管理庁（ISA 2026-06-30）/ e-Stat 在留外国人統計から取得。",
        },
      };
    },
  });
}
