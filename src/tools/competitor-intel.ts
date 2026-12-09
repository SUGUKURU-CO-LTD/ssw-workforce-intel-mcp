/**
 * intel_competitor_intel ツール。
 * 都道府県・全 19 分野別の競合環境情報を提供する。
 */

import { type IntelEngine, normalizeIndustry, normalizePrefecture } from "../core/index.js";
import type { PublicMcpJpClient } from "../utils/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ConfidenceSchema, IntelAttributionSchema } from "../types/intel.js";
import { registerStandardTool } from "./register-standard-tool.js";

const INPUT_SCHEMA = z
  .object({
    prefecture: z.string().min(1).describe("都道府県 / Prefecture / Prefektur"),
    industry: z.string().min(1).describe("対象分野 / Target industry / Bidang target"),
  })
  .strict();

const OUTPUT_SCHEMA = z.object({
  prefecture: z.string(),
  industry: z.string(),
  supportOrgs: z.object({
    count: z.number().int().nonnegative(),
    source: z.string(),
  }),
  dispatchCompanies: z.object({
    count: z.number().int().nonnegative().nullable(),
    source: z.string(),
    methodology: z.string(),
  }),
  corporateNumbers: z.array(
    z.object({
      corporateNumber: z.string(),
      name: z.string(),
      prefecture: z.string(),
    }),
  ),
  competitorDensityLevel: z.enum(["low", "medium", "high", "saturated"]),
  degraded: z.boolean(),
  degradedReasons: z.array(z.string()),
  confidence: ConfidenceSchema,
  attribution: IntelAttributionSchema,
});

interface CorporateNumberEntry {
  corporateNumber: string;
  name: string;
  prefecture: string;
}

export function registerCompetitorIntel(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
  gatewayClient?: PublicMcpJpClient | null,
): void {
  registerStandardTool(server, {
    name: "intel_competitor_intel",
    title: "競合環境分析（支援機関・法人数） / Competitor Landscape",
    description:
      "都道府県×19分野の登録支援機関数と競合密度レベル（任意で法人番号検索）を分析する。" +
      " Analyze competitive landscape by prefecture and SSW industry.",
    inputSchema: INPUT_SCHEMA,
    outputSchema: OUTPUT_SCHEMA,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: Boolean(gatewayClient) },
    spanName: "competitor_intel",
    spanAttributes: (args) => ({
      prefecture: args.prefecture,
      industry: args.industry,
    }),
    handler: async (args) => {
      const prefNorm = normalizePrefecture(args.prefecture);
      if (!prefNorm.ok) {
        return {
          isError: true as const,
          error: `${prefNorm.error} 候補例: ${prefNorm.candidates.slice(0, 10).join("、")}…`,
        };
      }
      const indNorm = normalizeIndustry(args.industry);
      if (!indNorm.ok) {
        return {
          isError: true as const,
          error: `${indNorm.error} 候補: ${indNorm.candidates.join("、")}`,
        };
      }
      const prefecture = prefNorm.value;
      const industry = indNorm.value;

      let supportOrgsCount = 0;
      let supportOrgsConfidence: "actual" | "estimated" | "missing" = "missing";
      try {
        const competition = await engine.getCompetitionDensity({ industry, prefecture });
        const row = competition.rows.find((r) => r.prefecture === prefecture);
        if (row) {
          supportOrgsCount = row.supportOrgsCount;
          supportOrgsConfidence = competition.confidence?.perField.supportOrgsCount ?? "actual";
        }
      } catch {
        // ignore
      }

      let dispatchCompaniesCount: number | null = null;
      let dispatchCompaniesSource = "法人番号 API（未接続）";
      let dispatchCompaniesMethodology = "Public MCP JP Gateway（法人番号 API）接続後に実数取得";
      let dispatchCompaniesConfidence: "actual" | "estimated" | "missing" = "missing";
      const corporateNumbers: CorporateNumberEntry[] = [];

      if (gatewayClient) {
        try {
          const industryKeyword = mapIndustryToSearchKeyword(industry);
          const result = await gatewayClient.searchCorporateNumber({
            name: `${industryKeyword} 派遣`,
            prefecture,
          });

          if (result.success) {
            const items = extractCorporateItems(result.data);
            dispatchCompaniesCount = items.length;
            dispatchCompaniesSource = "法人番号 API（国税庁）";
            dispatchCompaniesMethodology = `「${industryKeyword} 派遣」で法人番号検索した結果`;
            dispatchCompaniesConfidence = "actual";

            for (const item of items.slice(0, 20)) {
              corporateNumbers.push({
                corporateNumber: String(item.corporateNumber ?? item.corporate_number ?? ""),
                name: String(item.name ?? ""),
                prefecture: String(item.prefecture ?? prefecture),
              });
            }
          }
        } catch {
          // gateway failure
        }
      }

      const competitorDensityLevel = classifyDensity(supportOrgsCount, dispatchCompaniesCount);

      const degradedReasons: string[] = [];
      if (!gatewayClient) {
        degradedReasons.push(
          "ゲートウェイ未接続のため法人番号データなし / Gateway unavailable, no corporate number data",
        );
      }
      if (dispatchCompaniesConfidence === "missing") {
        degradedReasons.push(
          "派遣会社データ未取得 / Dispatch company data unavailable",
        );
      }

      return {
        prefecture,
        industry,
        supportOrgs: {
          count: supportOrgsCount,
          source: "出入国在留管理庁 登録支援機関登録簿",
        },
        dispatchCompanies: {
          count: dispatchCompaniesCount,
          source: dispatchCompaniesSource,
          methodology: dispatchCompaniesMethodology,
        },
        corporateNumbers,
        competitorDensityLevel,
        degraded: degradedReasons.length > 0,
        degradedReasons,
        confidence: {
          overall:
            dispatchCompaniesConfidence === "actual" && supportOrgsConfidence === "actual"
              ? ("actual" as const)
              : ("mixed" as const),
          perField: {
            supportOrgs: supportOrgsConfidence,
            dispatchCompanies: dispatchCompaniesConfidence,
          },
        },
        attribution: {
          source:
            dispatchCompaniesConfidence === "actual"
              ? "国税庁 法人番号公表サイト + 出入国在留管理庁 登録支援機関登録簿"
              : "出入国在留管理庁 登録支援機関登録簿（Curation JSON）",
          license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
          asOf: new Date().toISOString().slice(0, 10),
        },
      };
    },
  });
}

function mapIndustryToSearchKeyword(industry: string): string {
  const mapping: Record<string, string> = {
    農業: "農業",
    漁業: "水産",
    飲食料品製造業: "食品製造",
    外食業: "飲食",
    介護: "介護",
    ビルクリーニング: "清掃",
    工業製品製造業: "製造",
    "素形材・産業機械・電気電子情報関連製造業": "製造",
    建設: "建設",
    "造船・舶用工業": "造船",
    自動車整備: "自動車整備",
    航空: "航空",
    宿泊: "宿泊",
    自動車運送業: "運送",
    鉄道: "鉄道",
    林業: "林業",
    木材産業: "木材",
    物流倉庫: "物流",
    リネンサプライ: "リネン",
    資源循環: "リサイクル",
  };
  return mapping[industry] ?? industry;
}

function extractCorporateItems(data: unknown): Record<string, unknown>[] {
  if (Array.isArray(data)) return data as Record<string, unknown>[];
  if (data && typeof data === "object") {
    const obj = data as Record<string, unknown>;
    if (Array.isArray(obj.items)) return obj.items as Record<string, unknown>[];
    if (Array.isArray(obj.results)) return obj.results as Record<string, unknown>[];
    if (Array.isArray(obj.corporations)) return obj.corporations as Record<string, unknown>[];
  }
  return [];
}

function classifyDensity(
  supportOrgsCount: number,
  dispatchCompaniesCount: number | null,
): "low" | "medium" | "high" | "saturated" {
  const totalKnown = supportOrgsCount + (dispatchCompaniesCount ?? 0);
  if (totalKnown < 10) return "low";
  if (totalKnown < 30) return "medium";
  if (totalKnown < 60) return "high";
  return "saturated";
}
