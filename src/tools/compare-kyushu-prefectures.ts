/**
 * intel_compare_kyushu_prefectures — 九州 7 県を 8 指標で比較するツール。
 * Compares 7 Kyushu prefectures across 8 indicators for strategic analysis.
 * Membandingkan 7 prefektur Kyushu di 8 indikator untuk analisis strategis.
 */

import type { IntelEngine } from "../core/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { withToolSpan } from "../observability.js";

// 九州 7 県 / 7 Kyushu prefectures / 7 prefektur Kyushu
const KYUSHU_PREFECTURES = [
  "福岡県",
  "佐賀県",
  "長崎県",
  "熊本県",
  "大分県",
  "宮崎県",
  "鹿児島県",
] as const;

const INPUT_SCHEMA = {
  industry: z.string().min(1).describe("対象分野 / Target industry / Bidang target"),
};

interface KyushuPrefectureRow {
  prefecture: string;
  sswCount: number;
  growthRate: number;
  totalWorkers: number;
  agingRate: number;
  averageWage: number | null;
  jobToApplicantRatio: number | null;
  supportOrgDensity: number;
  gapScore: number;
  totalRank: number;
}

/**
 * 各指標のランクを付与する。値が大きいほど上位（rank = 1）。
 * Assign rank for each metric. Higher value = higher rank (rank 1).
 * Memberikan peringkat untuk setiap metrik. Nilai lebih tinggi = peringkat lebih tinggi (rank 1).
 */
function rankDescending(values: number[]): number[] {
  const sorted = [...values].sort((a, b) => b - a);
  return values.map((v) => sorted.indexOf(v) + 1);
}

export function registerCompareKyushuPrefectures(server: McpServer, engine: IntelEngine): void {
  server.tool(
    "intel_compare_kyushu_prefectures",
    "九州 7 県（福岡・佐賀・長崎・熊本・大分・宮崎・鹿児島）を 8 指標で比較する。" +
      " Compare 7 Kyushu prefectures across 8 indicators (SSW count, growth, workers, aging, wage, job ratio, support org density, gap score)." +
      " Membandingkan 7 prefektur Kyushu di 8 indikator (jumlah SSW, pertumbuhan, pekerja, penuaan, upah, rasio lowongan, kepadatan org pendukung, skor gap).",
    INPUT_SCHEMA,
    async (args: Record<string, unknown>) => {
      const industry = args.industry as string;

      return withToolSpan("compare_kyushu_prefectures", { industry }, async () => {
        // 並列でデータ取得 / Fetch data in parallel / Ambil data secara paralel
        const [sswStats, underserved, competition] = await Promise.all([
          engine.getSswStats({ industry }),
          engine.findUnderservedRegions({ industry }),
          engine.getCompetitionDensity({ industry }),
        ]);

        const sswMap = new Map(sswStats.rows.map((r) => [r.prefecture, r.count]));
        const regionMap = new Map(underserved.regions.map((r) => [r.prefecture, r]));
        void competition;

        const currentYear = new Date().getFullYear();
        const growthEntries = await Promise.all(
          KYUSHU_PREFECTURES.map(async (pref) => {
            try {
              const growth = await engine.getIndustryGrowth({
                industry,
                prefecture: pref,
                fromYear: currentYear - 3,
                toYear: currentYear,
              });
              const latestMeasured = [...growth.rows]
                .reverse()
                .find((row) => row.yoyGrowthRate !== null);
              return [pref, latestMeasured?.yoyGrowthRate ?? growth.cagr ?? 0] as const;
            } catch {
              return [pref, 0] as const;
            }
          }),
        );
        const growthMap = new Map<string, number>(growthEntries);

        // v2 Fetcher からの賃金・求人データ取得
        // Fetch wage/job data from v2 fetchers
        // Ambil data upah/lowongan dari v2 fetcher
        const fetchers = engine.dataFetchers;
        const wageMap = new Map<string, number>();
        const jobRatioMap = new Map<string, number>();

        if (fetchers) {
          try {
            const wageSnapshot = await fetchers.wages.fetch({ industry });
            for (const row of wageSnapshot.rows) {
              if (
                KYUSHU_PREFECTURES.includes(row.prefecture as (typeof KYUSHU_PREFECTURES)[number])
              ) {
                wageMap.set(row.prefecture, row.averageMonthlyWage);
              }
            }
          } catch {
            // v2 fetcher がエラーの場合はスキップ
          }

          try {
            const jobSnapshot = await fetchers.jobOpenings.fetch({ industry });
            for (const row of jobSnapshot.rows) {
              if (
                KYUSHU_PREFECTURES.includes(
                  row.prefecture as (typeof KYUSHU_PREFECTURES)[number],
                ) &&
                row.jobToApplicantRatio != null
              ) {
                jobRatioMap.set(row.prefecture, row.jobToApplicantRatio);
              }
            }
          } catch {
            // v2 fetcher がエラーの場合はスキップ
          }
        }

        // 各県の 8 指標を構築 / Build 8 metrics per prefecture / Bangun 8 metrik per prefektur
        const baseRows = KYUSHU_PREFECTURES.map((pref) => {
          const sswCount = sswMap.get(pref) ?? 0;
          const region = regionMap.get(pref);

          const growthRate = growthMap.get(pref) ?? 0;

          return {
            prefecture: pref,
            sswCount,
            growthRate,
            totalWorkers: region?.laborGap ?? 0,
            agingRate: region?.foreignDependencyRate ?? 0,
            averageWage: wageMap.get(pref) ?? null,
            jobToApplicantRatio: jobRatioMap.get(pref) ?? null,
            supportOrgDensity: region?.supportOrgDensity ?? 0,
            gapScore: region?.gapScore ?? 0,
          };
        });

        // ランキング計算: 8 指標それぞれランク付けし合計ランクを算出
        // Ranking: rank each of 8 metrics and compute total rank
        // Peringkat: beri peringkat masing-masing 8 metrik dan hitung peringkat total
        const sswRanks = rankDescending(baseRows.map((r) => r.sswCount));
        const growthRanks = rankDescending(baseRows.map((r) => r.growthRate));
        const workerRanks = rankDescending(baseRows.map((r) => r.totalWorkers));
        const agingRanks = rankDescending(baseRows.map((r) => r.agingRate));
        const wageRanks = rankDescending(baseRows.map((r) => r.averageWage ?? 0));
        const jobRanks = rankDescending(baseRows.map((r) => r.jobToApplicantRatio ?? 0));
        const orgDensityRanks = rankDescending(baseRows.map((r) => r.supportOrgDensity));
        const gapRanks = rankDescending(baseRows.map((r) => r.gapScore));

        const totalRankScores = baseRows.map((_, i) => {
          return (
            (sswRanks[i] ?? 0) +
            (growthRanks[i] ?? 0) +
            (workerRanks[i] ?? 0) +
            (agingRanks[i] ?? 0) +
            (wageRanks[i] ?? 0) +
            (jobRanks[i] ?? 0) +
            (orgDensityRanks[i] ?? 0) +
            (gapRanks[i] ?? 0)
          );
        });

        // 合計ランクで最終ランク付け（合計が小さいほど上位）
        // Final ranking by total rank sum (lower sum = higher rank)
        // Peringkat akhir berdasarkan jumlah rank (jumlah lebih rendah = peringkat lebih tinggi)
        const sortedTotalScores = [...totalRankScores].sort((a, b) => a - b);
        const finalRanks = totalRankScores.map((s) => sortedTotalScores.indexOf(s) + 1);

        const rankedRows: KyushuPrefectureRow[] = baseRows
          .map(
            (row, i): KyushuPrefectureRow => ({
              ...row,
              totalRank: finalRanks[i] ?? baseRows.length,
            }),
          )
          .sort((a, b) => a.totalRank - b.totalRank);

        // 縮退判定 / Degradation check / Pemeriksaan degradasi
        const degradedReasons: string[] = [];
        if (wageMap.size === 0) {
          degradedReasons.push(
            "賃金データ未取得 / Wage data unavailable / Data upah tidak tersedia",
          );
        }
        if (jobRatioMap.size === 0) {
          degradedReasons.push(
            "求人倍率データ未取得 / Job-to-applicant ratio data unavailable / Data rasio lowongan tidak tersedia",
          );
        }
        if ([...growthMap.values()].every((rate) => rate === 0)) {
          degradedReasons.push(
            "県別成長率データ未取得 / Prefecture-level growth data unavailable / Data pertumbuhan tingkat prefektur tidak tersedia",
          );
        }

        const output = {
          industry,
          kyushuPrefectures: KYUSHU_PREFECTURES.length,
          indicators: [
            "sswCount",
            "growthRate",
            "totalWorkers",
            "agingRate",
            "averageWage",
            "jobToApplicantRatio",
            "supportOrgDensity",
            "gapScore",
          ],
          rows: rankedRows,
          methodology:
            "8 指標それぞれ降順ランク（1 位〜7 位）を付け、合計ランクが低い順に総合順位を決定。" +
            " growthRate は getIndustryGrowth の最新 YoY または CAGR を使用（取得不可時は 0）。" +
            " Each of 8 indicators is ranked descending (1st–7th), and the total rank sum determines overall order." +
            " growthRate uses the latest YoY or CAGR from getIndustryGrowth (0 when unavailable)." +
            " Setiap 8 indikator diberi peringkat menurun (1–7), dan jumlah peringkat menentukan urutan keseluruhan.",
          generatedAt: new Date().toISOString(),
          degraded: degradedReasons.length > 0,
          degradedReasons,
          attribution: {
            source: "Workforce Intel",
            sourceUrl: "https://github.com/sugukurukabe/ssw-workforce-intel-mcp",
            license: "Proprietary + 政府標準利用規約 (CC BY 4.0 互換)",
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
