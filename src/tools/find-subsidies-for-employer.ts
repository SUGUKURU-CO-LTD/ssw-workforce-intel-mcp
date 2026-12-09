/**
 * intel_find_subsidies_for_employer ツール。
 * J-Grants ライブ検索 + 令和8年度（FY2026）農水省・厚労省公式補助金リファレンスカタログを統合し、
 * 社会保険労務士法・公募要領確認の法令遵守注記を付与する。
 */

import { type IntelEngine, normalizeIndustry, normalizePrefecture } from "../core/index.js";
import type { GatewayCallResult, PublicMcpJpClient } from "../utils/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ConfidenceSchema, IntelAttributionSchema } from "../types/intel.js";
import {
  FY2026_OFFICIAL_SUBSIDY_CATALOG,
  FY2026_SUBSIDY_DISCLAIMER,
} from "./official-data-cache.js";
import { getServerEdition, registerStandardTool } from "./register-standard-tool.js";

const INPUT_SCHEMA = z
  .object({
    prefecture: z
      .string()
      .optional()
      .describe("都道府県名（省略時は全国） / Prefecture name (all if omitted)"),
    industry: z
      .string()
      .default("農業")
      .describe("対象産業（デフォルト: 農業） / Target industry (default: agriculture)"),
    includeClosedSubsidies: z
      .boolean()
      .default(false)
      .describe("受付終了の補助金も含めるか / Include closed subsidies"),
  })
  .strict();

const CATALOG_ITEM_SCHEMA = z.object({
  id: z.string(),
  title: z.string(),
  ministry: z.string(),
  fiscalYear: z.string(),
  status: z.string(),
  maxAmount: z.string(),
  eligibilitySummary: z.string(),
  requirementsAndNotes: z.string(),
  officialUrl: z.string(),
  industries: z.array(z.string()),
});

const OUTPUT_SCHEMA = z.object({
  subsidies: z.array(
    z.object({
      title: z.string(),
      status: z.string(),
      deadline: z.string().nullable(),
      maxAmount: z.string().nullable(),
      relevanceScore: z.number(),
      relevanceReason: z.string(),
    }),
  ),
  officialReferenceCatalog: z.array(CATALOG_ITEM_SCHEMA),
  disclaimer: z.string(),
  totalFound: z.number().int().optional(),
  searchContext: z
    .object({
      prefecture: z.string(),
      industry: z.string(),
      searchTerms: z.array(z.string()),
    })
    .optional(),
  degraded: z.boolean(),
  degradedReasons: z.array(z.string()),
  attribution: IntelAttributionSchema,
  confidence: ConfidenceSchema.optional(),
});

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
  工業製品製造業: ["製造", "工場", "設備投資"],
  物流倉庫: ["物流", "倉庫", "省力化"],
};

function getCuratedCatalogForIndustry(industry: string) {
  const matched = FY2026_OFFICIAL_SUBSIDY_CATALOG.filter((item) =>
    item.industries.includes(industry),
  );
  return (matched.length > 0 ? matched : FY2026_OFFICIAL_SUBSIDY_CATALOG).map((item) => ({
    ...item,
    industries: [...item.industries],
  }));
}

export function registerFindSubsidiesForEmployer(
  server: Pick<McpServer, "registerTool">,
  _engine: IntelEngine,
  gatewayClient?: PublicMcpJpClient | null,
): void {
  registerStandardTool(server, {
    name: "intel_find_subsidies_for_employer",
    title: "受入事業者向け補助金検索 / Employer Subsidy Finder (FY2026)",
    description:
      "受入企業・農家が活用できる令和8年度（FY2026）農水省・厚労省公式補助金カタログとJ-Grants検索結果を提供する。" +
      " Find FY2026 MAFF/MHLW subsidies for employers.",
    inputSchema: INPUT_SCHEMA,
    outputSchema: OUTPUT_SCHEMA,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: Boolean(gatewayClient) },
    spanName: "find_subsidies_for_employer",
    spanAttributes: (args) => ({
      prefecture: args.prefecture ?? "all",
      industry: args.industry,
    }),
    handler: async (args) => {
      const indNorm = normalizeIndustry(args.industry);
      if (!indNorm.ok) {
        return {
          isError: true as const,
          error: `${indNorm.error} 候補: ${indNorm.candidates.join("、")}`,
        };
      }
      const industry = indNorm.value;

      let prefecture: string | undefined;
      if (args.prefecture !== undefined && args.prefecture.trim() !== "") {
        const prefNorm = normalizePrefecture(args.prefecture);
        if (!prefNorm.ok) {
          return {
            isError: true as const,
            error: `${prefNorm.error} 候補例: ${prefNorm.candidates.slice(0, 10).join("、")}…`,
          };
        }
        prefecture = prefNorm.value;
      }
      const { includeClosedSubsidies } = args;
      const officialReferenceCatalog = getCuratedCatalogForIndustry(industry);

      if (!gatewayClient) {
        const isPublic = getServerEdition(server) === "public";
        return {
          subsidies: [],
          officialReferenceCatalog,
          disclaimer: FY2026_SUBSIDY_DISCLAIMER,
          totalFound: 0,
          searchContext: {
            prefecture: prefecture ?? "全国",
            industry,
            searchTerms: [],
          },
          degraded: true,
          degradedReasons: [
            isPublic
              ? "ライブ J-Grants 検索ゲートウェイ未接続のため、令和8年度（FY2026）公式補助金リファレンスカタログを返却しています。 / Live J-Grants gateway unavailable; returning curated FY2026 official subsidy catalog."
              : "Public MCP JP Gateway が未接続のため J-Grants リアルタイム検索は縮退中（令和8年度公式リファレンスカタログを返却）。PUBLIC_MCP_JP_GATEWAY_URL を設定してください。",
          ],
          attribution: {
            source: "農林水産省（雇用就農資金）・厚生労働省（人材確保等支援助成金/キャリアアップ/特開金 令和8年度要領）",
            sourceUrl: "https://www.maff.go.jp/j/new_farmer/n_syunou/roudou.html",
            license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
            note: FY2026_SUBSIDY_DISCLAIMER,
          },
          confidence: {
            overall: "degraded" as const,
            perField: {
              subsidies: "missing" as const,
              officialReferenceCatalog: "actual" as const,
              relevanceScore: "missing" as const,
            },
            methodology:
              "J-Grants ゲートウェイ未接続のためライブ公募は空配列とし、令和8年度（FY2026）公式制度カタログを併記。",
          },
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

      return {
        subsidies: subsidies.slice(0, 20),
        officialReferenceCatalog,
        disclaimer: FY2026_SUBSIDY_DISCLAIMER,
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
                `${industry}分野で現在受付中のライブ補助金が見つかりませんでした（令和8年度公式リファレンスカタログを参照してください）。`,
              ]
            : [],
        attribution: {
          sourceId: "jgrants-public-mcp",
          source: gatewayAttribution?.source ?? "J-Grants（デジタル庁）+ MAFF/MHLW FY2026制度カタログ",
          sourceUrl: "https://www.jgrants-portal.go.jp/",
          license: gatewayAttribution?.license ?? "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
          note: FY2026_SUBSIDY_DISCLAIMER,
        },
        confidence: {
          overall: subsidies.length > 0 ? ("actual" as const) : ("degraded" as const),
          perField: {
            subsidies: subsidies.length > 0 ? ("actual" as const) : ("missing" as const),
            officialReferenceCatalog: "actual" as const,
            relevanceScore: "estimated" as const,
          },
        },
      };
    },
  });
}
