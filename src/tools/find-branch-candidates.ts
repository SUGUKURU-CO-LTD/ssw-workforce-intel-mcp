import type { IntelEngine } from "../core/index.js";
import {
  FindBranchCandidatesInputSchema,
  FindBranchCandidatesOutputSchema,
} from "../types/intel.js";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { UI_URIS } from "../mcp-server.js";
import { withToolSpan } from "../observability.js";

/**
 * intel_find_branch_candidates ツールを登録する。
 * Register the intel_find_branch_candidates tool.
 * Mendaftarkan tool intel_find_branch_candidates.
 *
 * 「登録支援機関数が分野生産高に応じていない地域」= 支部候補を特定する。
 * Identifies regions where support org count is insufficient relative to industry output = branch candidates.
 * Mengidentifikasi wilayah di mana jumlah org pendukung tidak sesuai dengan output industri = kandidat cabang.
 */
export function registerFindBranchCandidates(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
  isCsvFallback = false,
): void {
  registerAppTool(
    server,
    "intel_find_branch_candidates",
    {
      description:
        "登録支援機関数が分野生産高・労働需要に対して不足している都道府県（支部候補）を特定する。" +
        "支部候補スコア = 支援機関不足×0.35 + 労働ギャップ×0.25 + 有効求人×0.25 + 受入枠余裕×0.15 で算出。" +
        " Identifies prefectures where support org count is insufficient relative to industry output and labor demand (branch candidates)." +
        " Branch score = support org gap×0.35 + labor gap×0.25 + job openings×0.25 + quota headroom×0.15." +
        " Mengidentifikasi prefektur di mana jumlah org pendukung tidak mencukupi relatif terhadap output industri (kandidat cabang)." +
        " Skor cabang = gap org×0.35 + gap tenaga kerja×0.25 + lowongan×0.25 + kelonggaran kuota×0.15.",
      inputSchema: FindBranchCandidatesInputSchema.shape,
      outputSchema: FindBranchCandidatesOutputSchema.shape,
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: UI_URIS.intelCommand } },
    },
    async (args: Record<string, unknown>) => {
      const parsed = FindBranchCandidatesInputSchema.safeParse(args);
      if (!parsed.success) {
        return {
          content: [{ type: "text", text: `入力エラー: ${parsed.error.message}` }],
          isError: true,
        };
      }

      return withToolSpan(
        "find_branch_candidates",
        { industry: String(parsed.data.industry ?? "all") },
        async () => {
          const result = await engine.findBranchCandidates(parsed.data);
          const withAttribution = {
            ...result,
            attribution: result.attribution ?? {
              source:
                "Workforce Intel（出入国在留管理庁・厚生労働省・Workforce 支援機関 DB 合成）",
              license: "政府標準利用規約（CC BY compatible）+ Proprietary",
              note: "支部候補スコアは 独自指標。投資判断の参考にとどめてください。",
            },
            confidence: result.confidence ?? {
              overall: "mixed" as const,
              perField: {
                sswCount: "actual" as const,
                laborGap: "estimated" as const,
                supportOrgCount: "estimated" as const,
                branchScore: "estimated" as const,
                estimatedJobOpenings: "estimated" as const,
              },
              methodology:
                "SSW 数は e-Stat 実測値。労働統計・支援機関数は CSV 推計。スコアは 独自の重み付き複合指標。",
            },
          };
          const validated = FindBranchCandidatesOutputSchema.parse(withAttribution);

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
