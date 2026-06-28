import type { IntelEngine } from "../core/index.js";
import { SSW_QUOTA_PERIOD } from "../core/index.js";
import { GetQuotaStatusInputSchema, GetQuotaStatusOutputSchema } from "../types/intel.js";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { UI_URIS } from "../mcp-server.js";
import { withToolSpan } from "../observability.js";

/**
 * intel_get_quota_status ツールを登録する。
 * Register the intel_get_quota_status tool.
 * Mendaftarkan tool intel_get_quota_status.
 */
export function registerGetQuotaStatus(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
  isCsvFallback = false,
): void {
  registerAppTool(
    server,
    "intel_get_quota_status",
    {
      description:
        "令和 5〜9 年度 閣議決定の分野別受け入れ見込み数（16 分野）と現在の在留者数を照合し、残余枠・利用率・緊急度を返す。" +
        " Compare per-industry acceptance targets (16 industries, FY2023-2027 Cabinet Decision) with current residents; returns remaining quota, utilization rate, and urgency level." +
        " Membandingkan target penerimaan per industri (16 industri, Keputusan Kabinet TA2023-2027) dengan penduduk saat ini; mengembalikan sisa kuota, tingkat pemanfaatan, dan tingkat urgensi.",
      inputSchema: GetQuotaStatusInputSchema.shape,
      outputSchema: GetQuotaStatusOutputSchema.shape,
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: UI_URIS.intelCommand } },
    },
    async (args: Record<string, unknown>) => {
      const parsed = GetQuotaStatusInputSchema.safeParse(args);
      if (!parsed.success) {
        return {
          content: [{ type: "text", text: `入力エラー: ${parsed.error.message}` }],
          isError: true,
        };
      }

      return withToolSpan(
        "get_quota_status",
        { industry: String(parsed.data.industry ?? "all") },
        async () => {
          const result = await engine.getQuotaStatus(parsed.data);
          const withAttribution = {
            ...result,
            attribution: {
              source: "出入国在留管理庁 在留外国人統計 + 閣議決定（令和 5 年 6 月 9 日）",
              sourceUrl: SSW_QUOTA_PERIOD.sourceUrl,
              license: "政府標準利用規約（CC BY compatible）",
              asOf: result.asOf,
              note: SSW_QUOTA_PERIOD.source,
            },
            confidence: {
              overall: "actual" as const,
              perField: {
                fiveYearQuota: "actual" as const,
                currentCount: "actual" as const,
                utilizationRate: "actual" as const,
              },
              methodology: "閣議決定の受入見込数（公表値）と e-Stat 在留者数（実測値）から算出。",
            },
          };
          const validated = GetQuotaStatusOutputSchema.parse(withAttribution);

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
