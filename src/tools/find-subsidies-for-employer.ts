/**
 * intel_find_subsidies_for_employer ツール。
 * 派遣先農家が活用できる補助金を J-Grants 経由で検索する。
 *
 * intel_find_subsidies_for_employer tool.
 * Finds subsidies available for employer farms via J-Grants.
 *
 * Tool intel_find_subsidies_for_employer.
 * Mencari subsidi yang tersedia untuk pertanian pemberi kerja melalui J-Grants.
 */

import type { IntelEngine } from "../core/index.js";
import type { GatewayCallResult, PublicMcpJpClient } from "../utils/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { withToolSpan } from "../observability.js";

const INPUT_SCHEMA = {
  prefecture: z
    .string()
    .optional()
    .describe(
      "都道府県名（省略時は全国） / Prefecture name (all if omitted) / Nama prefektur (semua jika dihilangkan)",
    ),
  industry: z
    .string()
    .default("農業")
    .describe(
      "対象産業（デフォルト: 農業） / Target industry (default: agriculture) / Industri target (default: pertanian)",
    ),
  includeClosedSubsidies: z
    .boolean()
    .default(false)
    .describe(
      "受付終了の補助金も含めるか / Include closed subsidies / Sertakan subsidi yang sudah ditutup",
    ),
};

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
    if (Array.isArray(obj.subsidies)) return obj.subsidies as Record<string, unknown>[];
  }
  return [];
}

interface SubsidyRow {
  title: string;
  status: string;
  deadline: string | null;
  maxAmount: string | null;
  relevanceScore: number;
  relevanceReason: string;
}

const INDUSTRY_KEYWORDS: Record<string, string[]> = {
  農業: ["農業", "農家", "農産", "担い手", "就農", "営農", "スマート農業", "GAP"],
  漁業: ["漁業", "水産", "養殖"],
  介護: ["介護", "福祉", "高齢者"],
  外食業: ["外食", "飲食", "食品"],
  建設: ["建設", "建築", "土木"],
  宿泊: ["宿泊", "ホテル", "旅館", "観光"],
};

/**
 * intel_find_subsidies_for_employer ツールを登録する。
 * Register the intel_find_subsidies_for_employer tool.
 * Mendaftarkan tool intel_find_subsidies_for_employer.
 */
export function registerFindSubsidiesForEmployer(
  server: Pick<McpServer, "tool">,
  _engine: IntelEngine,
  gatewayClient?: PublicMcpJpClient | null,
): void {
  server.tool(
    "intel_find_subsidies_for_employer",
    "派遣先農家が活用できる補助金を J-Grants 経由で検索し、スグクルの提案資料に「使える補助金リスト」を自動生成する。" +
      " Finds subsidies for employer farms via J-Grants to auto-generate a 'usable subsidies list' for Sugukuru proposals." +
      " Mencari subsidi untuk pertanian pemberi kerja melalui J-Grants untuk menghasilkan 'daftar subsidi' otomatis untuk proposal Sugukuru.",
    INPUT_SCHEMA,
    async (args: Record<string, unknown>) => {
      const prefecture = args.prefecture as string | undefined;
      const industry = (args.industry as string) ?? "農業";
      const includeClosedSubsidies = (args.includeClosedSubsidies as boolean) ?? false;

      return withToolSpan(
        "find_subsidies_for_employer",
        { prefecture: prefecture ?? "all", industry },
        async () => {
          if (!gatewayClient) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify(
                    {
                      subsidies: [],
                      degraded: true,
                      degradedReasons: [
                        "Public MCP JP Gateway が未接続です。PUBLIC_MCP_JP_GATEWAY_URL を設定してください。" +
                          " / Gateway not connected. Set PUBLIC_MCP_JP_GATEWAY_URL." +
                          " / Gateway tidak terhubung. Atur PUBLIC_MCP_JP_GATEWAY_URL.",
                      ],
                      attribution: {
                        source: "Workforce Intel (degraded)",
                        license: "N/A",
                      },
                    },
                    null,
                    2,
                  ),
                },
              ],
            };
          }

          const keywords = INDUSTRY_KEYWORDS[industry] ?? [industry];
          const searchTerms = [
            `${industry} 外国人材`,
            `${industry} 人材確保`,
            ...keywords.slice(0, 2).map((kw) => `${kw} 補助金`),
          ];

          const allItems: Record<string, unknown>[] = [];
          let gatewayAttribution: { source: string; license: string } | undefined;

          for (const keyword of searchTerms) {
            const result = await gatewayClient.searchSubsidies({
              keyword,
              status: includeClosedSubsidies ? "all" : "accepting",
            });
            if (result.success) {
              if (result.attribution && !gatewayAttribution) {
                gatewayAttribution = result.attribution;
              }
              allItems.push(...extractItems(result));
            }
          }

          const seen = new Set<string>();
          const uniqueItems: Record<string, unknown>[] = [];
          for (const item of allItems) {
            const title = String(item.title ?? item.name ?? "");
            if (!title || seen.has(title)) continue;
            seen.add(title);
            uniqueItems.push(item);
          }

          const subsidies: SubsidyRow[] = uniqueItems.map((item) => {
            const title = String(item.title ?? item.name ?? "");
            const status = String(item.status ?? item.acceptance_status ?? "不明");
            const deadline = item.deadline ? String(item.deadline) : null;
            const maxAmount = item.subsidy_max_limit
              ? String(item.subsidy_max_limit)
              : item.max_amount
                ? String(item.max_amount)
                : null;

            let relevanceScore = 0.3;
            const reasons: string[] = [];

            for (const kw of keywords) {
              if (title.includes(kw)) {
                relevanceScore += 0.2;
                reasons.push(`${kw}関連`);
                break;
              }
            }

            const foreignKeywords = ["外国人", "人材", "特定技能", "技能実習", "労働力"];
            for (const kw of foreignKeywords) {
              if (title.includes(kw)) {
                relevanceScore += 0.25;
                reasons.push("外国人材関連");
                break;
              }
            }

            if (prefecture && title.includes(prefecture)) {
              relevanceScore += 0.15;
              reasons.push(`${prefecture}対象`);
            }

            if (reasons.length === 0) reasons.push(`${industry}分野の一般補助金`);

            return {
              title,
              status,
              deadline,
              maxAmount,
              relevanceScore: Math.min(1.0, Math.round(relevanceScore * 100) / 100),
              relevanceReason: reasons.join("、"),
            };
          });

          subsidies.sort((a, b) => b.relevanceScore - a.relevanceScore);

          const output = {
            subsidies: subsidies.slice(0, 20),
            totalFound: subsidies.length,
            searchContext: {
              prefecture: prefecture ?? "全国",
              industry,
              searchTerms,
            },
            degraded: subsidies.length === 0,
            degradedReasons:
              subsidies.length === 0
                ? [
                    `${industry}分野で現在受付中の補助金が見つかりませんでした。` +
                      " / No accepting subsidies found for this industry.",
                  ]
                : [],
            attribution: {
              sourceId: "jgrants-public-mcp",
              source: gatewayAttribution?.source ?? "J-Grants（デジタル庁）",
              sourceUrl: "https://www.jgrants-portal.go.jp/",
              license: gatewayAttribution?.license ?? "政府標準利用規約（CC BY compatible）",
              note:
                "J-Grants は補助金ポータルサイトです。掲載情報は各省庁・自治体の公募要領が原本です。" +
                " J-Grants is a subsidy portal. Listed information is sourced from each ministry/municipality's official call.",
            },
            confidence: {
              overall: subsidies.length > 0 ? ("actual" as const) : ("missing" as const),
              perField: {
                subsidies: subsidies.length > 0 ? ("actual" as const) : ("missing" as const),
                relevanceScore: "estimated" as const,
              },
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
