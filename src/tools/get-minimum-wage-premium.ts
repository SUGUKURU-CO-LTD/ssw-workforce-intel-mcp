/**
 * intel_get_minimum_wage_premium ツール。
 * 令和7年（2025年）SSW月給と令和8年度（FY2026）都道府県別最低賃金のプレミアム率・最賃違反リスクを算出する。
 */

import { type IntelEngine, normalizePrefecture } from "../core/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { MinimumWageBundledCsvFetcher } from "../adapters/minimum-wage-bundled-csv-fetcher.js";
import { ConfidenceSchema, IntelAttributionSchema } from "../types/intel.js";
import { registerStandardTool } from "./register-standard-tool.js";

const STANDARD_MONTHLY_HOURS = 168;
const OFFICIAL_SSW_2025_MONTHLY_WAGE_YEN = 221_400;

const INPUT_SCHEMA = z
  .object({
    prefecture: z
      .string()
      .optional()
      .describe("都道府県名（省略時は全国） / Prefecture name (all if omitted)"),
    monthlyHours: z
      .number()
      .int()
      .min(100)
      .max(250)
      .default(STANDARD_MONTHLY_HOURS)
      .describe("月間標準労働時間（デフォルト168h） / Monthly standard hours (default 168h)"),
  })
  .strict();

const OUTPUT_SCHEMA = z.object({
  rows: z.array(
    z.object({
      prefecture: z.string(),
      minimumWageYen: z.number(),
      minimumMonthlyYen: z.number(),
      sswMonthlyWageYen: z.number().nullable(),
      impliedHourlyWageYen: z.number().nullable(),
      premiumRate: z.number().nullable(),
      minWageViolation: z.boolean(),
      fiscalYear: z.number().int(),
      effectiveFrom: z.string(),
      rank: z.number().int(),
    }),
  ),
  sswMonthlyWageYen: z.number().nullable(),
  sswWageYear: z.number().int().nullable(),
  monthlyHours: z.number().int(),
  metadata: z.object({
    prefectureCount: z.number().int(),
    effectiveFrom: z.string(),
    fiscalYear: z.number().int(),
    violationCount: z.number().int(),
  }),
  degraded: z.boolean().optional(),
  degradedReasons: z.array(z.string()).optional(),
  attribution: IntelAttributionSchema,
  confidence: ConfidenceSchema,
});

export function registerGetMinimumWagePremium(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
  minimumWageFetcher?: MinimumWageBundledCsvFetcher | null,
): void {
  registerStandardTool(server, {
    name: "intel_get_minimum_wage_premium",
    title: "FY2026 最低賃金プレミアム・遵守チェック / FY2026 Minimum Wage Compliance",
    description:
      "令和7年SSW月給と令和8年度（FY2026）地域別最低賃金を比較し、プレミアム率と最賃違反フラグを算出する。" +
      " Compares 2025 SSW monthly wages against FY2026 prefectural minimum wages and flags violations.",
    inputSchema: INPUT_SCHEMA,
    outputSchema: OUTPUT_SCHEMA,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    spanName: "get_minimum_wage_premium",
    spanAttributes: (args) => ({
      prefecture: args.prefecture ?? "all",
      monthlyHours: args.monthlyHours,
    }),
    handler: async (args) => {
      if (!minimumWageFetcher) {
        return {
          isError: true as const,
          error:
            "最低賃金データが未設定です。data/minimum-wage-by-prefecture.csv が必要です。" +
            " / Minimum wage data not configured.",
        };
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
      const { monthlyHours } = args;
      const minWageRows = minimumWageFetcher.getByPrefecture(prefecture);

      let sswWageYen: number | null = null;
      let sswWageYear: number | null = null;
      let usedFallbackSswWage = false;
      try {
        const wf = engine.wageInsightsFetcher;
        if (wf) {
          const sswWages = await wf.fetchWageByVisaStatus({ visaStatus: "ssw" });
          if (sswWages.length > 0) {
            const latest = sswWages.reduce((a, b) => (b.year > a.year ? b : a));
            sswWageYen = latest.monthlyWageYen;
            sswWageYear = latest.year;
          }
        }
      } catch {
        // Wage data unavailable
      }

      if (sswWageYen === null) {
        sswWageYen = OFFICIAL_SSW_2025_MONTHLY_WAGE_YEN;
        sswWageYear = 2025;
        usedFallbackSswWage = true;
      }

      const impliedHourlyWageYen =
        sswWageYen !== null && monthlyHours > 0
          ? Number((sswWageYen / monthlyHours).toFixed(1))
          : null;

      const rows = minWageRows.map((mw) => {
        const minimumMonthlyYen = mw.minimumWageYen * monthlyHours;
        const premiumRate =
          sswWageYen !== null && minimumMonthlyYen > 0
            ? Number((sswWageYen / minimumMonthlyYen).toFixed(3))
            : null;
        const minWageViolation =
          impliedHourlyWageYen !== null ? impliedHourlyWageYen < mw.minimumWageYen : false;

        return {
          prefecture: mw.prefecture,
          minimumWageYen: mw.minimumWageYen,
          minimumMonthlyYen,
          sswMonthlyWageYen: sswWageYen,
          impliedHourlyWageYen,
          premiumRate,
          minWageViolation,
          fiscalYear: mw.fiscalYear ?? 2026,
          effectiveFrom: mw.effectiveFrom,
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
      const violationCount = allRows.filter((r) => r.minWageViolation).length;

      const degradedReasons: string[] = [];
      if (minWageRows.length === 0) {
        degradedReasons.push("指定都道府県の最低賃金行が見つかりません");
      }
      if (usedFallbackSswWage) {
        degradedReasons.push(
          "WageInsightsFetcher 未注入のため令和7年(2025)公式SSW月給 (221,400円) を使用",
        );
      }

      return {
        rows: allRows,
        sswMonthlyWageYen: sswWageYen,
        sswWageYear,
        monthlyHours,
        metadata: {
          prefectureCount: allRows.length,
          effectiveFrom: minWageRows[0]?.effectiveFrom ?? "unknown",
          fiscalYear: minWageRows[0]?.fiscalYear ?? 2026,
          violationCount,
        },
        degraded: degradedReasons.length > 0,
        degradedReasons,
        attribution: {
          sourceId: "mhlw-minimum-wage",
          source:
            "厚生労働省「地域別最低賃金（令和8年度）」+「賃金構造基本統計調査（令和7年）」",
          sourceUrl:
            "https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/koyou_roudou/roudoukijun/minimumichiran/",
          license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
          note:
            "プレミアム率 = SSW月給（2025年 221,400円）÷ (2026年度最低賃金×月間時間)。1.0未満は minWageViolation=true（最賃抵触リスク）。",
        },
        confidence: {
          overall: minWageRows.length === 0 ? ("missing" as const) : ("mixed" as const),
          perField: {
            minimumWageYen: minWageRows.length > 0 ? ("actual" as const) : ("missing" as const),
            sswMonthlyWageYen: usedFallbackSswWage ? ("estimated" as const) : ("actual" as const),
            premiumRate: "estimated" as const,
            minWageViolation: "estimated" as const,
          },
          methodology:
            "最低賃金は厚労省公表の令和8年度（FY2026）確定値。SSW月給は賃金構造基本統計調査（令和7年）特定技能区分全国値（221,400円）。",
        },
      };
    },
  });
}
