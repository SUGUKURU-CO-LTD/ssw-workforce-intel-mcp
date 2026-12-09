/**
 * intel_find_business_opportunities ツール。
 * 全 19 分野・都道府県に基づいてビジネス機会（補助金・入札）を検索する。
 */

import { type IntelEngine, normalizeIndustry, normalizePrefecture } from "../core/index.js";
import type { GatewayCallResult, PublicMcpJpClient } from "../utils/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ConfidenceSchema, IntelAttributionSchema } from "../types/intel.js";
import { FY2026_OFFICIAL_SUBSIDY_CATALOG } from "./official-data-cache.js";
import { registerStandardTool } from "./register-standard-tool.js";

const INPUT_SCHEMA = z
  .object({
    industry: z.string().min(1).describe("対象分野 / Target industry / Bidang target"),
    prefecture: z
      .string()
      .optional()
      .describe("都道府県（省略時は全国） / Prefecture (all if omitted)"),
    lookbackDays: z
      .number()
      .int()
      .min(1)
      .max(365)
      .default(90)
      .describe("過去何日分を検索するか / Days to look back"),
  })
  .strict();

const OUTPUT_SCHEMA = z.object({
  opportunities: z.array(
    z.object({
      type: z.enum(["subsidy", "bid"]),
      title: z.string(),
      deadline: z.string().optional(),
      openingDate: z.string().optional(),
      matchScore: z.number(),
      rationale: z.string(),
      source: z.string(),
    }),
  ),
  gapContext: z
    .object({
      prefecture: z.string(),
      industry: z.string(),
      gapScore: z.number(),
    })
    .nullable(),
  degraded: z.boolean(),
  degradedReasons: z.array(z.string()),
  confidence: ConfidenceSchema,
  attribution: IntelAttributionSchema,
});

function getIndustryKeywords(industry: string): string[] {
  const mapping: Record<string, string[]> = {
    農業: ["農業", "農家", "農作", "収穫", "栽培", "農産"],
    漁業: ["漁業", "水産", "養殖", "漁獲"],
    飲食料品製造業: ["食品", "飲食", "製造", "加工"],
    外食業: ["外食", "飲食", "レストラン", "給食", "調理"],
    介護: ["介護", "福祉", "高齢者", "ケア"],
    ビルクリーニング: ["清掃", "ビルクリーニング", "メンテナンス"],
    工業製品製造業: ["製造", "工業", "機械", "電気", "電子", "素形材"],
    "素形材・産業機械・電気電子情報関連製造業": ["製造", "機械", "電気", "電子"],
    建設: ["建設", "建築", "土木", "施工"],
    "造船・舶用工業": ["造船", "舶用", "船舶"],
    自動車整備: ["自動車", "整備", "車両"],
    航空: ["航空", "空港"],
    宿泊: ["宿泊", "ホテル", "旅館"],
    自動車運送業: ["運送", "トラック", "バス", "タクシー", "運転"],
    鉄道: ["鉄道", "運輸", "軌道"],
    林業: ["林業", "森林", "伐採", "造林"],
    木材産業: ["木材", "製材", "合板"],
    物流倉庫: ["物流", "倉庫", "荷役", "配送"],
    リネンサプライ: ["リネン", "クリーニング", "洗濯"],
    資源循環: ["資源循環", "リサイクル", "廃棄物"],
  };
  return mapping[industry] ?? [industry];
}

function calculateMatchScore(title: string, industry: string, gapScore: number | null): number {
  let score = 0.3;
  for (const kw of getIndustryKeywords(industry)) {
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

interface Opportunity {
  type: "subsidy" | "bid";
  title: string;
  deadline?: string | undefined;
  openingDate?: string | undefined;
  matchScore: number;
  rationale: string;
  source: string;
}

export function registerFindBusinessOpportunities(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
  gatewayClient?: PublicMcpJpClient | null,
): void {
  registerStandardTool(server, {
    name: "intel_find_business_opportunities",
    title: "補助金・入札ビジネス機会検索 / Subsidies & Bid Opportunities",
    description:
      "全19分野・都道府県別に補助金・公的支援制度や入札機会を検索する。" +
      " Find subsidy and public procurement opportunities by industry and prefecture.",
    inputSchema: INPUT_SCHEMA,
    outputSchema: OUTPUT_SCHEMA,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: Boolean(gatewayClient) },
    spanName: "find_business_opportunities",
    spanAttributes: (args) => ({
      industry: args.industry,
      prefecture: args.prefecture ?? "all",
      lookbackDays: args.lookbackDays,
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
      const { lookbackDays } = args;

      let gapScore: number | null = null;
      let gapPrefecture: string | null = null;
      try {
        const underserved = await engine.findUnderservedRegions({ industry, prefecture });
        if (underserved.regions.length > 0) {
          const region = prefecture
            ? underserved.regions.find((r) => r.prefecture === prefecture)
            : [...underserved.regions].sort((a, b) => b.gapScore - a.gapScore)[0];
          if (region) {
            gapScore = region.gapScore;
            gapPrefecture = region.prefecture;
          }
        }
      } catch {
        // continue without gap context
      }

      const opportunities: Opportunity[] = [];
      let subsidyConfidence: "actual" | "estimated" | "missing" = "missing";
      let bidConfidence: "actual" | "estimated" | "missing" = "missing";
      let gatewayAttribution: { source: string; license: string } | undefined;

      if (gatewayClient) {
        const dateFrom = new Date(Date.now() - lookbackDays * 24 * 60 * 60 * 1000)
          .toISOString()
          .slice(0, 10);

        const subsidyResult = await gatewayClient.searchSubsidies({
          keyword: `${industry} 外国人`,
          status: "accepting",
        });
        if (subsidyResult.success) {
          subsidyConfidence = "actual";
          if (subsidyResult.attribution) gatewayAttribution = subsidyResult.attribution;
          for (const item of extractItems(subsidyResult)) {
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

        const bidResult = await gatewayClient.searchBids({
          keyword: industry,
          dateFrom,
        });
        if (bidResult.success) {
          bidConfidence = "actual";
          if (!gatewayAttribution && bidResult.attribution) {
            gatewayAttribution = bidResult.attribution;
          }
          for (const item of extractItems(bidResult)) {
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

      if (!gatewayClient) {
        const matchedCatalog = FY2026_OFFICIAL_SUBSIDY_CATALOG.filter((item) =>
          item.industries.includes(industry),
        );
        const catalogRows =
          matchedCatalog.length > 0 ? matchedCatalog : FY2026_OFFICIAL_SUBSIDY_CATALOG;

        for (const item of catalogRows) {
          const isDirectIndustryMatch = item.industries.includes(industry);
          let matchScore = isDirectIndustryMatch ? 0.65 : 0.45;
          if (item.eligibilitySummary.includes("外国人") || item.title.includes("就農")) {
            matchScore += 0.15;
          }
          if (gapScore !== null && gapScore > 50) {
            matchScore += Math.min(0.15, (gapScore - 50) / 200);
          }
          matchScore = Math.min(1.0, Math.round(matchScore * 100) / 100);
          opportunities.push({
            type: "subsidy",
            title: `${item.title}（${item.fiscalYear}）`,
            deadline: item.status,
            matchScore,
            rationale: `${item.eligibilitySummary}（上限目安: ${item.maxAmount}）。${gapPrefecture && gapScore !== null ? `${gapPrefecture}ギャップスコア ${gapScore.toFixed(1)}。` : ""}`,
            source: item.ministry,
          });
        }
        subsidyConfidence = "estimated";
      }

      opportunities.sort((a, b) => b.matchScore - a.matchScore);

      const overallConfidence =
        subsidyConfidence === "actual" ||
        bidConfidence === "actual" ||
        subsidyConfidence === "estimated"
          ? "mixed"
          : "missing";

      const degradedReasons: string[] = [];
      if (!gatewayClient) {
        degradedReasons.push(
          "ゲートウェイ未接続のため令和8年度（FY2026）公式補助金カタログから代替候補を抽出 / Synthesized from FY2026 official subsidy catalog (gateway unavailable)",
        );
      }
      if (opportunities.length === 0) {
        degradedReasons.push("該当する機会なし / No matching opportunities found");
      }

      return {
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
                : subsidyConfidence === "estimated"
                  ? ("estimated" as const)
                  : ("missing" as const),
            gapContext: gapScore !== null ? ("estimated" as const) : ("missing" as const),
          },
        },
        attribution: {
          source: gatewayAttribution?.source ?? "Workforce Intel",
          license: gatewayAttribution?.license ?? "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
          asOf: new Date().toISOString().slice(0, 10),
        },
      };
    },
  });
}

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

function buildSubsidyRationale(
  industry: string,
  prefecture: string | null,
  gapScore: number | null,
  matchScore: number,
): string {
  const parts: string[] = [`${industry}関連の補助金`];
  if (prefecture && gapScore !== null && gapScore > 50) {
    parts.push(`${prefecture}は高ギャップ地域（スコア ${gapScore.toFixed(1)}）`);
  }
  parts.push(`マッチ度 ${(matchScore * 100).toFixed(0)}%`);
  return parts.join("。");
}

function buildBidRationale(industry: string, matchScore: number): string {
  return `${industry}分野に関連する公的入札案件。マッチ度 ${(matchScore * 100).toFixed(0)}%。`;
}
