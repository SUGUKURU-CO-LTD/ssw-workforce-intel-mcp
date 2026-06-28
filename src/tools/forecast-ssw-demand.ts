/**
 * intel_forecast_ssw_demand — 特定技能の需要予測ツール（6/12/24か月先）。
 * Forecasts SSW demand for 6, 12, and 24 months ahead.
 * Memperkirakan permintaan SSW untuk 6, 12, dan 24 bulan ke depan.
 */

import { forecastDemand, type IntelEngine, SSW_INDUSTRIES } from "../core/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { withToolSpan } from "../observability.js";

const INPUT_SCHEMA = {
  industry: z.string().min(1).describe("対象分野 / Target industry / Bidang target"),
  prefecture: z
    .string()
    .optional()
    .describe("都道府県（省略時は全国合計） / Prefecture / Prefektur"),
};

export function registerForecastSswDemand(
  server: McpServer,
  engine: IntelEngine,
  isCsvFallback = false,
): void {
  server.tool(
    "intel_forecast_ssw_demand",
    "特定技能の6/12/24か月先の需要を予測する。" +
      " Forecast SSW demand for 6/12/24 months ahead." +
      " Memperkirakan permintaan SSW untuk 6/12/24 bulan ke depan.",
    INPUT_SCHEMA,
    async (args: Record<string, unknown>) => {
      const industry = args.industry as string;
      const prefecture = args.prefecture as string | undefined;

      const industryMeta = SSW_INDUSTRIES.find((i) => i.nameJa === industry);
      if (!industryMeta) {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ error: `分野「${industry}」が見つかりません` }),
            },
          ],
          isError: true,
        };
      }

      return withToolSpan(
        "forecast_ssw_demand",
        { industry, prefecture: prefecture ?? "all" },
        async () => {
          const sswStats = await engine.getSswStats({ industry, prefecture });
          const currentCount = sswStats.rows.reduce((sum, r) => sum + r.count, 0);

          // 前年データの取得を試みる（3 段階フォールバック）
          // Try to get previous year data (3-tier fallback)
          // Coba ambil data tahun sebelumnya (fallback 3 tingkat)
          const currentYear = new Date().getFullYear();
          let previousCount: number | null = null;
          let usedEstimate = false;

          // 1) v2 fetcher 経由
          if (engine.dataFetchers?.residents) {
            try {
              const prevYear = new Date();
              prevYear.setFullYear(prevYear.getFullYear() - 1);
              const prevAsOf = prevYear.toISOString().slice(0, 10);
              const prevData = await engine.dataFetchers.residents.fetch({
                industry,
                ...(prefecture ? { prefecture } : {}),
                asOf: prevAsOf,
              });
              if (prevData.rows.length > 0) {
                previousCount = prevData.rows.reduce((sum, r) => sum + r.count, 0);
              }
            } catch {
              // フォールバック: v2 fetcher 失敗
            }
          }

          // 2) 時系列 API（getIndustryGrowth）経由
          if (previousCount === null) {
            try {
              const growth = await engine.getIndustryGrowth({
                industry,
                prefecture,
                fromYear: currentYear - 1,
                toYear: currentYear,
              });
              const prevRow = growth.rows.find((r) => r.year === currentYear - 1);
              if (prevRow && prevRow.sswCount > 0) {
                previousCount = prevRow.sswCount;
              }
            } catch {
              // フォールバック: 時系列 API 失敗
            }
          }

          // 3) 最終フォールバック: 現在値 × 0.85 で推計
          if (previousCount === null) {
            previousCount = Math.round(currentCount * 0.85);
            usedEstimate = true;
          }

          const forecast = forecastDemand({
            industry,
            prefecture,
            currentCount,
            previousCount,
            fiveYearQuota: industryMeta.fiveYearQuota,
            monthsBetween: 6,
          });

          const output = {
            ...forecast,
            degraded: usedEstimate || isCsvFallback,
            degradedReasons: [
              ...(usedEstimate
                ? [
                    "前年データ未取得のため currentCount × 0.85 で推計 / Previous year data unavailable, estimated as currentCount × 0.85",
                  ]
                : []),
              ...(isCsvFallback
                ? [
                    "e-Stat API 失敗 → CSV にフォールバックしました / e-Stat API failed, fell back to CSV / API e-Stat gagal, fallback ke CSV",
                  ]
                : []),
            ],
            attribution: {
              source: "Workforce Intel",
              sourceUrl: "https://github.com/sugukurukabe/ssw-workforce-intel-mcp",
              license: "Proprietary + 政府標準利用規約 (CC BY 4.0 互換)",
              asOf: new Date().toISOString().slice(0, 10),
              note: usedEstimate
                ? "推定値。前年データは currentCount×0.85 で代替。線形外挿法に基づく。"
                : "前年データは e-Stat 実データ。線形外挿法に基づく予測。",
            },
            confidence: {
              overall: usedEstimate ? ("estimated" as const) : ("mixed" as const),
              perField: {
                currentCount: "actual" as const,
                previousCount: usedEstimate ? ("estimated" as const) : ("actual" as const),
                forecasts: "estimated" as const,
              },
              methodology: usedEstimate
                ? "現在値は e-Stat 実測値。前年値は currentCount × 0.85 の仮定。予測は線形外挿法。"
                : "現在値・前年値ともに e-Stat 実測値。予測は線形外挿法。",
            },
          };
          return {
            content: [{ type: "text" as const, text: JSON.stringify(output, null, 2) }],
            structuredContent: output,
          };
        },
      );
    },
  );
}
