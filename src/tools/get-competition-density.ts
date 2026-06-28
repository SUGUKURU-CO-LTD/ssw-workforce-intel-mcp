import type { IntelEngine } from "../core/index.js";
import {
  GetCompetitionDensityInputSchema,
  GetCompetitionDensityOutputSchema,
} from "../types/intel.js";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { UI_URIS } from "../mcp-server.js";
import { withToolSpan } from "../observability.js";

/**
 * intel_get_competition_density ツールを登録する。
 * Register the intel_get_competition_density tool.
 * Mendaftarkan tool intel_get_competition_density.
 */
export function registerGetCompetitionDensity(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
  isCsvFallback = false,
): void {
  registerAppTool(
    server,
    "intel_get_competition_density",
    {
      description:
        "都道府県別の競合密度（登録支援機関数・SSW人数 / 機関）を分析する。飽和市場の早期特定に使用する。" +
        " Analyze competition density (registered support orgs, SSW per org) by prefecture. Use for early identification of saturated markets." +
        " Menganalisis kepadatan persaingan (org pendukung terdaftar, SSW per org) per prefektur. Digunakan untuk identifikasi dini pasar jenuh.",
      inputSchema: GetCompetitionDensityInputSchema.shape,
      outputSchema: GetCompetitionDensityOutputSchema.shape,
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: UI_URIS.gapDashboard } },
    },
    async (args: Record<string, unknown>) => {
      const sanitized = args;
      const parsed = GetCompetitionDensityInputSchema.safeParse(sanitized);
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
        "intel_get_competition_density",
        { "tool.industry": String(parsed.data.industry ?? ""), "tool.csv_fallback": isCsvFallback },
        async () => {
          const result = await engine.getCompetitionDensity(parsed.data);
          const withAttribution = {
            ...result,
            attribution: result.attribution ?? {
              source:
                "支援機関データベース（内部）/ Support Organization Database (internal)",
              license: "Proprietary",
              asOf: result.asOf,
              note: "派遣会社実数は法人番号 API 接続後に取得予定。現時点では null を返す。",
            },
            confidence: result.confidence ?? {
              overall: "mixed" as const,
              perField: {
                sswCount: "actual" as const,
                supportOrgsCount: "estimated" as const,
                dispatchCompaniesActual: "missing" as const,
                sswCountPerOrg: "estimated" as const,
              },
              methodology:
                "SSW 数は e-Stat 実測値。支援機関数は CSV 推計。派遣会社数は法人番号 API 未接続のため null。",
            },
          };
          const validated = GetCompetitionDensityOutputSchema.parse(withAttribution);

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
