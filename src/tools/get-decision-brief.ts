/**
 * intel_get_decision_brief — 経営意思決定ブリーフツール。
 * FY2026 最低賃金・令和7年 (2025) SSW 賃金 (221,400円) に対応し、minWageViolation 判定と
 * 再校正済み enter_now 閾値を適用。
 */

import {
  type IntelEngine,
  normalizeIndustry,
  normalizePrefecture,
  type ProductionStatsFetcher,
} from "../core/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { MinimumWageBundledCsvFetcher } from "../adapters/minimum-wage-bundled-csv-fetcher.js";
import { ConfidenceSchema, IntelAttributionSchema } from "../types/intel.js";
import {
  getEStatFallbackStatus,
  getServerEdition,
  mergeDegradedState,
  registerStandardTool,
} from "./register-standard-tool.js";

const STANDARD_MONTHLY_HOURS = 168;
const OFFICIAL_SSW_2025_MONTHLY_WAGE_YEN = 221_400;

const INPUT_SCHEMA = z
  .object({
    prefecture: z.string().min(1).describe("都道府県 / Prefecture"),
    industry: z.string().min(1).default("農業").describe("対象分野（既定: 農業） / Target industry"),
  })
  .strict();

const OUTPUT_SCHEMA = z.object({
  prefecture: z.string(),
  industry: z.string(),
  recommendation: z.object({
    action: z.enum(["enter_now", "watch", "deprioritize"]),
    rationale: z.array(z.string()),
  }),
  indicators: z.object({
    sswCount: z.number().int(),
    gapScore: z.number().nullable(),
    laborGap: z.number().nullable(),
    supportOrgsCount: z.number().int().nullable(),
    sswCountPerOrg: z.number().nullable(),
    agriculturalOutputMillionYen: z.number().nullable(),
    outputPerSswMillionYen: z.number().nullable(),
    minimumWageYen: z.number().nullable(),
    sswMonthlyWageYen: z.number().nullable(),
    premiumRate: z.number().nullable(),
    minWageViolation: z.boolean(),
    quotaUtilizationRate: z.number().nullable(),
  }),
  degraded: z.boolean().optional(),
  degradedReasons: z.array(z.string()).optional(),
  confidence: ConfidenceSchema,
  attribution: IntelAttributionSchema,
});

function round(value: number, digits = 2): number {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

/**
 * FY2026 最賃（全国加重平均1,177円）× 令和7年SSW月給（221,400円）水準に再校正した意思決定ロジック。
 * minWageViolation 時は絶対に enter_now を返さない。
 */
function recommendAction(params: {
  gapScore: number | null;
  sswCountPerOrg: number | null;
  outputPerSswMillionYen: number | null;
  premiumRate: number | null;
  minWageViolation: boolean;
}): "enter_now" | "watch" | "deprioritize" {
  if (params.minWageViolation) {
    return "deprioritize";
  }

  const gap = params.gapScore ?? 0;
  const competitionPressure = params.sswCountPerOrg ?? 0;
  const outputPower = params.outputPerSswMillionYen ?? 0;
  const premium = params.premiumRate ?? 0;

  if (
    gap >= 55 &&
    (competitionPressure >= 15 || params.sswCountPerOrg === null) &&
    outputPower >= 80 &&
    premium >= 1.1
  ) {
    return "enter_now";
  }
  if (gap >= 35 || outputPower >= 60 || premium >= 1.05) {
    return "watch";
  }
  return "deprioritize";
}

export function registerGetDecisionBrief(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
  minimumWageFetcher?: MinimumWageBundledCsvFetcher | null,
  productionStatsFetcher?: ProductionStatsFetcher | null,
): void {
  registerStandardTool(server, {
    name: "intel_get_decision_brief",
    title: "経営意思決定ブリーフ / Market Entry Decision Brief",
    description:
      "都道府県×産業についてSSW人数・ギャップ・競合密度・農業産出額・FY2026最低賃金違反フラグを統合し進出判断を返す。" +
      " Returns a market entry decision brief integrating SSW counts, gaps, output, and FY2026 minimum wage checks.",
    inputSchema: INPUT_SCHEMA,
    outputSchema: OUTPUT_SCHEMA,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    spanName: "get_decision_brief",
    spanAttributes: (args) => ({
      prefecture: args.prefecture,
      industry: args.industry,
    }),
    handler: async (args) => {
      const prefNorm = normalizePrefecture(args.prefecture);
      if (!prefNorm.ok) {
        return {
          isError: true as const,
          error: { message: prefNorm.error, candidates: prefNorm.candidates },
        };
      }
      const indNorm = normalizeIndustry(args.industry);
      if (!indNorm.ok) {
        return {
          isError: true as const,
          error: { message: indNorm.error, candidates: indNorm.candidates },
        };
      }
      const prefecture = prefNorm.value;
      const industry = indNorm.value;

      const [ssw, underserved, competition, quota] = await Promise.all([
        engine.getSswStats({ industry, prefecture }),
        engine.findUnderservedRegions({ industry, prefecture }),
        engine.getCompetitionDensity({ industry, prefecture }),
        engine.getQuotaStatus({ industry, includeNew2024: true }),
      ]);

      const sswCount = ssw.rows.reduce((sum, row) => sum + row.count, 0);
      const region = underserved.regions.find((row) => row.prefecture === prefecture) ?? null;
      const competitionRow = competition.rows.find((row) => row.prefecture === prefecture) ?? null;

      let agriculturalOutputMillionYen: number | null = null;
      if (productionStatsFetcher && industry === "農業") {
        const production = await productionStatsFetcher.fetch({ industry: "農業", prefecture });
        agriculturalOutputMillionYen = production.rows[0]?.value ?? null;
      }

      const outputPerSswMillionYen =
        agriculturalOutputMillionYen !== null && sswCount > 0
          ? round(agriculturalOutputMillionYen / sswCount)
          : null;

      const minWage = minimumWageFetcher?.getByPrefecture(prefecture)[0] ?? null;
      let sswMonthlyWageYen: number | null = null;
      if (engine.wageInsightsFetcher) {
        const wages = await engine.wageInsightsFetcher.fetchWageByVisaStatus({
          visaStatus: "ssw",
        });
        sswMonthlyWageYen =
          wages.reduce(
            (latest, row) =>
              latest === null || row.year > latest.year
                ? { year: row.year, wage: row.monthlyWageYen }
                : latest,
            null as { year: number; wage: number } | null,
          )?.wage ?? null;
      }
      if (sswMonthlyWageYen === null && minWage !== null) {
        sswMonthlyWageYen = OFFICIAL_SSW_2025_MONTHLY_WAGE_YEN;
      }

      const minimumMonthlyYen =
        minWage !== null ? minWage.minimumWageYen * STANDARD_MONTHLY_HOURS : null;
      const premiumRate =
        sswMonthlyWageYen !== null && minimumMonthlyYen !== null
          ? round(sswMonthlyWageYen / minimumMonthlyYen, 3)
          : null;
      const minWageViolation =
        sswMonthlyWageYen !== null && minimumMonthlyYen !== null
          ? sswMonthlyWageYen < minimumMonthlyYen
          : false;

      const action = recommendAction({
        gapScore: region?.gapScore ?? null,
        sswCountPerOrg: competitionRow?.sswCountPerOrg ?? null,
        outputPerSswMillionYen,
        premiumRate,
        minWageViolation,
      });

      const estatStatus = getEStatFallbackStatus(engine, false);
      const degradedState = mergeDegradedState(
        ssw.degraded || underserved.degraded || competition.degraded,
        [...(ssw.degradedReasons ?? []), ...(competition.degradedReasons ?? [])],
        [
          minWage === null ? "最低賃金データ未取得" : undefined,
          estatStatus.isFallback ? estatStatus.reason : undefined,
        ],
      );

      const rationale = [
        region ? `空白地域スコア ${region.gapScore}` : "空白地域スコアなし",
        competitionRow
          ? `SSW/支援機関 ${competitionRow.sswCountPerOrg ?? "支援機関0社"}`
          : "競合密度なし",
        outputPerSswMillionYen !== null
          ? `SSW1人あたり産出額 ${outputPerSswMillionYen}百万円`
          : "産出額クロスなし",
        premiumRate !== null
          ? `FY2026最賃プレミアム ${premiumRate}倍${minWageViolation ? "【最賃未満警告】" : ""}`
          : "賃金プレミアムなし",
      ];

      return {
        prefecture,
        industry,
        recommendation: {
          action,
          rationale,
        },
        indicators: {
          sswCount,
          gapScore: region?.gapScore ?? null,
          laborGap: region?.laborGap ?? null,
          supportOrgsCount: competitionRow?.supportOrgsCount ?? null,
          sswCountPerOrg: competitionRow?.sswCountPerOrg ?? null,
          agriculturalOutputMillionYen,
          outputPerSswMillionYen,
          minimumWageYen: minWage?.minimumWageYen ?? null,
          sswMonthlyWageYen,
          premiumRate,
          minWageViolation,
          quotaUtilizationRate: quota.rows[0]?.utilizationRate ?? null,
        },
        ...degradedState,
        confidence: {
          overall: degradedState.degraded ? ("degraded" as const) : ("mixed" as const),
          perField: {
            sswCount: sswCount > 0 ? ("actual" as const) : ("missing" as const),
            gapScore: region ? ("estimated" as const) : ("missing" as const),
            supportOrgsCount: competition.confidence?.perField.supportOrgsCount ?? ("actual" as const),
            agriculturalOutputMillionYen:
              agriculturalOutputMillionYen !== null ? ("actual" as const) : ("missing" as const),
            premiumRate: premiumRate !== null ? ("estimated" as const) : ("missing" as const),
          },
          methodology:
            "ISA 2026-06 + MAFF 令和6年産出額 + MHLW 令和8年度最賃 + 令和7年SSW賃金 (221,400円) を統合。minWageViolation=true 時は enter_now を抑止。",
        },
        attribution: {
          source:
            "Workforce Intel composite brief（MOJ 2026-06 / MAFF 令和6年 / MHLW 令和8年度最賃・令和7年賃金）",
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
