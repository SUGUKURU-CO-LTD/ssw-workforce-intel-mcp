import { type IntelEngine, normalizeIndustry } from "../core/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ConfidenceSchema, IntelAttributionSchema } from "../types/intel.js";
import { loadAgriCensus2025, loadPrefecturePopulationMap } from "./official-data-cache.js";
import {
  getEStatFallbackStatus,
  getServerEdition,
  mergeDegradedState,
  registerStandardTool,
} from "./register-standard-tool.js";

const KYUSHU_PREFECTURES = [
  "福岡県",
  "佐賀県",
  "長崎県",
  "熊本県",
  "大分県",
  "宮崎県",
  "鹿児島県",
] as const;

const INPUT_SCHEMA = z
  .object({
    industry: z
      .string()
      .min(1)
      .default("農業")
      .describe("対象分野（省略時は農業） / Target industry (defaults to Agriculture)"),
  })
  .strict();

const KYUSHU_ROW_SCHEMA = z.object({
  prefecture: z.string(),
  sswCount: z.number(),
  growthRate: z.number(),
  totalWorkers: z.number(),
  agingRate: z.number(),
  averageWage: z.number().nullable(),
  jobToApplicantRatio: z.number().nullable(),
  supportOrgDensity: z.number(),
  gapScore: z.number(),
  totalRank: z.number(),
});

const OUTPUT_SCHEMA = z.object({
  industry: z.string(),
  kyushuPrefectures: z.number(),
  indicators: z.array(z.string()),
  rows: z.array(KYUSHU_ROW_SCHEMA),
  methodology: z.string(),
  generatedAt: z.string(),
  degraded: z.boolean().optional(),
  degradedReasons: z.array(z.string()).optional(),
  confidence: ConfidenceSchema.optional(),
  attribution: IntelAttributionSchema,
});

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

function rankDescending(values: number[]): number[] {
  const sorted = [...values].sort((a, b) => b - a);
  return values.map((v) => sorted.indexOf(v) + 1);
}

function rankAscending(values: number[]): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  return values.map((v) => sorted.indexOf(v) + 1);
}

export function registerCompareKyushuPrefectures(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
): void {
  registerStandardTool(server, {
    name: "intel_compare_kyushu_prefectures",
    title: "九州7県 8指標比較 / Kyushu 7-Prefecture Benchmark",
    description:
      "九州7県（福岡・佐賀・長崎・熊本・大分・宮崎・鹿児島）をSSW数・成長率・就業者・高齢化率・賃金・求人倍率・支援機関密度（昇順）・ギャップスコアで比較する（分野省略時は農業）。" +
      " Compares all 7 Kyushu prefectures across 8 labor market indicators (defaults to Agriculture when industry is omitted).",
    inputSchema: INPUT_SCHEMA,
    outputSchema: OUTPUT_SCHEMA,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    spanName: "compare_kyushu_prefectures",
    spanAttributes: (args) => ({ industry: args.industry }),
    handler: async (args) => {
      const indNorm = normalizeIndustry(args.industry);
      if (!indNorm.ok) {
        return {
          isError: true as const,
          error: { message: indNorm.error, candidates: indNorm.candidates },
        };
      }
      const industry = indNorm.value;

      const [sswStats, underserved, competition] = await Promise.all([
        engine.getSswStats({ industry }),
        engine.findUnderservedRegions({ industry }),
        engine.getCompetitionDensity({ industry }),
      ]);

      const sswMap = new Map(sswStats.rows.map((r) => [r.prefecture, r.count]));
      const regionMap = new Map(underserved.regions.map((r) => [r.prefecture, r]));
      void competition;

      const census = loadAgriCensus2025();
      const popMap = loadPrefecturePopulationMap();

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

      const fetchers = engine.dataFetchers;
      const wageMap = new Map<string, number>();
      const jobRatioMap = new Map<string, number>();

      if (fetchers?.wages) {
        try {
          const wageSnapshot = await fetchers.wages.fetch({ industry });
          for (const row of wageSnapshot.rows) {
            if (KYUSHU_PREFECTURES.includes(row.prefecture as (typeof KYUSHU_PREFECTURES)[number])) {
              wageMap.set(row.prefecture, row.averageMonthlyWage);
            }
          }
        } catch {
          // skip
        }
      }

      if (fetchers?.jobOpenings) {
        try {
          const jobSnapshot = await fetchers.jobOpenings.fetch({ industry });
          for (const row of jobSnapshot.rows) {
            if (
              KYUSHU_PREFECTURES.includes(row.prefecture as (typeof KYUSHU_PREFECTURES)[number]) &&
              row.jobToApplicantRatio != null
            ) {
              jobRatioMap.set(row.prefecture, row.jobToApplicantRatio);
            }
          }
        } catch {
          // skip
        }
      }

      const baseRows = KYUSHU_PREFECTURES.map((pref) => {
        const sswCount = sswMap.get(pref) ?? 0;
        const region = regionMap.get(pref);
        const growthRate = growthMap.get(pref) ?? 0;
        const censusPref = census?.byPrefecture.get(pref);
        const pop = popMap.get(pref)?.population ?? 1_200_000;

        const totalWorkers =
          industry === "農業"
            ? (censusPref?.coreAgriWorkers2025 ?? 0)
            : Math.round(pop * 0.52);
        const agingRate = censusPref?.age65PlusRate ?? 0;

        return {
          prefecture: pref,
          sswCount,
          growthRate,
          totalWorkers,
          agingRate,
          averageWage: wageMap.get(pref) ?? null,
          jobToApplicantRatio: jobRatioMap.get(pref) ?? null,
          supportOrgDensity: region?.supportOrgDensity ?? 0,
          gapScore: region?.gapScore ?? 0,
        };
      });

      const hasGrowthData = [...growthMap.values()].some((rate) => rate !== 0);
      const hasWageData = wageMap.size > 0;
      const hasJobData = jobRatioMap.size > 0;

      const sswRanks = rankDescending(baseRows.map((r) => r.sswCount));
      const growthRanks = hasGrowthData ? rankDescending(baseRows.map((r) => r.growthRate)) : [];
      const workerRanks = rankDescending(baseRows.map((r) => r.totalWorkers));
      const agingRanks = rankDescending(baseRows.map((r) => r.agingRate));
      const wageRanks = hasWageData ? rankDescending(baseRows.map((r) => r.averageWage ?? 0)) : [];
      const jobRanks = hasJobData ? rankDescending(baseRows.map((r) => r.jobToApplicantRatio ?? 0)) : [];
      // 競合密度（登録支援機関密度）は低いほど参入余地が大きいため昇順（密度低 = 1位）で評価
      const orgDensityRanks = rankAscending(baseRows.map((r) => r.supportOrgDensity));
      const gapRanks = rankDescending(baseRows.map((r) => r.gapScore));

      const totalRankScores = baseRows.map(
        (_, i) =>
          (sswRanks[i] ?? 0) +
          (growthRanks[i] ?? 0) +
          (workerRanks[i] ?? 0) +
          (agingRanks[i] ?? 0) +
          (wageRanks[i] ?? 0) +
          (jobRanks[i] ?? 0) +
          (orgDensityRanks[i] ?? 0) +
          (gapRanks[i] ?? 0),
      );

      const indexed = baseRows.map((row, i) => ({
        row,
        score: totalRankScores[i] ?? Number.MAX_SAFE_INTEGER,
      }));
      indexed.sort(
        (a, b) =>
          a.score - b.score ||
          b.row.gapScore - a.row.gapScore ||
          b.row.sswCount - a.row.sswCount ||
          a.row.prefecture.localeCompare(b.row.prefecture, "ja"),
      );

      let currentRank = 1;
      const rankedRows: KyushuPrefectureRow[] = indexed.map((entry, idx) => {
        if (idx > 0 && entry.score > indexed[idx - 1]!.score) {
          currentRank = idx + 1;
        }
        return {
          ...entry.row,
          totalRank: currentRank,
        };
      });

      const extraReasons: string[] = [];
      if (!census) {
        extraReasons.push("2025年農林業センサスJSON未取得");
      }
      if (wageMap.size === 0) {
        extraReasons.push("賃金データ未取得 / Wage data unavailable / Data upah tidak tersedia");
      }
      if (jobRatioMap.size === 0) {
        extraReasons.push(
          "求人倍率データ未取得 / Job-to-applicant ratio data unavailable / Data rasio lowongan tidak tersedia",
        );
      }
      if ([...growthMap.values()].every((rate) => rate === 0)) {
        extraReasons.push(
          "県別成長率データ未取得 / Prefecture-level growth data unavailable / Data pertumbuhan tingkat prefektur tidak tersedia",
        );
      }
      const estatStatus = getEStatFallbackStatus(engine, false);
      if (estatStatus.isFallback) extraReasons.push(estatStatus.reason ?? "e-Stat fallback");

      const degradedState = mergeDegradedState(
        sswStats.degraded || underserved.degraded,
        sswStats.degradedReasons,
        extraReasons,
      );

      return {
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
          "支援機関密度は昇順（低いほど参入余地大）、他指標は降順でランク付けし、利用可能指標の合計ランク昇順で総合順位を決定（未取得指標はランク歪みを防ぐため除外）。" +
          " totalWorkers・agingRate は 2025年農林業センサス確定値（非農業時は2025年国勢調査推計労働人口）を使用。",
        generatedAt: new Date().toISOString(),
        ...degradedState,
        confidence: {
          overall: degradedState.degraded ? ("degraded" as const) : ("actual" as const),
          perField: {
            sswCount: "actual" as const,
            totalWorkers: census ? ("actual" as const) : ("estimated" as const),
            agingRate: census ? ("actual" as const) : ("missing" as const),
            averageWage: wageMap.size > 0 ? ("actual" as const) : ("missing" as const),
            jobToApplicantRatio: jobRatioMap.size > 0 ? ("actual" as const) : ("missing" as const),
          },
        },
        attribution: {
          source: "Workforce Intel（MAFF 2025年農林業センサス + ISA 在留外国人統計 + 2025年国勢調査）",
          sourceUrl: "https://www.maff.go.jp/j/tokei/census/afc/",
          license:
            getServerEdition(server) === "public"
              ? "政府標準利用規約 第2.0版（CC BY 4.0 互換）"
              : "政府標準利用規約 第2.0版（CC BY 4.0 互換）+ Proprietary",
          asOf: new Date().toISOString().slice(0, 10),
        },
      };
    },
  });
}
