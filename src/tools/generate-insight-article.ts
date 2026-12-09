/**
 * intel_generate_insight_article — 統計シグナルから記事草案を自動生成するツール。
 */

import type {
  GapDataForSignal,
  GrowthDataForSignal,
  McpEdition,
  QuotaStatusForSignal,
} from "../core/index.js";
import {
  detectSignals,
  forecastDemand,
  generateInsightArticle,
  type IntelEngine,
  normalizeIndustry,
} from "../core/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ConfidenceSchema, IntelAttributionSchema } from "../types/intel.js";
import {
  getEStatFallbackStatus,
  mergeDegradedState,
  registerStandardTool,
} from "./register-standard-tool.js";

const INPUT_SCHEMA = z
  .object({
    industry: z.string().min(1).describe("対象分野 / Target industry / Bidang target"),
    targetPlatform: z
      .enum(["zenn", "qiita", "blog", "internal"])
      .default("internal")
      .describe("記事プラットフォーム / Target platform / Platform target"),
    includeForecast: z
      .boolean()
      .default(true)
      .describe("需要予測を含む / Include forecast / Sertakan perkiraan"),
  })
  .strict();

const OUTPUT_SCHEMA = z.object({
  article: z.record(z.string(), z.unknown()),
  signalsDetected: z.number().int().nonnegative(),
  topSignals: z.array(z.record(z.string(), z.unknown())),
  attribution: IntelAttributionSchema,
  degraded: z.boolean().optional(),
  degradedReasons: z.array(z.string()).optional(),
  confidence: ConfidenceSchema,
});

export function registerGenerateInsightArticle(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
  isCsvFallback = false,
  edition: McpEdition = "sugukuru",
): void {
  const isPublic = edition === "public";
  registerStandardTool(server, {
    name: "intel_generate_insight_article",
    title: "統計シグナル記事草案生成 / Insight Article Generator",
    description:
      "実統計・登録支援機関数・時系列シグナルから記事草案を生成する。" +
      " Draft market insight articles from verified SSW signals.",
    inputSchema: INPUT_SCHEMA,
    outputSchema: OUTPUT_SCHEMA,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    spanName: "generate_insight_article",
    spanAttributes: (args) => ({
      industry: args.industry,
      targetPlatform: args.targetPlatform,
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
      const industryMeta = indNorm.industry;
      const { targetPlatform, includeForecast } = args;

      const currentYear = new Date().getFullYear();
      const [quotaStatus, underserved, competition, growthResult] = await Promise.all([
        engine.getQuotaStatus({ industry, includeNew2024: true }),
        engine.findUnderservedRegions({ industry }),
        engine.getCompetitionDensity({ industry }),
        engine
          .getIndustryGrowth({
            industry,
            fromYear: currentYear - 3,
            toYear: currentYear,
          })
          .catch(() => null),
      ]);

      const quotaSignals: QuotaStatusForSignal[] = quotaStatus.rows.map((r) => ({
        industry: r.industry,
        currentCount: r.currentCount,
        fiveYearQuota: r.fiveYearQuota ?? 0,
        utilizationRate: r.utilizationRate,
      }));

      const supportOrgCountByPref = new Map(
        competition.rows.map((row) => [row.prefecture, row.supportOrgsCount]),
      );

      const gapSignals: GapDataForSignal[] = underserved.regions.map((r) => ({
        industry,
        prefecture: r.prefecture,
        gapScore: r.gapScore,
        supportOrgCount: supportOrgCountByPref.get(r.prefecture) ?? Math.round(r.supportOrgDensity),
      }));

      const validGrowthRows = growthResult
        ? growthResult.rows.filter((r) => r.sswCount > 0).sort((a, b) => a.year - b.year)
        : [];
      const growthSignals: GrowthDataForSignal[] = [];
      for (let i = 1; i < validGrowthRows.length; i++) {
        const prev = validGrowthRows[i - 1]!;
        const curr = validGrowthRows[i]!;
        const growthRate = prev.sswCount > 0 ? (curr.sswCount - prev.sswCount) / prev.sswCount : 0;
        growthSignals.push({
          industry,
          prefecture: "全国",
          previousCount: prev.sswCount,
          currentCount: curr.sswCount,
          growthRate,
        });
      }

      const signals = detectSignals({
        quotaStatus: quotaSignals,
        gapData: gapSignals,
        ...(growthSignals.length > 0 ? { growthData: growthSignals } : {}),
      });

      let previousTotal: number | null = null;
      let monthsBetween = 12;

      if (includeForecast && engine.dataFetchers?.residents) {
        try {
          const prevYear = new Date();
          prevYear.setFullYear(prevYear.getFullYear() - 1);
          const prevData = await engine.dataFetchers.residents.fetch({
            industry,
            asOf: prevYear.toISOString().slice(0, 10),
          });
          if (prevData.rows.length > 0) {
            previousTotal = prevData.rows.reduce((sum, r) => sum + r.count, 0);
            monthsBetween = 12;
          }
        } catch {
          // try growth next
        }
      }

      if (previousTotal === null && includeForecast && validGrowthRows.length >= 2) {
        const prevRow = validGrowthRows[validGrowthRows.length - 2]!;
        const lastRow = validGrowthRows[validGrowthRows.length - 1]!;
        previousTotal = prevRow.sswCount;
        monthsBetween = Math.max(1, (lastRow.year - prevRow.year) * 12);
      }

      const missingForecastHistory = includeForecast && previousTotal === null;
      const forecastsArr =
        includeForecast && previousTotal !== null
          ? [
              forecastDemand({
                industry,
                currentCount: quotaStatus.totalCurrent,
                previousCount: previousTotal,
                fiveYearQuota: industryMeta.fiveYearQuota,
                monthsBetween,
              }),
            ]
          : [];

      const article = generateInsightArticle({
        signals,
        forecasts: forecastsArr,
        targetPlatform,
        industry,
      });

      const estatStatus = getEStatFallbackStatus(engine, isCsvFallback);
      const degradedState = mergeDegradedState(
        missingForecastHistory || quotaStatus.degraded || competition.degraded,
        [...(quotaStatus.degradedReasons ?? []), ...(competition.degradedReasons ?? [])],
        [
          missingForecastHistory
            ? "過去時系列データが不足しているため需要予測セクションを省略しました（0.85合成係数は廃止）"
            : undefined,
          estatStatus.isFallback ? estatStatus.reason : undefined,
        ],
      );

      return {
        article: article as unknown as Record<string, unknown>,
        signalsDetected: signals.length,
        topSignals: signals.slice(0, 3) as unknown as Record<string, unknown>[],
        attribution: {
          source: "Workforce Intel",
          sourceUrl: isPublic
            ? "https://www.moj.go.jp/isa/applications/ssw/nyuukokukanri07_00215.html"
            : "https://github.com/SUGUKURU-CO-LTD/ssw-workforce-intel-mcp",
          license: isPublic
            ? "政府標準利用規約 第2.0版 (CC BY 4.0 互換)"
            : "Proprietary + 政府標準利用規約 第2.0版 (CC BY 4.0 互換)",
          asOf: new Date().toISOString().slice(0, 10),
          note: "AI生成の草案。公開前に人間のレビューが必要です。",
        },
        ...degradedState,
        confidence: {
          overall: degradedState.degraded ? ("degraded" as const) : ("mixed" as const),
          perField: {
            quotaStatus: "actual" as const,
            underservedRegions: "estimated" as const,
            supportOrgCount: competition.confidence?.perField.supportOrgsCount ?? ("actual" as const),
            signals: "estimated" as const,
            forecasts: !includeForecast
              ? ("missing" as const)
              : missingForecastHistory
                ? ("missing" as const)
                : ("estimated" as const),
            article: "estimated" as const,
          },
          methodology: missingForecastHistory
            ? "閣議決定枠・在留者数・登録支援機関数は実測値。過去時系列不足のため需要予測は省略。"
            : `閣議決定枠・在留者数・前年値（観測幅 ${monthsBetween} か月）・登録支援機関数は実測値。記事は自動生成。`,
        },
      };
    },
  });
}
