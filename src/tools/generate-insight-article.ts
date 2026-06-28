/**
 * intel_generate_insight_article — 統計シグナルから記事草案を自動生成するツール。
 * Automatically generates article drafts from detected statistical signals.
 * Secara otomatis menghasilkan draft artikel dari sinyal statistik yang terdeteksi.
 */

import type { GapDataForSignal, QuotaStatusForSignal } from "../core/index.js";
import {
  detectSignals,
  forecastDemand,
  generateInsightArticle,
  type IntelEngine,
  SSW_INDUSTRIES,
} from "../core/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { withToolSpan } from "../observability.js";

const INPUT_SCHEMA = {
  industry: z.string().min(1).describe("対象分野 / Target industry / Bidang target"),
  targetPlatform: z
    .enum(["zenn", "qiita", "blog", "internal"])
    .default("internal")
    .describe("記事プラットフォーム / Target platform / Platform target"),
  includeForecast: z
    .boolean()
    .default(true)
    .describe("需要予測を含む / Include forecast / Sertakan perkiraan"),
};

export function registerGenerateInsightArticle(
  server: McpServer,
  engine: IntelEngine,
  isCsvFallback = false,
): void {
  server.tool(
    "intel_generate_insight_article",
    "統計シグナルから記事草案を生成する。Zenn/Qiita/社内ブログ向け。" +
      " Generate article draft from statistical signals for Zenn/Qiita/blog." +
      " Menghasilkan draft artikel dari sinyal statistik untuk Zenn/Qiita/blog.",
    INPUT_SCHEMA,
    async (args: Record<string, unknown>) => {
      const industry = args.industry as string;
      const targetPlatform =
        (args.targetPlatform as "zenn" | "qiita" | "blog" | "internal") ?? "internal";
      const includeForecast = (args.includeForecast as boolean) ?? true;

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

      return withToolSpan("generate_insight_article", { industry, targetPlatform }, async () => {
        const [quotaStatus, underserved] = await Promise.all([
          engine.getQuotaStatus({ industry, includeNew2024: true }),
          engine.findUnderservedRegions({ industry }),
        ]);

        const quotaSignals: QuotaStatusForSignal[] = quotaStatus.rows.map((r) => ({
          industry: r.industry,
          currentCount: r.currentCount,
          fiveYearQuota: r.fiveYearQuota ?? 0,
          utilizationRate: r.utilizationRate,
        }));

        const gapSignals: GapDataForSignal[] = underserved.regions.map((r) => ({
          industry,
          prefecture: r.prefecture,
          gapScore: r.gapScore,
          supportOrgCount: Math.round(r.supportOrgDensity * 10),
        }));

        const signals = detectSignals({ quotaStatus: quotaSignals, gapData: gapSignals });

        // 前年データの取得を試みる（3 段階フォールバック）
        // Try to get previous year data (3-tier fallback)
        // Coba ambil data tahun sebelumnya (fallback 3 tingkat)
        const currentYear = new Date().getFullYear();
        let previousTotal: number | null = null;
        let forecastUsedEstimate = false;

        // 1) v2 fetcher 経由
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
            }
          } catch {
            // フォールバック: v2 fetcher 失敗
          }
        }

        // 2) 時系列 API（getIndustryGrowth）経由
        if (previousTotal === null && includeForecast) {
          try {
            const growth = await engine.getIndustryGrowth({
              industry,
              fromYear: currentYear - 1,
              toYear: currentYear,
            });
            const prevRow = growth.rows.find((r) => r.year === currentYear - 1);
            if (prevRow && prevRow.sswCount > 0) {
              previousTotal = prevRow.sswCount;
            }
          } catch {
            // フォールバック: 時系列 API 失敗
          }
        }

        // 3) 最終フォールバック: 現在値 × 0.85 で推計
        if (previousTotal === null && includeForecast) {
          previousTotal = Math.round(quotaStatus.totalCurrent * 0.85);
          forecastUsedEstimate = true;
        }

        const forecastsArr = includeForecast
          ? [
              forecastDemand({
                industry,
                currentCount: quotaStatus.totalCurrent,
                previousCount: previousTotal ?? Math.round(quotaStatus.totalCurrent * 0.85),
                fiveYearQuota: industryMeta.fiveYearQuota,
                monthsBetween: 6,
              }),
            ]
          : [];

        const article = generateInsightArticle({
          signals,
          forecasts: forecastsArr,
          targetPlatform,
          industry,
        });

        const output = {
          article,
          signalsDetected: signals.length,
          topSignals: signals.slice(0, 3),
          attribution: {
            source: "Workforce Intel",
            sourceUrl: "https://github.com/sugukurukabe/ssw-workforce-intel-mcp",
            license: "Proprietary + 政府標準利用規約 (CC BY 4.0 互換)",
            asOf: new Date().toISOString().slice(0, 10),
            note: "AI生成の草案。公開前に人間のレビューが必要です。",
          },
          degraded: forecastUsedEstimate || isCsvFallback,
          degradedReasons: [
            ...(forecastUsedEstimate
              ? [
                  "前年データは currentCount × 0.85 で推計 / Previous year data estimated as currentCount × 0.85",
                ]
              : []),
            ...(isCsvFallback
              ? [
                  "e-Stat API 失敗 → CSV にフォールバックしました / e-Stat API failed, fell back to CSV / API e-Stat gagal, fallback ke CSV",
                ]
              : []),
          ],
          confidence: {
            overall: "mixed" as const,
            perField: {
              quotaStatus: "actual" as const,
              underservedRegions: "estimated" as const,
              signals: "estimated" as const,
              forecasts: forecastUsedEstimate ? ("estimated" as const) : ("actual" as const),
              article: "estimated" as const,
            },
            methodology: forecastUsedEstimate
              ? "閣議決定枠・在留者数は実測値。労働統計は推計。前年値は currentCount×0.85 の仮定。記事は自動生成。"
              : "閣議決定枠・在留者数・前年値は実測値。労働統計は推計。記事は自動生成。",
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
