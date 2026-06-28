/**
 * intel_get_minimum_wage_premium ツール。
 * SSW月給と都道府県別最低賃金の倍率（プレミアム率）を算出する。
 *
 * intel_get_minimum_wage_premium tool.
 * Calculates the premium ratio of SSW monthly wage over the prefectural minimum wage.
 *
 * Tool intel_get_minimum_wage_premium.
 * Menghitung rasio premi upah bulanan SSW terhadap upah minimum prefektur.
 */

import type { IntelEngine } from "../core/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { MinimumWageBundledCsvFetcher } from "../adapters/minimum-wage-bundled-csv-fetcher.js";
import { withToolSpan } from "../observability.js";

const STANDARD_MONTHLY_HOURS = 168;

const INPUT_SCHEMA = {
  prefecture: z
    .string()
    .optional()
    .describe(
      "都道府県名（省略時は全国） / Prefecture name (all if omitted) / Nama prefektur (semua jika dihilangkan)",
    ),
  monthlyHours: z
    .number()
    .int()
    .min(100)
    .max(250)
    .default(STANDARD_MONTHLY_HOURS)
    .describe(
      "月間標準労働時間（デフォルト168h） / Monthly standard hours (default 168h) / Jam standar bulanan (default 168 jam)",
    ),
};

interface PremiumRow {
  prefecture: string;
  minimumWageYen: number;
  minimumMonthlyYen: number;
  sswMonthlyWageYen: number | null;
  premiumRate: number | null;
  rank: number;
}

/**
 * intel_get_minimum_wage_premium ツールを登録する。
 * Register the intel_get_minimum_wage_premium tool.
 * Mendaftarkan tool intel_get_minimum_wage_premium.
 */
export function registerGetMinimumWagePremium(
  server: Pick<McpServer, "tool">,
  engine: IntelEngine,
  minimumWageFetcher?: MinimumWageBundledCsvFetcher | null,
): void {
  server.tool(
    "intel_get_minimum_wage_premium",
    "SSW月給 ÷ (最低賃金×月間時間) で「最低賃金プレミアム率」を算出し、県別の派遣単価妥当性を評価する。" +
      " Calculates 'minimum wage premium rate' (SSW wage ÷ min wage × hours) to evaluate dispatch pricing by prefecture." +
      " Menghitung 'tingkat premi upah minimum' (upah SSW ÷ upah min × jam) untuk mengevaluasi harga penempatan per prefektur.",
    INPUT_SCHEMA,
    async (args: Record<string, unknown>) => {
      const prefecture = args.prefecture as string | undefined;
      const monthlyHours = (args.monthlyHours as number) ?? STANDARD_MONTHLY_HOURS;

      return withToolSpan(
        "get_minimum_wage_premium",
        { prefecture: prefecture ?? "all", monthlyHours },
        async () => {
          if (!minimumWageFetcher) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify(
                    {
                      error:
                        "最低賃金データが未設定です。data/minimum-wage-by-prefecture.csv が必要です。" +
                        " / Minimum wage data not configured." +
                        " / Data upah minimum belum dikonfigurasi.",
                    },
                    null,
                    2,
                  ),
                },
              ],
              isError: true,
            };
          }

          const minWageRows = minimumWageFetcher.getByPrefecture(prefecture);

          let sswWageYen: number | null = null;
          try {
            const wf = engine.wageInsightsFetcher;
            if (wf) {
              const sswWages = await wf.fetchWageByVisaStatus({ visaStatus: "ssw" });
              if (sswWages.length > 0) {
                const latest = sswWages.reduce((a, b) => (b.year > a.year ? b : a));
                sswWageYen = latest.monthlyWageYen;
              }
            }
          } catch {
            // Wage data unavailable
          }

          const rows: PremiumRow[] = minWageRows.map((mw) => {
            const minimumMonthlyYen = mw.minimumWageYen * monthlyHours;
            const premiumRate =
              sswWageYen !== null && minimumMonthlyYen > 0
                ? Number((sswWageYen / minimumMonthlyYen).toFixed(3))
                : null;
            return {
              prefecture: mw.prefecture,
              minimumWageYen: mw.minimumWageYen,
              minimumMonthlyYen,
              sswMonthlyWageYen: sswWageYen,
              premiumRate,
              rank: 0,
            };
          });

          const sortable = rows.filter((r) => r.premiumRate !== null);
          sortable.sort((a, b) => (b.premiumRate ?? 0) - (a.premiumRate ?? 0));
          sortable.forEach((r, idx) => {
            r.rank = idx + 1;
          });
          const noRank = rows.filter((r) => r.premiumRate === null);
          noRank.forEach((r) => {
            r.rank = sortable.length + 1;
          });

          const allRows = [...sortable, ...noRank];

          const output = {
            rows: allRows,
            sswMonthlyWageYen: sswWageYen,
            monthlyHours,
            metadata: {
              prefectureCount: allRows.length,
              effectiveFrom: minWageRows[0]?.effectiveFrom ?? "unknown",
            },
            attribution: {
              sourceId: "mhlw-minimum-wage",
              source:
                "厚生労働省「地域別最低賃金の全国一覧」/ MHLW Regional Minimum Wages National List",
              sourceUrl:
                "https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/koyou_roudou/roudoukijun/minimumichiran/",
              license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
              note:
                "プレミアム率 = SSW月給（賃金構造基本統計調査） ÷ (最低賃金×月間時間)。" +
                "1.0超で最低賃金を上回る。地方ほどプレミアムが高い傾向。" +
                " Premium rate = SSW monthly wage ÷ (min wage × monthly hours). >1.0 means above minimum.",
            },
            confidence: {
              overall: sswWageYen !== null ? "mixed" : "missing",
              perField: {
                minimumWageYen: "actual",
                sswMonthlyWageYen: sswWageYen !== null ? "actual" : "missing",
                premiumRate: sswWageYen !== null ? "estimated" : "missing",
              },
              methodology:
                "最低賃金は厚労省公表の令和6年度値。SSW月給は賃金構造基本統計調査の「特定技能」区分全国値。" +
                "都道府県別SSW賃金データは未公表のため全国一律値を使用。",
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
