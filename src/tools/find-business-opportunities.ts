/**
 * intel_find_business_opportunities ツール。
 * 業界・都道府県に基づいてビジネス機会（補助金・入札）を検索する。
 *
 * intel_find_business_opportunities tool.
 * Finds business opportunities (subsidies, bids) based on industry and prefecture.
 *
 * Tool intel_find_business_opportunities.
 * Mencari peluang bisnis (subsidi, lelang) berdasarkan industri dan prefektur.
 */

import type { IntelEngine } from "../core/index.js";
import type { GatewayCallResult, PublicMcpJpClient } from "../utils/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { withToolSpan } from "../observability.js";

const INPUT_SCHEMA = {
  industry: z.string().min(1).describe("対象分野 / Target industry / Bidang target"),
  prefecture: z
    .string()
    .optional()
    .describe(
      "都道府県（省略時は全国） / Prefecture (all if omitted) / Prefektur (semua jika dihilangkan)",
    ),
  lookbackDays: z
    .number()
    .int()
    .min(1)
    .max(365)
    .default(90)
    .describe("過去何日分を検索するか / Days to look back / Jumlah hari untuk melihat ke belakang"),
};

/**
 * 補助金・入札のマッチスコアを算出する。
 * Calculate match score for subsidies/bids.
 * Menghitung skor kecocokan untuk subsidi/lelang.
 */
function calculateMatchScore(title: string, industry: string, gapScore: number | null): number {
  let score = 0.3;

  // タイトルに業界キーワードが含まれているか
  // Check if title contains industry keywords
  // Periksa apakah judul mengandung kata kunci industri
  const industryKeywords = getIndustryKeywords(industry);
  for (const kw of industryKeywords) {
    if (title.includes(kw)) {
      score += 0.25;
      break;
    }
  }

  const foreignWorkerKeywords = ["外国人", "人材", "特定技能", "技能実習", "SSW", "労働力"];
  for (const kw of foreignWorkerKeywords) {
    if (title.includes(kw)) {
      score += 0.2;
      break;
    }
  }

  if (gapScore !== null && gapScore > 50) {
    score += Math.min(0.15, (gapScore - 50) / 200);
  }

  return Math.min(1.0, Math.round(score * 100) / 100);
}

/**
 * 業界別のキーワードを返す。
 * Return keywords by industry.
 * Mengembalikan kata kunci berdasarkan industri.
 */
function getIndustryKeywords(industry: string): string[] {
  const mapping: Record<string, string[]> = {
    農業: ["農業", "農家", "農作", "収穫", "栽培", "農産"],
    漁業: ["漁業", "水産", "養殖", "漁獲"],
    飲食料品製造業: ["食品", "飲食", "製造", "加工"],
    外食業: ["外食", "飲食", "レストラン", "給食", "調理"],
    介護: ["介護", "福祉", "高齢者", "ケア"],
    ビルクリーニング: ["清掃", "ビルクリーニング", "メンテナンス"],
    建設: ["建設", "建築", "土木", "施工"],
    "造船・舶用工業": ["造船", "舶用", "船舶"],
    自動車整備: ["自動車", "整備", "車両"],
    航空: ["航空", "空港"],
    宿泊: ["宿泊", "ホテル", "旅館"],
    "素形材・産業機械・電気電子情報関連製造業": ["製造", "機械", "電気", "電子"],
  };
  return mapping[industry] ?? [industry];
}

interface Opportunity {
  type: "subsidy" | "bid";
  title: string;
  deadline?: string | undefined;
  openingDate?: string | undefined;
  matchScore: number;
  rationale: string;
  source: string;
}

/**
 * intel_find_business_opportunities ツールを登録する。
 * Register the intel_find_business_opportunities tool.
 * Mendaftarkan tool intel_find_business_opportunities.
 */
export function registerFindBusinessOpportunities(
  server: McpServer,
  engine: IntelEngine,
  gatewayClient?: PublicMcpJpClient | null,
): void {
  server.tool(
    "intel_find_business_opportunities",
    "業界・都道府県に基づいてビジネス機会（補助金・入札）を検索する。" +
      " Find business opportunities (subsidies, bids) by industry and prefecture." +
      " Mencari peluang bisnis (subsidi, lelang) berdasarkan industri dan prefektur.",
    INPUT_SCHEMA,
    async (args: Record<string, unknown>) => {
      const industry = args.industry as string;
      const prefecture = args.prefecture as string | undefined;
      const lookbackDays = (args.lookbackDays as number) ?? 90;

      return withToolSpan(
        "find_business_opportunities",
        { industry, prefecture: prefecture ?? "all", lookbackDays },
        async () => {
          // SSW ギャップデータを取得
          // Get SSW gap data
          // Dapatkan data gap SSW
          let gapScore: number | null = null;
          let gapPrefecture: string | null = null;
          try {
            const underserved = await engine.findUnderservedRegions({ industry, prefecture });
            if (underserved.regions.length > 0) {
              const region = prefecture
                ? underserved.regions.find((r) => r.prefecture === prefecture)
                : underserved.regions.sort((a, b) => b.gapScore - a.gapScore)[0];
              if (region) {
                gapScore = region.gapScore;
                gapPrefecture = region.prefecture;
              }
            }
          } catch {
            // ギャップデータ取得に失敗しても処理を続行
            // Continue even if gap data fetch fails
            // Lanjutkan meskipun pengambilan data gap gagal
          }

          const opportunities: Opportunity[] = [];
          let subsidyConfidence: "actual" | "estimated" | "missing" = "missing";
          let bidConfidence: "actual" | "estimated" | "missing" = "missing";
          let gatewayAttribution: { source: string; license: string } | undefined;

          if (gatewayClient) {
            const dateFrom = new Date(Date.now() - lookbackDays * 24 * 60 * 60 * 1000)
              .toISOString()
              .slice(0, 10);

            // 補助金を検索
            // Search subsidies
            // Cari subsidi
            const subsidyResult = await gatewayClient.searchSubsidies({
              keyword: `${industry} 外国人`,
              status: "accepting",
            });
            if (subsidyResult.success) {
              subsidyConfidence = "actual";
              if (subsidyResult.attribution) {
                gatewayAttribution = subsidyResult.attribution;
              }
              const items = extractItems(subsidyResult);
              for (const item of items) {
                const title = String(item.title ?? item.name ?? "");
                if (!title) continue;
                const matchScore = calculateMatchScore(title, industry, gapScore);
                opportunities.push({
                  type: "subsidy",
                  title,
                  ...(item.deadline ? { deadline: String(item.deadline) } : {}),
                  matchScore,
                  rationale: buildSubsidyRationale(industry, gapPrefecture, gapScore, matchScore),
                  source: "J-Grants",
                });
              }
            }

            // 入札を検索
            // Search bids
            // Cari lelang
            const bidResult = await gatewayClient.searchBids({
              keyword: industry,
              dateFrom,
            });
            if (bidResult.success) {
              bidConfidence = "actual";
              if (!gatewayAttribution && bidResult.attribution) {
                gatewayAttribution = bidResult.attribution;
              }
              const items = extractItems(bidResult);
              for (const item of items) {
                const title = String(item.title ?? item.name ?? "");
                if (!title) continue;
                const matchScore = calculateMatchScore(title, industry, gapScore);
                opportunities.push({
                  type: "bid",
                  title,
                  ...(item.openingDate ? { openingDate: String(item.openingDate) } : {}),
                  matchScore,
                  rationale: buildBidRationale(industry, matchScore),
                  source: "JP Bids",
                });
              }
            }
          }

          // マッチスコア降順でソート
          // Sort by match score descending
          // Urutkan berdasarkan skor kecocokan menurun
          opportunities.sort((a, b) => b.matchScore - a.matchScore);

          const overallConfidence =
            subsidyConfidence === "actual" || bidConfidence === "actual" ? "mixed" : "missing";

          // 縮退判定 / Degradation check / Pemeriksaan degradasi
          const degradedReasons: string[] = [];
          if (!gatewayClient) {
            degradedReasons.push(
              "ゲートウェイ未接続 / Gateway client unavailable / Klien gateway tidak tersedia",
            );
          }
          if (opportunities.length === 0) {
            degradedReasons.push(
              "該当する機会なし / No matching opportunities found / Tidak ditemukan peluang yang cocok",
            );
          }

          const output = {
            opportunities,
            gapContext:
              gapScore !== null
                ? {
                    prefecture: gapPrefecture ?? prefecture ?? "全国",
                    industry,
                    gapScore,
                  }
                : null,
            degraded: degradedReasons.length > 0,
            degradedReasons,
            confidence: {
              overall: overallConfidence as "actual" | "estimated" | "missing" | "mixed",
              perField: {
                opportunities:
                  subsidyConfidence === "actual" || bidConfidence === "actual"
                    ? ("actual" as const)
                    : ("missing" as const),
                gapContext: gapScore !== null ? ("estimated" as const) : ("missing" as const),
              },
            },
            attribution: {
              source: gatewayAttribution?.source ?? "Workforce Intel",
              license: gatewayAttribution?.license ?? "政府標準利用規約（CC BY compatible）",
              asOf: new Date().toISOString().slice(0, 10),
            },
          };

          return {
            content: [{ type: "text" as const, text: JSON.stringify(output, null, 2) }],
            structuredContent: output,
          };
        },
      );
    },
  );
}

/**
 * ゲートウェイ結果からアイテム配列を抽出する。
 * Extract items array from gateway result.
 * Mengekstrak array item dari hasil gateway.
 */
function extractItems(result: GatewayCallResult): Record<string, unknown>[] {
  const data = result.data;
  if (Array.isArray(data)) return data as Record<string, unknown>[];
  if (data && typeof data === "object") {
    const obj = data as Record<string, unknown>;
    if (Array.isArray(obj.items)) return obj.items as Record<string, unknown>[];
    if (Array.isArray(obj.results)) return obj.results as Record<string, unknown>[];
  }
  return [];
}

/**
 * 補助金の推薦理由を生成する。
 * Build subsidy recommendation rationale.
 * Membangun alasan rekomendasi subsidi.
 */
function buildSubsidyRationale(
  industry: string,
  prefecture: string | null,
  gapScore: number | null,
  matchScore: number,
): string {
  const parts: string[] = [];
  if (prefecture && gapScore !== null) {
    parts.push(
      `${prefecture}の${industry} SSW ギャップスコアが ${gapScore.toFixed(1)} で本補助金の対象要件と整合`,
    );
  }
  if (matchScore >= 0.7) {
    parts.push("キーワード関連度が高い");
  }
  return parts.length > 0 ? parts.join("。") : `${industry}分野の外国人材関連補助金`;
}

/**
 * 入札の推薦理由を生成する。
 * Build bid recommendation rationale.
 * Membangun alasan rekomendasi lelang.
 */
function buildBidRationale(industry: string, matchScore: number): string {
  if (matchScore >= 0.7) {
    return `${industry}分野の SSW 派遣可能性が高い案件`;
  }
  return `${industry}関連の入札案件`;
}
