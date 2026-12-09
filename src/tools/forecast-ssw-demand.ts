/**
 * intel_forecast_ssw_demand — 特定技能の需要予測ツール（6/12/24か月先）。
 * 過去の時系列実データのみに基づいて予測し、履歴不足時は 0.85 等の疑似係数を一切使わず明示的に縮退を返す。
 */

import {
  type DemandForecast,
  forecastDemand,
  type IntelEngine,
  normalizeIndustry,
  normalizePrefecture,
} from "../core/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ConfidenceSchema, IntelAttributionSchema } from "../types/intel.js";
import {
  getEStatFallbackStatus,
  getServerEdition,
  mergeDegradedState,
  registerStandardTool,
} from "./register-standard-tool.js";

const INPUT_SCHEMA = z
  .object({
    industry: z.string().min(1).describe("対象分野 / Target industry / Bidang target"),
    prefecture: z
      .string()
      .optional()
      .describe("都道府県（省略時は全国合計） / Prefecture / Prefektur"),
  })
  .strict();

const FORECAST_POINT_SCHEMA = z.object({
  targetDate: z.string(),
  horizon: z.enum(["6m", "12m", "24m"]),
  predictedResidents: z.number(),
  predictedQuotaUtilization: z.number(),
  predictedGap: z.number(),
  confidenceInterval: z.object({ lower: z.number(), upper: z.number() }),
});

const OUTPUT_SCHEMA = z.object({
  industry: z.string(),
  prefecture: z.string().nullable().optional(),
  forecasts: z.array(FORECAST_POINT_SCHEMA),
  methodology: z.string(),
  confidenceLevel: z.enum(["high", "medium", "low"]).optional(),
  assumptions: z.array(z.string()),
  monthsBetweenUsed: z.number().nullable(),
  degraded: z.boolean().optional(),
  degradedReasons: z.array(z.string()).optional(),
  attribution: IntelAttributionSchema,
  confidence: ConfidenceSchema,
});

function monthsBetweenDates(prevAsOf: string, currAsOf: string): number {
  const prevMs = Date.parse(prevAsOf);
  const currMs = Date.parse(currAsOf);
  if (Number.isNaN(prevMs) || Number.isNaN(currMs) || currMs <= prevMs) {
    return 12;
  }
  const months = Math.round((currMs - prevMs) / (30.4375 * 86_400_000));
  return Math.max(1, months);
}

export function registerForecastSswDemand(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
  isCsvFallback = false,
): void {
  registerStandardTool(server, {
    name: "intel_forecast_ssw_demand",
    title: "特定技能 需要予測（6・12・24か月） / SSW Demand Forecast",
    description:
      "特定技能19分野の6/12/24か月先需要をクォータ減衰ロジスティックモデルで予測する。" +
      " Forecast SSW demand (6/12/24m) with cabinet quota ceiling damping.",
    inputSchema: INPUT_SCHEMA,
    outputSchema: OUTPUT_SCHEMA,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    spanName: "forecast_ssw_demand",
    spanAttributes: (args) => ({
      industry: args.industry,
      prefecture: args.prefecture ?? "all",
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

      const sswStats = await engine.getSswStats({ industry, prefecture });
      const currentCount = sswStats.rows.reduce((sum, r) => sum + r.count, 0);
      const currentAsOf = sswStats.rows[0]?.asOf ?? new Date().toISOString().slice(0, 10);

      const currentYear = new Date().getFullYear();
      let previousCount: number | null = null;
      let monthsBetween: number | null = null;

      // 1) v2 residents fetcher (YoY = 12 months)
      if (engine.dataFetchers?.residents) {
        try {
          const prevDate = new Date();
          prevDate.setFullYear(prevDate.getFullYear() - 1);
          const prevAsOf = prevDate.toISOString().slice(0, 10);
          const prevData = await engine.dataFetchers.residents.fetch({
            industry,
            ...(prefecture ? { prefecture } : {}),
            asOf: prevAsOf,
          });
          if (prevData.rows.length > 0) {
            previousCount = prevData.rows.reduce((sum, r) => sum + r.count, 0);
            const actualPrevAsOf = prevData.rows[0]?.asOf ?? prevAsOf;
            monthsBetween = monthsBetweenDates(actualPrevAsOf, currentAsOf);
          }
        } catch {
          // try time series next
        }
      }

      // 2) 時系列 API（getIndustryGrowth）経由
      if (previousCount === null) {
        try {
          const growth = await engine.getIndustryGrowth({
            industry,
            prefecture,
            fromYear: currentYear - 2,
            toYear: currentYear,
          });
          const validRows = growth.rows
            .filter((r) => r.sswCount > 0)
            .sort((a, b) => a.year - b.year);
          if (validRows.length >= 2) {
            const prevRow = validRows[validRows.length - 2]!;
            const lastRow = validRows[validRows.length - 1]!;
            previousCount = prevRow.sswCount;
            monthsBetween = Math.max(1, (lastRow.year - prevRow.year) * 12);
          }
        } catch {
          // history unavailable
        }
      }

      const missingHistory = previousCount === null;
      const effectiveMonths = monthsBetween ?? 12;

      const forecast: DemandForecast = missingHistory
        ? {
            industry,
            prefecture,
            forecasts: [],
            methodology:
              "過去時系列データが不足しているため予測を算出せず縮退応答を返却（0.85等の合成係数は使用しません）。",
            confidence: "low",
            assumptions: [
              "前年比較可能な時系列データが取得できませんでした。",
              "誤った線形外挿を防ぐため予測値配列は空で返却しています。",
            ],
          }
        : forecastDemand({
            industry,
            prefecture,
            currentCount,
            previousCount: previousCount!,
            fiveYearQuota: industryMeta.fiveYearQuota,
            monthsBetween: effectiveMonths,
          });

      const estatStatus = getEStatFallbackStatus(engine, isCsvFallback);
      const degradedState = mergeDegradedState(
        missingHistory || sswStats.degraded,
        sswStats.degradedReasons,
        [
          missingHistory
            ? "過去時系列データ未取得のため需要予測を縮退（合成 0.85 倍率は廃止） / Historical series unavailable; synthetic 0.85 multiplier removed"
            : undefined,
          estatStatus.isFallback ? estatStatus.reason : undefined,
        ],
      );

      return {
        industry: forecast.industry,
        prefecture: forecast.prefecture ?? null,
        forecasts: forecast.forecasts,
        methodology: forecast.methodology,
        confidenceLevel: forecast.confidence,
        assumptions: forecast.assumptions,
        monthsBetweenUsed: missingHistory ? null : effectiveMonths,
        ...degradedState,
        attribution: {
          source: "Workforce Intel（出入国在留管理庁 時系列統計 + 2026年1月23日閣議決定枠）",
          sourceUrl: "https://www.moj.go.jp/isa/applications/ssw/nyuukokukanri07_00215.html",
          license:
            getServerEdition(server) === "public"
              ? "政府標準利用規約 第2.0版 (CC BY 4.0 互換)"
              : "Proprietary + 政府標準利用規約 第2.0版 (CC BY 4.0 互換)",
          asOf: new Date().toISOString().slice(0, 10),
          note: missingHistory
            ? "過去時系列データが不足しているため予測を省略しました。"
            : `観測期間 ${effectiveMonths} か月の実測データに基づく枠上限減衰ロジスティック予測。`,
        },
        confidence: {
          overall: degradedState.degraded ? ("degraded" as const) : ("mixed" as const),
          perField: {
            currentCount: currentCount > 0 ? ("actual" as const) : ("missing" as const),
            previousCount: missingHistory ? ("missing" as const) : ("actual" as const),
            forecasts: missingHistory ? ("missing" as const) : ("estimated" as const),
          },
          methodology: missingHistory
            ? "現在値のみ取得。過去データ不足のため予測を縮退。"
            : `現在値・前年値ともに実測値（観測幅 ${effectiveMonths} か月）。枠上限減衰ロジスティック予測を適用。`,
        },
      };
    },
  });
}
