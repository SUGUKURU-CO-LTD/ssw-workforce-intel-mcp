/**
 * intel_find_branch_candidates_v2 — 支部候補スコア v2/v3 を使った戦略地域分析ツール。
 * 7軸融合スコア + 市町村・スグクル投資判断軸（v3）を統合。
 */

import type { BranchScoreV3Feature, IntelEngine, McpEdition } from "../core/index.js";
import {
  BRANCH_SCORE_V2_METHODOLOGY,
  BRANCH_SCORE_V3_METHODOLOGY,
  BranchScoreV3ResultSchema,
  calculateBranchScoresV2,
  computeBranchScoreV3,
  getPrefecturePopulation,
  normalizeIndustry,
  SSW_INDUSTRY_BY_NAME_JA,
} from "../core/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ManualExamStatsFetcher } from "../adapters/exam-stats-fetcher.js";
import { MinimumWageBundledCsvFetcher } from "../adapters/minimum-wage-bundled-csv-fetcher.js";
import { MunicipalityAgriFetcher } from "../adapters/municipality-agri-fetcher.js";
import { ManualProductionStatsFetcher } from "../adapters/production-stats-fetcher.js";
import { UI_URIS } from "../mcp-server.js";
import { ConfidenceSchema, IntelAttributionSchema } from "../types/intel.js";
import { loadPrefecturePopulationMap } from "./official-data-cache.js";
import {
  getEStatFallbackStatus,
  mergeDegradedState,
  registerStandardTool,
} from "./register-standard-tool.js";

const INPUT_SCHEMA = z
  .object({
    industry: z.string().min(1).describe("対象分野 / Target industry"),
    topN: z.number().int().min(1).max(47).default(10).describe("上位件数 / Top N"),
    minScore: z.number().min(0).max(100).default(30).describe("最低スコア閾値 / Min score"),
    municipality: z.string().optional().describe("対象市区町村（任意） / Target municipality"),
  })
  .strict();

const OUTPUT_SCHEMA = z.object({
  industry: z.string(),
  methodology: z.record(z.string(), z.unknown()),
  candidates: z.array(BranchScoreV3ResultSchema.partial({ v3AxisScores: true })),
  generatedAt: z.string(),
  degraded: z.boolean().optional(),
  degradedReasons: z.array(z.string()).optional(),
  attribution: IntelAttributionSchema,
  confidence: ConfidenceSchema,
});

export function registerFindBranchCandidatesV2(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
  isCsvFallback = false,
  edition: McpEdition = "sugukuru",
): void {
  const isPublic = edition === "public";
  registerStandardTool(server, {
    name: "intel_find_branch_candidates_v2",
    title: isPublic
      ? "拠点・進出候補 戦略スコア / Strategic Regional Entry Score"
      : "支部候補戦略スコア（v2 / v3） / Branch Strategic Score (v2 / v3)",
    description: isPublic
      ? "7軸融合スコア（生産高・人口・19分野受入枠・試験統計・最低賃金・入管審査日数）および市町村軸で進出候補地域を分析する。" +
        " Multi-axis strategic regional scoring integrating 2024 output, 2025 census, quotas, wages, and ISA review days."
      : "7軸融合スコア（v2）および市町村・スグクル投資軸（v3）による戦略地域分析。" +
        " Multi-axis branch scoring integrating output, census, quotas, exams, wages, and ISA review days.",
    inputSchema: INPUT_SCHEMA,
    outputSchema: OUTPUT_SCHEMA,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    ui: {
      resourceUri: UI_URIS.intelCommand,
      entrypoints: { aux_pane: true },
    },
    spanName: "find_branch_candidates_v2",
    spanAttributes: (args) => ({
      industry: args.industry,
      topN: args.topN,
      minScore: args.minScore,
      ...(args.municipality ? { municipality: args.municipality } : {}),
    }),
    handler: async (args) => {
      const indNorm = normalizeIndustry(args.industry);
      if (!indNorm.ok) {
        return {
          isError: true as const,
          error: { message: indNorm.error, candidates: indNorm.candidates },
        };
      }
      const industry = indNorm.value;
      const { topN, minScore, municipality } = args;

      const [sswStats, , supportOrgStats] = await Promise.all([
        engine.getSswStats({ industry }),
        engine.findUnderservedRegions({ industry }),
        engine.getCompetitionDensity({ industry }),
      ]);

      const sswByPref = new Map(sswStats.rows.map((r) => [r.prefecture, r.count]));
      const competitionMap = new Map(supportOrgStats.rows.map((r) => [r.prefecture, r]));

      const popMap = loadPrefecturePopulationMap();
      const industryMeta = SSW_INDUSTRY_BY_NAME_JA.get(industry);
      const totalNationalSsw = [...sswByPref.values()].reduce((s, v) => s + v, 0);
      const nationalQuotaRemaining = Math.max(
        0,
        (industryMeta?.fiveYearQuota ?? 73_300) - totalNationalSsw,
      );

      const jobOpeningMap = new Map<string, number>();
      const jobRatioMap = new Map<string, number>();
      const wageMap = new Map<string, number>();
      const examPasserMap = new Map<string, number>();
      const productionMap = new Map<string, number>();

      let hasJobData = false;
      let hasWageData = false;
      let hasExamData = false;
      let hasProductionData = false;

      if (engine.dataFetchers?.jobOpenings) {
        try {
          const jobData = await engine.dataFetchers.jobOpenings.fetch({ industry });
          for (const row of jobData.rows) {
            jobOpeningMap.set(
              row.prefecture,
              (jobOpeningMap.get(row.prefecture) ?? 0) + row.activeJobOpenings,
            );
            if (row.jobToApplicantRatio != null) {
              jobRatioMap.set(row.prefecture, row.jobToApplicantRatio);
            }
          }
          hasJobData = jobData.rows.length > 0;
        } catch {
          /* fallback */
        }
      }

      if (engine.dataFetchers?.wages) {
        try {
          const wageData = await engine.dataFetchers.wages.fetch({ industry });
          for (const row of wageData.rows) {
            wageMap.set(row.prefecture, row.averageMonthlyWage);
          }
          hasWageData = wageData.rows.length > 0;
        } catch {
          /* fallback */
        }
      }

      // Exam stats: v2 fetcher or bundled exam-stats/latest.json
      const examFetcher = engine.dataFetchers?.exams ?? new ManualExamStatsFetcher();
      try {
        const examData = await examFetcher.fetch({ industry });
        for (const row of examData.rows) {
          examPasserMap.set(row.country, (examPasserMap.get(row.country) ?? 0) + row.passers);
        }
        hasExamData = examData.rows.length > 0;
      } catch {
        /* fallback */
      }

      // Production stats: v2 fetcher or bundled data/production-stats/latest.json
      const prodFetcher = engine.dataFetchers?.production ?? new ManualProductionStatsFetcher();
      try {
        const prodData = await prodFetcher.fetch({ industry });
        for (const row of prodData.rows) {
          productionMap.set(
            row.prefecture,
            (productionMap.get(row.prefecture) ?? 0) + row.value,
          );
        }
        hasProductionData = prodData.rows.length > 0;
      } catch {
        /* fallback */
      }

      // V3 Municipality & Minimum Wage enrichment
      const muniFetcher = new MunicipalityAgriFetcher();
      let minWageMap = new Map<string, number>();
      try {
        const mwFetcher = new MinimumWageBundledCsvFetcher();
        for (const row of mwFetcher.getByPrefecture()) {
          minWageMap.set(row.prefecture, row.minimumWageYen);
        }
      } catch {
        minWageMap = new Map();
      }

      const municipalityHubsByPref = new Map<
        string,
        { municipality: string; livestockShare?: number }
      >();
      if (municipality || industry === "農業") {
        try {
          const hubs = await muniFetcher.fetchMunicipalityHubs(
            municipality ? { municipality } : undefined,
          );
          for (const h of hubs.rows) {
            if (!municipalityHubsByPref.has(h.prefecture)) {
              municipalityHubsByPref.set(h.prefecture, {
                municipality: h.municipality,
                ...(h.livestockShare !== undefined ? { livestockShare: h.livestockShare } : {}),
              });
            }
          }
        } catch {
          /* optional enrichment */
        }
      }

      const allPrefs = new Set([
        ...sswByPref.keys(),
        ...competitionMap.keys(),
        ...(municipality ? municipalityHubsByPref.keys() : []),
      ]);
      const totalExamPassers = [...examPasserMap.values()].reduce((s, v) => s + v, 0);

      const features: BranchScoreV3Feature[] = [];
      for (const pref of allPrefs) {
        const sswCount = sswByPref.get(pref) ?? 0;
        const comp = competitionMap.get(pref);
        const orgCount = comp?.supportOrgsCount ?? 0;
        const popInfo = popMap.get(pref);
        const population = popInfo?.population ?? getPrefecturePopulation(pref);
        const prefCode = popInfo?.prefCode ?? "00";
        const productionValue = productionMap.get(pref) ?? 0;
        const muniInfo = municipalityHubsByPref.get(pref);
        const bureau = muniFetcher.getBureauForPrefecture(pref);
        const minWageYen = minWageMap.get(pref);
        const headroom =
          minWageYen !== undefined
            ? Math.max(0, Math.min(100, Math.round(((1350 - minWageYen) / 300) * 100)))
            : undefined;

        const prefShare = sswCount / Math.max(1, totalNationalSsw);
        const quotaRemaining = Math.round(nationalQuotaRemaining * Math.max(prefShare, 1 / 47));

        features.push({
          prefecture: pref,
          prefCode,
          industry,
          activeJobOpenings: jobOpeningMap.get(pref) ?? 0,
          jobToApplicantRatio: jobRatioMap.get(pref) ?? 0,
          vacancyProxy: hasJobData ? Math.max(0, (jobOpeningMap.get(pref) ?? 0) - sswCount) : 0,
          productionValue,
          establishments: 0,
          employees: 0,
          examPassers: hasExamData ? Math.round(totalExamPassers * prefShare) : 0,
          currentResidents: sswCount,
          pipelineEstimate: 0,
          supportOrgCount: orgCount,
          supportOrgCoverage: orgCount > 0 ? Math.min(1, orgCount / 50) : 0,
          populationPerOrg: orgCount > 0 ? Math.round(population / orgCount) : population,
          averageWage: wageMap.get(pref) ?? 0,
          marketSizeProxy: productionValue,
          quotaRemaining,
          competitorDensity: orgCount,
          yoyGrowthRate: 0,
          isAgricultureRegion: industry === "農業",
          isRuralArea: population < 2_000_000,
          hasIndonesianCommunity: sswCount > 100,
          existingPresence: false,
          ...(muniInfo ? { municipality: muniInfo.municipality } : municipality ? { municipality } : {}),
          ...(muniInfo?.livestockShare !== undefined
            ? { livestockVsUplandMix: muniInfo.livestockShare }
            : {}),
          immigrationBureauLeadDays: bureau.coeAvgDays,
          ...(headroom !== undefined ? { housingAndMinWageHeadroom: headroom } : {}),
        });
      }

      const useV3 = Boolean(municipality);
      const candidates = (
        useV3
          ? computeBranchScoreV3(features, { priorityIndustries: ["農業", "漁業"] })
          : calculateBranchScoresV2(features, { priorityIndustries: ["農業", "漁業"] })
      )
        .filter((r) => r.totalScore >= minScore)
        .slice(0, topN);

      const missingAxes: string[] = [];
      if (!hasJobData) missingAxes.push("jobOpenings");
      if (!hasWageData) missingAxes.push("wages");
      if (!hasExamData) missingAxes.push("examPassers");
      if (!hasProductionData && industry === "農業") missingAxes.push("productionValue");

      const estatStatus = getEStatFallbackStatus(engine, isCsvFallback);
      const degradedState = mergeDegradedState(
        missingAxes.length > 0 || sswStats.degraded || supportOrgStats.degraded,
        [
          ...missingAxes.map(
            (axis) =>
              `${axis} データ未取得のためスコア計算で重み除外 / ${axis} data unavailable, zero-weighted`,
          ),
          ...(sswStats.degradedReasons ?? []),
          ...(supportOrgStats.degradedReasons ?? []),
        ],
        [estatStatus.isFallback ? estatStatus.reason : undefined],
      );

      return {
        industry,
        methodology: useV3 ? BRANCH_SCORE_V3_METHODOLOGY : BRANCH_SCORE_V2_METHODOLOGY,
        candidates,
        generatedAt: new Date().toISOString(),
        ...degradedState,
        attribution: {
          source:
            "Workforce Intel（MAFF 令和6年農業産出額・国勢調査2025・ISA 2026-06・19分野閣議決定枠・試験統計・2026最低賃金）",
          sourceUrl: isPublic
            ? "https://www.moj.go.jp/isa/applications/ssw/nyuukokukanri07_00215.html"
            : "https://github.com/SUGUKURU-CO-LTD/ssw-workforce-intel-mcp",
          license: isPublic
            ? "政府標準利用規約 第2.0版 (CC BY 4.0 互換)"
            : "Proprietary + 政府標準利用規約 第2.0版 (CC BY 4.0 互換)",
          asOf: new Date().toISOString().slice(0, 10),
        },
        confidence: {
          overall: degradedState.degraded ? ("degraded" as const) : ("actual" as const),
          perField: {
            currentResidents: sswStats.rows.length > 0 ? ("actual" as const) : ("missing" as const),
            supportOrgCount: supportOrgStats.confidence?.perField.supportOrgsCount ?? ("actual" as const),
            activeJobOpenings: hasJobData ? ("actual" as const) : ("missing" as const),
            productionValue: hasProductionData ? ("actual" as const) : ("missing" as const),
            examPassers: hasExamData ? ("actual" as const) : ("missing" as const),
            averageWage: hasWageData ? ("actual" as const) : ("missing" as const),
          },
          methodology:
            "SSW 在留者数・生産高・試験・人口・最賃は公式統計実測値。e-Stat 求人/賃金は v2 fetcher 接続時に実測値を使用し、未接続軸はゼロ重み再正規化。",
        },
      };
    },
  });
}
