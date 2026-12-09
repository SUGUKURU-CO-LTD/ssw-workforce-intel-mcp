/**
 * intel_get_indonesian_supply — インドネシア人特定技能労働者の供給状況ツール。
 * ISA 2026-06-30 インドネシア構成比 (25.2%)・JFT-Basic・NCA ASAT 公式試験統計に対応。
 */

import {
  type IntelEngine,
  normalizeIndustry,
  normalizePrefecture,
} from "../core/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ManualExamStatsFetcher } from "../adapters/exam-stats-fetcher.js";
import type { NationalityResidentFetcher } from "../adapters/nationality-resident-fetcher.js";
import { ConfidenceSchema, IntelAttributionSchema } from "../types/intel.js";
import {
  getEStatFallbackStatus,
  mergeDegradedState,
  registerStandardTool,
} from "./register-standard-tool.js";

/**
 * 出入国在留管理庁 令和8年6月末（2026-06-30）特定技能在留外国人におけるインドネシア人割合 25.2%。
 */
const INDONESIA_SSW_SHARE_2026_06 = 0.252;

const INPUT_SCHEMA = z
  .object({
    industry: z.string().optional().describe("対象分野 / Target industry"),
    prefecture: z.string().optional().describe("都道府県 / Prefecture"),
  })
  .strict();

const OUTPUT_SCHEMA = z.object({
  totalIndonesianSsw: z.number().int().nonnegative(),
  byIndustry: z.array(
    z.object({
      industry: z.string(),
      count: z.number().int().nonnegative(),
      shareInIndustry: z.number(),
    }),
  ),
  byPrefecture: z.array(
    z.object({
      prefecture: z.string(),
      count: z.number().int().nonnegative(),
    }),
  ),
  growth: z.object({ threeYearCagr: z.number().nullable() }),
  testResults: z.object({
    jftBasic: z.object({
      passers: z.number().nullable(),
      passRate: z.number().nullable().optional(),
      asOf: z.string().nullable(),
    }),
    sswAgriculture: z.object({
      passers: z.number().nullable(),
      passRate: z.number().nullable().optional(),
      asOf: z.string().nullable(),
    }),
    asatTier2Benchmark: z
      .object({
        passRateRangeMin: z.number(),
        passRateRangeMax: z.number(),
        typicalPassRate2025: z.number(),
        note: z.string(),
      })
      .nullable()
      .optional(),
  }),
  indonesiaShareApplied: z.number(),
  degraded: z.boolean().optional(),
  degradedReasons: z.array(z.string()).optional(),
  confidence: ConfidenceSchema,
  attribution: IntelAttributionSchema,
});

export function registerGetIndonesianSupply(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
  nationalityFetcher?: NationalityResidentFetcher | null,
): void {
  registerStandardTool(server, {
    name: "intel_get_indonesian_supply",
    title: "インドネシア人特定技能 供給・試験実績 / Indonesian SSW Supply & Exams",
    description:
      "インドネシア人特定技能労働者の供給状況（構成比・分野別・都道府県別・JFT-Basic/ASAT試験結果）を返す。" +
      " Returns Indonesian SSW worker supply estimates, distribution, and JFT-Basic/ASAT exam benchmarks.",
    inputSchema: INPUT_SCHEMA,
    outputSchema: OUTPUT_SCHEMA,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    spanName: "get_indonesian_supply",
    spanAttributes: (args) => ({
      industry: args.industry ?? "all",
      prefecture: args.prefecture ?? "all",
    }),
    handler: async (args) => {
      let industry: string | undefined;
      if (args.industry !== undefined) {
        const indNorm = normalizeIndustry(args.industry);
        if (!indNorm.ok) {
          return {
            isError: true as const,
            error: { message: indNorm.error, candidates: indNorm.candidates },
          };
        }
        industry = indNorm.value;
      }

      let prefecture: string | undefined;
      if (args.prefecture !== undefined) {
        const prefNorm = normalizePrefecture(args.prefecture);
        if (!prefNorm.ok) {
          return {
            isError: true as const,
            error: { message: prefNorm.error, candidates: prefNorm.candidates },
          };
        }
        prefecture = prefNorm.value;
      }
      const today = new Date().toISOString().slice(0, 10);

      let totalIndonesianSsw = 0;
      let byIndustry: { industry: string; count: number; shareInIndustry: number }[] = [];
      let byPrefecture: { prefecture: string; count: number }[] = [];
      let dataSource: "actual" | "estimated" = "estimated";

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

          if (!snapshot.metadata?.isFallback && snapshot.rows.length > 0) {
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
          // Nationality fetcher failed -> fallback estimation
        }
      }

      let sswStatsDegraded = false;
      let sswStatsDegradedReasons: string[] = [];
      if (dataSource === "estimated") {
        const sswStats = await engine.getSswStats({
          industry: industry ?? "農業",
          prefecture,
        });
        sswStatsDegraded = Boolean(sswStats.degraded);
        sswStatsDegradedReasons = sswStats.degradedReasons ?? [];

        const totalSsw = sswStats.rows.reduce((sum, r) => sum + r.count, 0);
        totalIndonesianSsw = Math.round(totalSsw * INDONESIA_SSW_SHARE_2026_06);

        const industryMap = new Map<string, number>();
        const prefMap = new Map<string, number>();

        for (const row of sswStats.rows) {
          const estimated = Math.round(row.count * INDONESIA_SSW_SHARE_2026_06);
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

      // Exam stats: v2 fetcher or bundled ManualExamStatsFetcher (src/data/exam-stats/latest.json)
      let jftBasic: { passers: number | null; passRate?: number | null; asOf: string | null } = {
        passers: null,
        passRate: null,
        asOf: null,
      };
      let sswAgriculture: {
        passers: number | null;
        passRate?: number | null;
        asOf: string | null;
      } = {
        passers: null,
        passRate: null,
        asOf: null,
      };
      let examDataAvailable = false;

      const bundledExamFetcher = new ManualExamStatsFetcher();
      const examsFetcher = engine.dataFetchers?.exams ?? bundledExamFetcher;
      try {
        const examSnapshot = await examsFetcher.fetch({
          country: "インドネシア",
        });
        if (examSnapshot.rows.length > 0) {
          examDataAvailable = true;
          const jft = examSnapshot.rows.find((r) => r.examType === "japanese_jft");
          const targetIndustry = industry ?? "農業";
          const agri =
            examSnapshot.rows.find(
              (r) => r.examType === "skills" && r.industry === targetIndustry,
            ) ??
            examSnapshot.rows.find(
              (r) => r.examType === "skills" && r.industry.startsWith(targetIndustry),
            );
          if (jft) {
            jftBasic = { passers: jft.passers, passRate: jft.passRate, asOf: jft.period };
          }
          if (agri) {
            sswAgriculture = {
              passers: agri.passers,
              passRate: agri.passRate,
              asOf: agri.period,
            };
          }
        }
      } catch {
        // Exam fetch failure
      }

      const asatTier2Benchmark = await bundledExamFetcher.getTier2Benchmark();

      const extraReasons: string[] = [];
      if (dataSource === "estimated") {
        extraReasons.push(
          "国籍別 e-Stat データ未接続のため ISA 2026-06-30 インドネシア構成比 (25.2%) で推計 / Nationality API unavailable, estimated via ISA 2026-06-30 share (25.2%)",
        );
      }
      if (!examDataAvailable) {
        extraReasons.push("試験データ未取得 / Exam data unavailable / Data ujian tidak tersedia");
      }
      const estatStatus = getEStatFallbackStatus(engine, false);
      if (estatStatus.isFallback) extraReasons.push(estatStatus.reason ?? "e-Stat fallback");

      const degradedState = mergeDegradedState(
        sswStatsDegraded,
        sswStatsDegradedReasons,
        extraReasons,
      );

      const overallConfidence: "actual" | "mixed" | "degraded" =
        dataSource === "actual" && examDataAvailable && !sswStatsDegraded
          ? "actual"
          : examDataAvailable && totalIndonesianSsw > 0
            ? "mixed"
            : "degraded";

      return {
        totalIndonesianSsw,
        byIndustry,
        byPrefecture,
        growth: { threeYearCagr: null },
        testResults: {
          jftBasic,
          sswAgriculture,
          asatTier2Benchmark,
        },
        indonesiaShareApplied: INDONESIA_SSW_SHARE_2026_06,
        ...degradedState,
        confidence: {
          overall: overallConfidence,
          perField: {
            totalIndonesianSsw: dataSource,
            byIndustry: dataSource,
            byPrefecture: dataSource,
            growth: "missing" as const,
            testResults: examDataAvailable ? ("actual" as const) : ("missing" as const),
          },
          methodology:
            dataSource === "actual"
              ? "e-Stat 国籍別在留者統計および JFT-Basic / ASAT 公式試験実績に基づく実測値。"
              : `全 SSW 在留者数に ISA 2026-06-30 インドネシア人構成比（${(INDONESIA_SSW_SHARE_2026_06 * 100).toFixed(1)}%）を乗じた推計値＋JFT-Basic/ASAT公式試験実績。`,
        },
        attribution: {
          source:
            "出入国在留管理庁 在留外国人統計（2026-06-30）+ 国際交流基金 JFT-Basic + 全国農業会議所 ASAT",
          license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
          asOf: today,
          note:
            dataSource === "actual"
              ? "国籍別実データ。"
              : "国籍別データ未接続のため 2026-06-30 公式シェア (25.2%) による推計値。",
        },
      };
    },
  });
}
