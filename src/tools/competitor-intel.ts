/**
 * intel_competitor_intel ツール。
 * 都道府県・業界別の競合環境情報を提供する。
 * 法人番号 API 接続可能時は実データ、未接続時は正直に null を返す。
 *
 * intel_competitor_intel tool.
 * Provides competitive landscape information by prefecture and industry.
 * Returns real data when Corporate Number API is connected, or honest null when not.
 *
 * Tool intel_competitor_intel.
 * Menyediakan informasi lanskap persaingan berdasarkan prefektur dan industri.
 * Mengembalikan data nyata saat API Nomor Badan Hukum terhubung, atau null jujur saat tidak.
 */

import type { IntelEngine } from "../core/index.js";
import type { PublicMcpJpClient } from "../utils/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { withToolSpan } from "../observability.js";

const INPUT_SCHEMA = {
  prefecture: z.string().min(1).describe("都道府県 / Prefecture / Prefektur"),
  industry: z.string().min(1).describe("対象分野 / Target industry / Bidang target"),
};

interface CorporateNumberEntry {
  corporateNumber: string;
  name: string;
  prefecture: string;
}

/**
 * intel_competitor_intel ツールを登録する。
 * Register the intel_competitor_intel tool.
 * Mendaftarkan tool intel_competitor_intel.
 */
export function registerCompetitorIntel(
  server: McpServer,
  engine: IntelEngine,
  gatewayClient?: PublicMcpJpClient | null,
): void {
  server.tool(
    "intel_competitor_intel",
    "都道府県・業界別の競合環境を分析する（支援機関数・派遣会社・法人番号）。" +
      " Analyze competitive landscape by prefecture and industry (support orgs, dispatch companies, corporate numbers)." +
      " Menganalisis lanskap persaingan berdasarkan prefektur dan industri (org pendukung, perusahaan outsourcing, nomor badan hukum).",
    INPUT_SCHEMA,
    async (args: Record<string, unknown>) => {
      const prefecture = args.prefecture as string;
      const industry = args.industry as string;

      return withToolSpan("competitor_intel", { prefecture, industry }, async () => {
        // 支援機関データを取得
        // Get support org data
        // Dapatkan data organisasi pendukung
        let supportOrgsCount = 0;
        let supportOrgsConfidence: "actual" | "estimated" | "missing" = "missing";
        try {
          const competition = await engine.getCompetitionDensity({ industry, prefecture });
          const row = competition.rows.find((r) => r.prefecture === prefecture);
          if (row) {
            supportOrgsCount = row.supportOrgsCount;
            supportOrgsConfidence = "estimated";
          }
        } catch {
          // 支援機関データ取得失敗
          // Support org data fetch failed
          // Pengambilan data org pendukung gagal
        }

        // 法人番号 API から派遣会社情報を取得（ゲートウェイ接続時のみ）
        // Get dispatch company info from Corporate Number API (only when gateway is connected)
        // Dapatkan info perusahaan outsourcing dari API Nomor Badan Hukum (hanya saat gateway terhubung)
        let dispatchCompaniesCount: number | null = null;
        let dispatchCompaniesSource = "法人番号 API（未接続）";
        let dispatchCompaniesMethodology = "Phase D で法人番号 API 接続後に実数取得予定";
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
            // ゲートウェイ呼び出し失敗
            // Gateway call failed
            // Pemanggilan gateway gagal
          }
        }

        // 競合密度レベルを判定
        // Determine competitor density level
        // Tentukan tingkat kepadatan pesaing
        const competitorDensityLevel = classifyDensity(supportOrgsCount, dispatchCompaniesCount);

        // 縮退判定 / Degradation check / Pemeriksaan degradasi
        const degradedReasons: string[] = [];
        if (!gatewayClient) {
          degradedReasons.push(
            "ゲートウェイ未接続のため法人番号データなし / Gateway unavailable, no corporate number data / Gateway tidak tersedia, tidak ada data nomor badan hukum",
          );
        }
        if (dispatchCompaniesConfidence === "missing") {
          degradedReasons.push(
            "派遣会社データ未取得 / Dispatch company data unavailable / Data perusahaan outsourcing tidak tersedia",
          );
        }

        const output = {
          prefecture,
          industry,
          supportOrgs: {
            count: supportOrgsCount,
            source: "ISA registry",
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
              dispatchCompaniesConfidence === "actual" ? ("mixed" as const) : ("mixed" as const),
            perField: {
              supportOrgs: supportOrgsConfidence,
              dispatchCompanies: dispatchCompaniesConfidence,
            },
          },
          attribution: {
            source:
              dispatchCompaniesConfidence === "actual"
                ? "国税庁 法人番号公表サイト + Workforce 支援機関データベース"
                : "支援機関データベース（内部）",
            license: "政府標準利用規約（CC BY compatible）",
            asOf: new Date().toISOString().slice(0, 10),
          },
        };

        return {
          content: [{ type: "text" as const, text: JSON.stringify(output, null, 2) }],
          structuredContent: output,
        };
      });
    },
  );
}

/**
 * 業界名を法人番号検索用キーワードにマッピングする。
 * Map industry name to Corporate Number search keyword.
 * Memetakan nama industri ke kata kunci pencarian Nomor Badan Hukum.
 */
function mapIndustryToSearchKeyword(industry: string): string {
  const mapping: Record<string, string> = {
    農業: "農業",
    漁業: "水産",
    飲食料品製造業: "食品製造",
    外食業: "飲食",
    介護: "介護",
    ビルクリーニング: "清掃",
    建設: "建設",
    "造船・舶用工業": "造船",
    自動車整備: "自動車整備",
    航空: "航空",
    宿泊: "宿泊",
  };
  return mapping[industry] ?? industry;
}

/**
 * ゲートウェイ結果から法人情報を抽出する。
 * Extract corporate items from gateway result.
 * Mengekstrak item perusahaan dari hasil gateway.
 */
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

/**
 * 競合密度レベルを分類する。
 * Classify competitor density level.
 * Mengklasifikasikan tingkat kepadatan pesaing.
 */
function classifyDensity(
  supportOrgsCount: number,
  dispatchCompaniesCount: number | null,
): "low" | "medium" | "high" | "saturated" {
  const totalKnown = supportOrgsCount + (dispatchCompaniesCount ?? 0);

  if (totalKnown === 0) return "low";
  if (totalKnown < 10) return "low";
  if (totalKnown < 30) return "medium";
  if (totalKnown < 60) return "high";
  return "saturated";
}
