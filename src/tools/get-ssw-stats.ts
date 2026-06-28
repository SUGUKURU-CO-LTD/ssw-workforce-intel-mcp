import type { IntelEngine } from "../core/index.js";
import { containsPii } from "../security/index.js";
import { GetSswStatsInputSchema, GetSswStatsOutputSchema } from "../types/intel.js";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { withToolSpan } from "../observability.js";

// UI リソース URI
// UI resource URI
// URI sumber daya UI
const STATS_TABLE_URI = "ui://ssw-workforce-intel-mcp/stats-table.html";

// デフォルト帰属情報
// Default attribution
// Atribusi default
const DEFAULT_ATTRIBUTION = {
  source: "出入国在留管理庁 在留外国人統計",
  sourceUrl: "https://www.moj.go.jp/isa/policies/statistics/toukei_ichiran_touroku.html",
  license: "政府標準利用規約",
};

/**
 * intel_get_ssw_stats MCP tool の実装（MCP App 化、registerAppTool 使用）。
 * Implementation of intel_get_ssw_stats MCP tool (MCP App, uses registerAppTool).
 * Implementasi tool MCP intel_get_ssw_stats (MCP App, menggunakan registerAppTool).
 *
 * riskLevel: R0（読み取り専用、idempotencyKey 不要）
 */
export function registerGetSswStats(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
  isCsvFallback = false,
): void {
  registerAppTool(
    server,
    "intel_get_ssw_stats",
    {
      title: "SSW 在留者統計",
      description:
        "特定技能在留者の都道府県別・分野別統計を取得する。Get per-prefecture SSW resident statistics. Mendapatkan statistik penduduk SSW per prefektur.",
      inputSchema: GetSswStatsInputSchema.shape,
      outputSchema: GetSswStatsOutputSchema.shape,
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        ui: { resourceUri: STATS_TABLE_URI },
      },
    },
    async (args) => {
      // 入力バリデーション（belt-and-suspenders: schema + PII check）
      // Input validation (belt-and-suspenders: schema + PII check)
      // Validasi input (belt-and-suspenders: schema + PII check)
      const parsed = GetSswStatsInputSchema.safeParse(args);
      if (!parsed.success) {
        return {
          content: [
            { type: "text" as const, text: JSON.stringify({ error: parsed.error.flatten() }) },
          ],
          isError: true,
        };
      }

      if (containsPii(parsed.data.industry)) {
        return {
          content: [
            { type: "text" as const, text: JSON.stringify({ error: "PII detected in input" }) },
          ],
          isError: true,
        };
      }
      if (parsed.data.prefecture && containsPii(parsed.data.prefecture)) {
        return {
          content: [
            { type: "text" as const, text: JSON.stringify({ error: "PII detected in input" }) },
          ],
          isError: true,
        };
      }

      return withToolSpan(
        "intel_get_ssw_stats",
        { "tool.industry": parsed.data.industry, "tool.csv_fallback": isCsvFallback },
        async () => {
          const result = await engine.getSswStats(parsed.data);

          // Attribution と信頼度を付与
          // Attach attribution and confidence
          // Tambahkan atribusi dan kepercayaan
          const withAttribution = {
            ...result,
            attribution: {
              ...DEFAULT_ATTRIBUTION,
              asOf: result.fetchedAt.slice(0, 10),
            },
            confidence: {
              overall: "actual" as const,
              perField: {
                sswCount: "actual" as const,
              },
              methodology:
                "e-Stat API（出入国在留管理庁公表値）から取得。CSV フォールバック時は推計値。",
            },
          };

          const validated = GetSswStatsOutputSchema.parse(withAttribution);

          // 縮退モード情報付与 / Attach degraded mode info / Tambahkan info mode terdegradasi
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
            content: [{ type: "text" as const, text: JSON.stringify(displayOutput, null, 2) }],
            structuredContent: validated,
          };
        },
      );
    },
  );
}
