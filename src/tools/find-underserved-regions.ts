import type { IntelEngine } from "../core/index.js";
import { containsPii } from "../security/index.js";
import {
  FindUnderservedRegionsInputSchema,
  FindUnderservedRegionsOutputSchema,
} from "../types/intel.js";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { withToolSpan } from "../observability.js";

// UI リソース URI
// UI resource URI
// URI sumber daya UI
const MARKET_MAP_URI = "ui://ssw-workforce-intel-mcp/market-map.html";

// デフォルト帰属情報
// Default attribution
// Atribusi default
const DEFAULT_ATTRIBUTION = {
  source: "厚生労働省 労働力調査・出入国在留管理庁 在留外国人統計",
  sourceUrl: "https://www.stat.go.jp/data/roudou/",
  license: "政府標準利用規約",
};

/**
 * intel_find_underserved_regions MCP tool の実装（MCP App 化）。
 * Implementation of intel_find_underserved_regions MCP tool (MCP App).
 * Implementasi tool MCP intel_find_underserved_regions (MCP App).
 *
 * riskLevel: R0（読み取り専用、idempotencyKey 不要）
 */
export function registerFindUnderservedRegions(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
  isCsvFallback = false,
): void {
  registerAppTool(
    server,
    "intel_find_underserved_regions",
    {
      title: "空白地域分析",
      description:
        "労働力不足×外国人依存度×支援機関密度のクロス分析で空白地域を特定する。Identifies underserved regions via cross-analysis. Mengidentifikasi wilayah kurang terlayani melalui analisis silang.",
      inputSchema: FindUnderservedRegionsInputSchema.shape,
      outputSchema: FindUnderservedRegionsOutputSchema.shape,
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        ui: { resourceUri: MARKET_MAP_URI },
      },
    },
    async (args) => {
      // 入力バリデーション（belt-and-suspenders: schema + PII check）
      // Input validation (belt-and-suspenders: schema + PII check)
      // Validasi input (belt-and-suspenders: schema + PII check)
      const parsed = FindUnderservedRegionsInputSchema.safeParse(args);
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
        "intel_find_underserved_regions",
        { "tool.industry": parsed.data.industry, "tool.csv_fallback": isCsvFallback },
        async () => {
          const result = await engine.findUnderservedRegions(parsed.data);

          // Attribution を付与（業界情報をノートに含める）
          // Attach attribution (include industry in note)
          // Tambahkan atribusi (sertakan industri dalam catatan)
          const withAttribution = {
            ...result,
            attribution: result.attribution
              ? { ...result.attribution, note: parsed.data.industry }
              : {
                  ...DEFAULT_ATTRIBUTION,
                  asOf: result.asOf,
                  note: parsed.data.industry,
                },
            confidence: result.confidence ?? {
              overall: "mixed" as const,
              perField: {
                sswCount: "actual" as const,
                laborGap: "estimated" as const,
                foreignDependencyRate: "estimated" as const,
                supportOrgDensity: "estimated" as const,
              },
              methodology:
                "SSW 在留者数は e-Stat 実測値。労働統計・支援機関数は CSV ベースの推計値。",
            },
          };

          const validated = FindUnderservedRegionsOutputSchema.parse(withAttribution);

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
