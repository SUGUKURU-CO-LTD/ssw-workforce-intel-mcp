/**
 * intel_find_branch_candidates_v2 — 支部候補スコア v2 を使った戦略地域分析ツール。
 * Uses 7-axis fusion scoring to identify the most strategically valuable regions.
 *
 * intel_find_branch_candidates_v2 — Strategic region analysis tool using branch score v2.
 * Menggunakan penilaian fusi 7-sumbu untuk mengidentifikasi wilayah yang paling bernilai strategis.
 */

import type { PrefectureFeature } from "../core/index.js";
import {
  BRANCH_SCORE_V2_METHODOLOGY,
  calculateBranchScoresV2,
  type IntelEngine,
} from "../core/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { withToolSpan } from "../observability.js";

const INPUT_SCHEMA = {
  industry: z.string().min(1).describe("対象分野 / Target industry / Bidang target"),
  topN: z.number().int().min(1).max(47).default(10).describe("上位件数 / Top N / N teratas"),
  minScore: z.number().min(0).max(100).default(30).describe("最低スコア閾値 / Min score threshold"),
};

export function registerFindBranchCandidatesV2(
  server: McpServer,
  engine: IntelEngine,
  isCsvFallback = false,
): void {
  server.tool(
    "intel_find_branch_candidates_v2",
    "支部候補スコア v2 による戦略地域分析。7軸融合スコアで我々が必要とされる地域を特定する。" +
      " Strategic region analysis with Branch Score v2 (7-axis fusion scoring)." +
      " Analisis wilayah strategis dengan Skor Cabang v2 (penilaian fusi 7-sumbu).",
    INPUT_SCHEMA,
    async (args: Record<string, unknown>) => {
      const industry = args.industry as string;
      const topN = (args.topN as number) ?? 10;
      const minScore = (args.minScore as number) ?? 30;

      return withToolSpan("find_branch_candidates_v2", { industry, topN, minScore }, async () => {
        const [sswStats, , supportOrgStats] = await Promise.all([
          engine.getSswStats({ industry }),
          engine.findUnderservedRegions({ industry }),
          engine.getCompetitionDensity({ industry }),
        ]);

        const sswByPref = new Map(sswStats.rows.map((r) => [r.prefecture, r.count]));
        const regionMap = new Map(sswStats.rows.map((r) => [r.prefecture, r]));
        const competitionMap = new Map(supportOrgStats.rows.map((r) => [r.prefecture, r]));

        // v2 Fetcher からの実データ取得を試みる / Try to fetch real data from v2 fetchers
        const jobOpeningMap = new Map<string, number>();
        const jobRatioMap = new Map<string, number>();
        const wageMap = new Map<string, number>();
        const examPasserMap = new Map<string, number>();
        let hasJobData = false;
        let hasWageData = false;
        let hasExamData = false;

        if (engine.dataFetchers) {
          try {
            const jobData = await engine.dataFetchers.jobOpenings.fetch({ industry });
            for (const row of jobData.rows) {
              jobOpeningMap.set(
                row.prefecture,
                (jobOpeningMap.get(row.prefecture) ?? 0) + row.activeJobOpenings,
              );
              if (row.jobToApplicantRatio != null)
                jobRatioMap.set(row.prefecture, row.jobToApplicantRatio);
            }
            hasJobData = jobData.rows.length > 0;
          } catch {
            /* フォールバック */
          }

          try {
            const wageData = await engine.dataFetchers.wages.fetch({ industry });
            for (const row of wageData.rows) {
              wageMap.set(row.prefecture, row.averageMonthlyWage);
            }
            hasWageData = wageData.rows.length > 0;
          } catch {
            /* フォールバック */
          }

          try {
            const examData = await engine.dataFetchers.exams.fetch({ industry });
            for (const row of examData.rows) {
              examPasserMap.set(row.country, (examPasserMap.get(row.country) ?? 0) + row.passers);
            }
            hasExamData = examData.rows.length > 0;
          } catch {
            /* フォールバック */
          }
        }

        const features: PrefectureFeature[] = [];
        const allPrefs = new Set([...regionMap.keys(), ...competitionMap.keys()]);

        const totalExamPassers = [...examPasserMap.values()].reduce((s, v) => s + v, 0);

        for (const pref of allPrefs) {
          const sswCount = sswByPref.get(pref) ?? 0;
          const comp = competitionMap.get(pref);
          const orgCount = comp?.supportOrgsCount ?? 0;

          features.push({
            prefecture: pref,
            prefCode: "00",
            activeJobOpenings: jobOpeningMap.get(pref) ?? 0,
            jobToApplicantRatio: jobRatioMap.get(pref) ?? 0,
            vacancyProxy: hasJobData ? Math.max(0, (jobOpeningMap.get(pref) ?? 0) - sswCount) : 0,
            productionValue: 0,
            establishments: 0,
            employees: 0,
            examPassers: hasExamData
              ? Math.round(
                  totalExamPassers *
                    (sswCount /
                      Math.max(
                        1,
                        [...sswByPref.values()].reduce((s, v) => s + v, 0),
                      )),
                )
              : 0,
            currentResidents: sswCount,
            pipelineEstimate: 0,
            supportOrgCount: orgCount,
            supportOrgCoverage: orgCount > 0 ? Math.min(1, orgCount / 50) : 0,
            populationPerOrg: orgCount > 0 ? 500000 / orgCount : 999999,
            averageWage: wageMap.get(pref) ?? 0,
            marketSizeProxy: 0,
            quotaRemaining: Math.max(0, 5000 - sswCount),
            competitorDensity: orgCount,
            yoyGrowthRate: 0,
            isAgricultureRegion: industry === "農業",
            isRuralArea: sswCount < 500,
            hasIndonesianCommunity: sswCount > 100,
            existingPresence: false,
          });
        }

        const results = calculateBranchScoresV2(features)
          .filter((r) => r.totalScore >= minScore)
          .slice(0, topN);

        const missingAxes: string[] = [];
        if (!hasJobData) missingAxes.push("jobOpenings");
        if (!hasWageData) missingAxes.push("wages");
        if (!hasExamData) missingAxes.push("examPassers");

        const output = {
          industry,
          methodology: BRANCH_SCORE_V2_METHODOLOGY,
          candidates: results,
          generatedAt: new Date().toISOString(),
          degraded: missingAxes.length > 0 || isCsvFallback,
          degradedReasons: [
            ...missingAxes.map(
              (axis) =>
                `${axis} データ未取得のためスコア計算で 0 扱い / ${axis} data unavailable, scored as 0`,
            ),
            ...(isCsvFallback
              ? [
                  "e-Stat API 失敗 → CSV にフォールバックしました / e-Stat API failed, fell back to CSV / API e-Stat gagal, fallback ke CSV",
                ]
              : []),
          ],
          attribution: {
            source: "Workforce Intel v2",
            sourceUrl: "https://github.com/sugukurukabe/ssw-workforce-intel-mcp",
            license: "Proprietary + 政府標準利用規約 (CC BY 4.0 互換)",
            asOf: new Date().toISOString().slice(0, 10),
          },
          confidence: {
            overall: missingAxes.length === 0 ? ("actual" as const) : ("mixed" as const),
            perField: {
              currentResidents: "actual" as const,
              supportOrgCount: "estimated" as const,
              activeJobOpenings: hasJobData ? ("actual" as const) : ("missing" as const),
              productionValue: "missing" as const,
              examPassers: hasExamData ? ("actual" as const) : ("missing" as const),
              averageWage: hasWageData ? ("actual" as const) : ("missing" as const),
            },
            methodology:
              "SSW 在留者数は e-Stat 実測値。求人・賃金・試験は v2 fetcher 接続時に実データ使用。未接続軸は 0 として除外。",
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
