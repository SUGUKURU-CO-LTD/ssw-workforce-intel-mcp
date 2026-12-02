import type { IntelEngine } from "../core/index.js";
import {
  GetCompetitionDensityInputSchema,
  GetCompetitionDensityOutputSchema,
} from "../types/intel.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { UI_URIS } from "../mcp-server.js";
import {
  getEStatFallbackStatus,
  mergeDegradedState,
  registerStandardTool,
} from "./register-standard-tool.js";

/**
 * intel_get_competition_density ツールを登録する。
 */
export function registerGetCompetitionDensity(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
  isCsvFallback = false,
): void {
  registerStandardTool(server, {
    name: "intel_get_competition_density",
    title: "競合密度分析",
    description:
      "都道府県別の競合密度（登録支援機関数・SSW人数 / 機関）を分析する。飽和市場の早期特定に使用する。" +
      " Analyze competition density (registered support orgs, SSW per org) by prefecture. Use for early identification of saturated markets." +
      " Menganalisis kepadatan persaingan (org pendukung terdaftar, SSW per org) per prefektur. Digunakan untuk identifikasi dini pasar jenuh.",
    inputSchema: GetCompetitionDensityInputSchema,
    outputSchema: GetCompetitionDensityOutputSchema,
    annotations: {
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    ui: { resourceUri: UI_URIS.gapDashboard },
    spanName: "intel_get_competition_density",
    spanAttributes: (args) => ({
      "tool.industry": String(args.industry ?? ""),
      "tool.csv_fallback": isCsvFallback,
    }),
    handler: async (args) => {
      const result = await engine.getCompetitionDensity(args);
      const estatStatus = getEStatFallbackStatus(engine, isCsvFallback);
      const degradedState = mergeDegradedState(result.degraded, result.degradedReasons, [
        estatStatus.isFallback ? estatStatus.reason : undefined,
      ]);

      return {
        ...result,
        ...degradedState,
        attribution: result.attribution ?? {
          source: "出入国在留管理庁 登録支援機関登録簿（Curation JSON）",
          license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
          asOf: result.asOf,
          note: "派遣会社実数は法人番号 API 接続後に取得予定。現時点では null を返す。",
        },
        confidence: result.confidence ?? {
          overall: degradedState.degraded ? ("degraded" as const) : ("mixed" as const),
          perField: {
            sswCount: "actual" as const,
            supportOrgsCount: "actual" as const,
            dispatchCompaniesActual: "missing" as const,
            sswCountPerOrg: "actual" as const,
          },
          methodology:
            "SSW 数は在留外国人統計、登録支援機関数は入管庁公開登録簿を使用。派遣会社数は法人番号 API 未接続のため null。",
        },
      };
    },
  });
}
