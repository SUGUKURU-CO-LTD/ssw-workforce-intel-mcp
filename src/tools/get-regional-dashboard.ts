import type { IntelEngine } from "../core/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ConfidenceSchema, IntelAttributionSchema } from "../types/intel.js";
import { loadAgriCensus2025 } from "./official-data-cache.js";
import {
  getEStatFallbackStatus,
  getServerEdition,
  mergeDegradedState,
  registerStandardTool,
} from "./register-standard-tool.js";

const INPUT_SCHEMA = z
  .object({
    prefecture: z.string().min(1).describe("都道府県名 / Prefecture name / Nama prefektur"),
    industry: z.string().optional().describe("対象分野（省略時は農業） / Industry / Industri"),
  })
  .strict();

const OUTPUT_SCHEMA = z.object({
  prefecture: z.string(),
  ssw: z.object({
    byIndustry: z.array(
      z.object({
        industry: z.string(),
        count: z.number(),
        rank: z.number(),
      }),
    ),
    total: z.number(),
  }),
  labor: z.object({
    agriculturalWorkers: z.number(),
    agingRate: z.number(),
    averageAgeCoreAgri: z.number().nullable(),
    laborGap: z.number(),
    gapScore: z.number(),
    censusYear: z.number().nullable(),
  }),
  wage: z.object({
    agricultureMean: z.number().nullable(),
    source: z.string(),
  }),
  jobOpenings: z.object({
    ratio: z.number().nullable(),
    source: z.string(),
  }),
  supportOrgs: z.object({
    count: z.number(),
  }),
  confidence: z.object({
    overall: z.enum(["high", "mixed", "low"]),
    perField: z.record(z.string(), z.enum(["high", "medium", "low"])),
  }),
  dataConfidence: ConfidenceSchema.optional(),
  degraded: z.boolean().optional(),
  degradedReasons: z.array(z.string()).optional(),
  attribution: IntelAttributionSchema,
});

function determineConfidence(hasData: boolean, isEstimate: boolean): "high" | "medium" | "low" {
  if (!hasData) return "low";
  if (isEstimate) return "medium";
  return "high";
}

export function registerGetRegionalDashboard(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
): void {
  registerStandardTool(server, {
    name: "intel_get_regional_dashboard",
    title: "都道府県別 総合ダッシュボード",
    description:
      "指定都道府県の SSW/労働（2025年農林業センサス）/賃金/求人/支援機関を総合ダッシュボードとして返す。" +
      " Returns a comprehensive dashboard of SSW/labor/wage/job-opening/support-org data for a given prefecture.",
    inputSchema: INPUT_SCHEMA,
    outputSchema: OUTPUT_SCHEMA,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    spanName: "get_regional_dashboard",
    spanAttributes: (args) => ({
      prefecture: args.prefecture,
      industry: args.industry ?? "all",
    }),
    handler: async (args) => {
      const { prefecture, industry } = args;
      const targetIndustry = industry ?? "農業";

      const [sswStats, underserved, competition] = await Promise.all([
        engine.getSswStats({ industry: targetIndustry, prefecture }),
        engine.findUnderservedRegions({ industry: targetIndustry }),
        engine.getCompetitionDensity({ industry: targetIndustry, prefecture }),
      ]);

      const sswByIndustry = sswStats.rows.map((r, idx) => ({
        industry: r.industry,
        count: r.count,
        rank: idx + 1,
      }));
      const sswTotal = sswStats.rows.reduce((sum, r) => sum + r.count, 0);

      const census = loadAgriCensus2025();
      const censusPref = census?.byPrefecture.get(prefecture);
      const regionData = underserved.regions.find((r) => r.prefecture === prefecture);

      const laborSection = {
        agriculturalWorkers: censusPref?.coreAgriWorkers2025 ?? 0,
        agingRate: censusPref?.age65PlusRate ?? 0,
        averageAgeCoreAgri: censusPref?.averageAgeCoreAgri ?? null,
        laborGap: regionData?.laborGap ?? 0,
        gapScore: regionData?.gapScore ?? 0,
        censusYear: censusPref ? (census?.year ?? 2025) : null,
      };

      const competitionRow = competition.rows.find((r) => r.prefecture === prefecture);
      const supportOrgsCount = competitionRow?.supportOrgsCount ?? 0;

      let wageSection: { agricultureMean: number | null; source: string } = {
        agricultureMean: null,
        source: "e-Stat（v2 fetcher未接続）",
      };
      let jobOpeningsSection: { ratio: number | null; source: string } = {
        ratio: null,
        source: "e-Stat（v2 fetcher未接続）",
      };

      const fetchers = engine.dataFetchers;
      if (fetchers) {
        try {
          const wageSnapshot = await fetchers.wages.fetch({
            prefecture,
            industry: targetIndustry,
          });
          const prefWages = wageSnapshot.rows.filter((r) => r.prefecture === prefecture);
          if (prefWages.length > 0) {
            const meanWage =
              prefWages.reduce((sum, r) => sum + r.averageMonthlyWage, 0) / prefWages.length;
            wageSection = {
              agricultureMean: Math.round(meanWage * 100) / 100,
              source: "e-Stat 賃金構造基本統計調査",
            };
          }
        } catch {
          // v2 fetcher error fallback
        }

        try {
          const jobSnapshot = await fetchers.jobOpenings.fetch({
            prefecture,
            industry: targetIndustry,
          });
          const prefJobs = jobSnapshot.rows.filter((r) => r.prefecture === prefecture);
          if (prefJobs.length > 0) {
            const latestJob = prefJobs[prefJobs.length - 1];
            if (latestJob) {
              jobOpeningsSection = {
                ratio: latestJob.jobToApplicantRatio ?? null,
                source: "e-Stat 職業安定業務統計",
              };
            }
          }
        } catch {
          // v2 fetcher error fallback
        }
      }

      const perField = {
        ssw: determineConfidence(sswStats.rows.length > 0, false),
        labor: determineConfidence(Boolean(censusPref), false),
        wage: determineConfidence(wageSection.agricultureMean !== null, false),
        jobOpenings: determineConfidence(jobOpeningsSection.ratio !== null, false),
        supportOrgs: determineConfidence(competitionRow !== undefined, false),
      };
      const highCount = Object.values(perField).filter((v) => v === "high").length;
      const overall: "high" | "mixed" | "low" =
        highCount >= 4 ? "high" : highCount >= 2 ? "mixed" : "low";

      const extraReasons: string[] = [];
      if (!censusPref) {
        extraReasons.push("2025年農林業センサスの対象県データ未取得");
      }
      if (wageSection.agricultureMean === null) {
        extraReasons.push("賃金データ未取得 / Wage data unavailable / Data upah tidak tersedia");
      }
      if (jobOpeningsSection.ratio === null) {
        extraReasons.push(
          "求人データ未取得 / Job openings data unavailable / Data lowongan tidak tersedia",
        );
      }
      const estatStatus = getEStatFallbackStatus(engine, false);
      if (estatStatus.isFallback) extraReasons.push(estatStatus.reason ?? "e-Stat fallback");

      const degradedState = mergeDegradedState(
        sswStats.degraded || underserved.degraded || competition.degraded,
        [...(sswStats.degradedReasons ?? []), ...(competition.degradedReasons ?? [])],
        extraReasons,
      );

      return {
        prefecture,
        ssw: { byIndustry: sswByIndustry, total: sswTotal },
        labor: laborSection,
        wage: wageSection,
        jobOpenings: jobOpeningsSection,
        supportOrgs: { count: supportOrgsCount },
        confidence: { overall, perField },
        dataConfidence: {
          overall: degradedState.degraded ? ("degraded" as const) : ("actual" as const),
          perField: {
            ssw: sswStats.rows.length > 0 ? ("actual" as const) : ("missing" as const),
            labor: censusPref ? ("actual" as const) : ("missing" as const),
            wage: wageSection.agricultureMean !== null ? ("actual" as const) : ("missing" as const),
            jobOpenings: jobOpeningsSection.ratio !== null ? ("actual" as const) : ("missing" as const),
            supportOrgs: competitionRow ? ("actual" as const) : ("missing" as const),
          },
          methodology:
            "SSW数はISA統計、農業従事者・高齢化率は2025年農林業センサス確定値、支援機関は入管庁登録簿を使用。",
        },
        ...degradedState,
        attribution: {
          source: "Workforce Intel（ISA 在留外国人統計 + MAFF 2025年農林業センサス + 入管庁登録簿）",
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
