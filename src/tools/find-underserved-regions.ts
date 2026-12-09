import {
  type IntelEngine,
  normalizeIndustry,
  normalizePrefecture,
} from "../core/index.js";
import {
  FindUnderservedRegionsInputSchema,
  FindUnderservedRegionsOutputSchema,
} from "../types/intel.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { UI_URIS } from "../mcp-server.js";
import {
  getEStatFallbackStatus,
  mergeDegradedState,
  registerStandardTool,
} from "./register-standard-tool.js";

const DEFAULT_ATTRIBUTION = {
  source: "農林水産省 2025年農林業センサス・出入国在留管理庁 在留外国人統計",
  sourceUrl: "https://www.maff.go.jp/j/tokei/census/afc/",
  license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
};

/**
 * intel_find_underserved_regions MCP tool の実装（MCP App 化）。
 * riskLevel: R0（読み取り専用）
 */
export function registerFindUnderservedRegions(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
  isCsvFallback = false,
): void {
  registerStandardTool(server, {
    name: "intel_find_underserved_regions",
    title: "空白地域分析 / Underserved Regions Analysis",
    description:
      "労働力不足・外国人依存度・登録支援機関密度のクロス分析で空白地域を特定する。" +
      " Identifies underserved regions via labor gap, foreign dependency, and support org density.",
    inputSchema: FindUnderservedRegionsInputSchema,
    outputSchema: FindUnderservedRegionsOutputSchema,
    annotations: {
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    ui: {
      resourceUri: UI_URIS.marketMap,
      entrypoints: { aux_pane: true },
    },
    spanName: "intel_find_underserved_regions",
    spanAttributes: (args) => ({
      "tool.industry": args.industry,
      "tool.csv_fallback": isCsvFallback,
    }),
    handler: async (args) => {
      const indNorm = normalizeIndustry(args.industry);
      if (!indNorm.ok) {
        return {
          isError: true as const,
          error: { message: indNorm.error, candidates: indNorm.candidates },
        };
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
      const normalizedArgs = {
        industry: indNorm.value,
        ...(prefecture !== undefined ? { prefecture } : {}),
      };
      const result = await engine.findUnderservedRegions(normalizedArgs);
      const estatStatus = getEStatFallbackStatus(engine, isCsvFallback);
      const degradedState = mergeDegradedState(result.degraded, result.degradedReasons, [
        estatStatus.isFallback ? estatStatus.reason : undefined,
      ]);

      return {
        ...result,
        ...degradedState,
        attribution: result.attribution
          ? { ...result.attribution, note: normalizedArgs.industry }
          : {
              ...DEFAULT_ATTRIBUTION,
              asOf: result.asOf,
              note: normalizedArgs.industry,
            },
        confidence: result.confidence ?? {
          overall: degradedState.degraded ? ("degraded" as const) : ("mixed" as const),
          perField: {
            sswCount: "actual" as const,
            laborGap: "estimated" as const,
            foreignDependencyRate: "estimated" as const,
            supportOrgDensity: "actual" as const,
          },
          methodology:
            "SSW 在留者数は ISA 公表値、登録支援機関数は公式登録簿、農業従事者は 2025年農林業センサスを使用。",
        },
      };
    },
  });
}
