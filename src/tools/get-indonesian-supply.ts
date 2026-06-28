/**
 * intel_get_indonesian_supply — インドネシア人特定技能労働者の供給状況ツール。
 * Tool for Indonesian SSW worker supply status.
 * Tool untuk status pasokan pekerja SSW Indonesia.
 */

import type { IntelEngine } from "../core/index.js";
import { containsPii } from "../security/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { NationalityResidentFetcher } from "../adapters/nationality-resident-fetcher.js";
import { withToolSpan } from "../observability.js";

// インドネシア人の SSW 全体に占める推定割合（フォールバック推計用）
// Estimated share of Indonesian SSW workers for fallback estimation
// Perkiraan proporsi pekerja SSW Indonesia untuk estimasi cadangan
const INDONESIA_SSW_SHARE_ESTIMATE = 0.22;

const InputSchema = z
  .object({
    industry: z.string().optional().describe("対象分野 / Target industry / Bidang target"),
    prefecture: z.string().optional().describe("都道府県 / Prefecture / Prefektur"),
  })
  .strict();

interface IndustryShare {
  industry: string;
  count: number;
  shareInIndustry: number;
}

interface PrefectureCount {
  prefecture: string;
  count: number;
}

interface TestResultEntry {
  passers: number | null;
  asOf: string | null;
}

interface ConfidenceInfo {
  overall: "actual" | "estimated" | "mixed";
  perField: Record<string, "actual" | "estimated" | "missing">;
  methodology?: string;
}

interface IndonesianSupplyOutput {
  [key: string]: unknown;
  totalIndonesianSsw: number;
  byIndustry: IndustryShare[];
  byPrefecture: PrefectureCount[];
  growth: { threeYearCagr: number | null };
  testResults: {
    jftBasic: TestResultEntry;
    sswAgriculture: TestResultEntry;
  };
  degraded: boolean;
  degradedReasons: string[];
  confidence: ConfidenceInfo;
  attribution: {
    source: string;
    license: string;
    asOf: string;
    note: string;
  };
}

/**
 * intel_get_indonesian_supply ツールを登録する。
 * Register the intel_get_indonesian_supply tool.
 * Mendaftarkan tool intel_get_indonesian_supply.
 */
export function registerGetIndonesianSupply(
  server: McpServer,
  engine: IntelEngine,
  nationalityFetcher?: NationalityResidentFetcher | null,
): void {
  server.tool(
    "intel_get_indonesian_supply",
    "インドネシア人特定技能労働者の供給状況（人数・分野別・都道府県別・試験結果）を取得する。" +
      " Get Indonesian SSW worker supply status (count, by industry, by prefecture, exam results)." +
      " Mendapatkan status pasokan pekerja SSW Indonesia (jumlah, per bidang, per prefektur, hasil ujian).",
    InputSchema.shape,
    async (args: Record<string, unknown>) => {
      const parsed = InputSchema.safeParse(args);
      if (!parsed.success) {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ error: parsed.error.flatten() }),
            },
          ],
          isError: true,
        };
      }

      if (parsed.data.industry && containsPii(parsed.data.industry)) {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ error: "PII detected in input" }),
            },
          ],
          isError: true,
        };
      }
      if (parsed.data.prefecture && containsPii(parsed.data.prefecture)) {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ error: "PII detected in input" }),
            },
          ],
          isError: true,
        };
      }

      const { industry, prefecture } = parsed.data;
      const today = new Date().toISOString().slice(0, 10);

      return withToolSpan(
        "get_indonesian_supply",
        { industry: industry ?? "all", prefecture: prefecture ?? "all" },
        async () => {
          let totalIndonesianSsw = 0;
          let byIndustry: IndustryShare[] = [];
          let byPrefecture: PrefectureCount[] = [];
          let dataSource: "actual" | "estimated" = "estimated";

          // 国籍別 Fetcher が利用可能な場合は実データを取得
          // Use nationality fetcher if available for actual data
          // Gunakan fetcher kewarganegaraan jika tersedia untuk data aktual
          if (nationalityFetcher) {
            try {
              const fetchParams: {
                nationality?: string;
                industry?: string;
                prefecture?: string;
              } = { nationality: "インドネシア" };
              if (industry !== undefined) fetchParams.industry = industry;
              if (prefecture !== undefined) fetchParams.prefecture = prefecture;
              const snapshot = await nationalityFetcher.fetch(fetchParams);

              if (snapshot.rows.length > 0) {
                dataSource = "actual";
                totalIndonesianSsw = snapshot.rows.reduce((sum, r) => sum + r.count, 0);

                const industryMap = new Map<string, number>();
                const prefMap = new Map<string, number>();

                for (const row of snapshot.rows) {
                  industryMap.set(row.industry, (industryMap.get(row.industry) ?? 0) + row.count);
                  prefMap.set(row.prefecture, (prefMap.get(row.prefecture) ?? 0) + row.count);
                }

                byIndustry = [...industryMap.entries()].map(([ind, count]) => ({
                  industry: ind,
                  count,
                  shareInIndustry:
                    totalIndonesianSsw > 0 ? Number((count / totalIndonesianSsw).toFixed(4)) : 0,
                }));

                byPrefecture = [...prefMap.entries()]
                  .map(([pref, count]) => ({ prefecture: pref, count }))
                  .sort((a, b) => b.count - a.count);
              }
            } catch {
              // 国籍別 Fetcher 失敗 → フォールバック推計に移行
              // Nationality fetcher failed → fallback to estimation
              // Fetcher kewarganegaraan gagal → beralih ke estimasi cadangan
            }
          }

          // フォールバック: 全体 SSW 数から推計
          // Fallback: estimate from total SSW count
          // Cadangan: estimasi dari total jumlah SSW
          if (dataSource === "estimated") {
            const sswStats = await engine.getSswStats({
              industry: industry ?? "農業",
              prefecture,
            });
            const totalSsw = sswStats.rows.reduce((sum, r) => sum + r.count, 0);
            totalIndonesianSsw = Math.round(totalSsw * INDONESIA_SSW_SHARE_ESTIMATE);

            const industryMap = new Map<string, number>();
            const prefMap = new Map<string, number>();

            for (const row of sswStats.rows) {
              const estimated = Math.round(row.count * INDONESIA_SSW_SHARE_ESTIMATE);
              industryMap.set(row.industry, (industryMap.get(row.industry) ?? 0) + estimated);
              prefMap.set(row.prefecture, (prefMap.get(row.prefecture) ?? 0) + estimated);
            }

            byIndustry = [...industryMap.entries()].map(([ind, count]) => ({
              industry: ind,
              count,
              shareInIndustry:
                totalIndonesianSsw > 0 ? Number((count / totalIndonesianSsw).toFixed(4)) : 0,
            }));

            byPrefecture = [...prefMap.entries()]
              .map(([pref, count]) => ({ prefecture: pref, count }))
              .sort((a, b) => b.count - a.count);
          }

          // 試験結果の取得（利用可能な場合）
          // Fetch exam results if available
          // Ambil hasil ujian jika tersedia
          let jftBasic: TestResultEntry = { passers: null, asOf: null };
          let sswAgriculture: TestResultEntry = { passers: null, asOf: null };
          let examDataAvailable = false;

          const examsFetcher = engine.dataFetchers?.exams;
          if (examsFetcher) {
            try {
              const examSnapshot = await examsFetcher.fetch({
                country: "インドネシア",
                industry: industry ?? "農業",
              });
              if (examSnapshot.rows.length > 0) {
                examDataAvailable = true;
                const jft = examSnapshot.rows.find((r) => r.examType === "japanese_jft");
                const agri = examSnapshot.rows.find((r) => r.examType === "skills");
                if (jft) {
                  jftBasic = { passers: jft.passers, asOf: jft.period };
                }
                if (agri) {
                  sswAgriculture = {
                    passers: agri.passers,
                    asOf: agri.period,
                  };
                }
              }
            } catch {
              // 試験データ取得失敗はスキップ
              // Skip exam data fetch failure
              // Lewati kegagalan pengambilan data ujian
            }
          }

          // 縮退判定 / Degradation check / Pemeriksaan degradasi
          const degradedReasons: string[] = [];
          if (dataSource === "estimated") {
            degradedReasons.push(
              "国籍別データ未取得のため推計 / Nationality data unavailable, using estimation / Data kewarganegaraan tidak tersedia, menggunakan estimasi",
            );
          }
          if (!examDataAvailable) {
            degradedReasons.push(
              "試験データ未取得 / Exam data unavailable / Data ujian tidak tersedia",
            );
          }

          const output: IndonesianSupplyOutput = {
            totalIndonesianSsw,
            byIndustry,
            byPrefecture,
            growth: { threeYearCagr: null },
            testResults: {
              jftBasic,
              sswAgriculture,
            },
            degraded: degradedReasons.length > 0,
            degradedReasons,
            confidence: {
              overall: dataSource === "actual" && examDataAvailable ? "actual" : "mixed",
              perField: {
                totalIndonesianSsw: dataSource,
                byIndustry: dataSource,
                byPrefecture: dataSource,
                growth: "missing",
                testResults: examDataAvailable ? "actual" : "missing",
              },
              methodology:
                dataSource === "actual"
                  ? "e-Stat 国籍別在留者統計に基づく実測値。"
                  : `全 SSW 在留者数に推定割合（${(INDONESIA_SSW_SHARE_ESTIMATE * 100).toFixed(0)}%）を乗じた推計値。`,
            },
            attribution: {
              source: "出入国在留管理庁 在留外国人統計",
              license: "政府標準利用規約（CC BY compatible）",
              asOf: today,
              note:
                dataSource === "actual"
                  ? "国籍別実データ。"
                  : "国籍別データ未取得のため全体数からの推計値。",
            },
          };

          return {
            content: [{ type: "text" as const, text: JSON.stringify(output, null, 2) }],
            structuredContent: { ...output } as Record<string, unknown>,
          };
        },
      );
    },
  );
}
