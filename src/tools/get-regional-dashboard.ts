/**
 * intel_get_regional_dashboard — 都道府県別の総合ダッシュボードを返すツール。
 * Returns a comprehensive regional dashboard combining SSW/labor/wage/job-opening/support-org data.
 * Mengembalikan dasbor regional komprehensif yang menggabungkan data SSW/tenaga kerja/upah/lowongan/org pendukung.
 */

import type { IntelEngine } from "../core/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { withToolSpan } from "../observability.js";

const INPUT_SCHEMA = {
  prefecture: z.string().min(1).describe("都道府県名 / Prefecture name / Nama prefektur"),
  industry: z.string().optional().describe("対象分野（省略時は全分野合計） / Industry / Industri"),
};

/**
 * 信頼度レベルを判定する。
 * Determine confidence level for a data field.
 * Menentukan tingkat kepercayaan untuk field data.
 */
function determineConfidence(hasData: boolean, isEstimate: boolean): "high" | "medium" | "low" {
  if (!hasData) return "low";
  if (isEstimate) return "medium";
  return "high";
}

export function registerGetRegionalDashboard(server: McpServer, engine: IntelEngine): void {
  server.tool(
    "intel_get_regional_dashboard",
    "指定都道府県の SSW/労働/賃金/求人/支援機関を総合ダッシュボードとして返す。" +
      " Returns a comprehensive dashboard of SSW/labor/wage/job-opening/support-org data for a given prefecture." +
      " Mengembalikan dasbor komprehensif data SSW/tenaga kerja/upah/lowongan/org pendukung untuk prefektur tertentu.",
    INPUT_SCHEMA,
    async (args: Record<string, unknown>) => {
      const prefecture = args.prefecture as string;
      const industry = args.industry as string | undefined;

      return withToolSpan(
        "get_regional_dashboard",
        { prefecture, industry: industry ?? "all" },
        async () => {
          // 並列でデータ取得 / Fetch data in parallel / Ambil data secara paralel
          const [sswStats, underserved, competition] = await Promise.all([
            engine.getSswStats({ industry: industry ?? "農業", prefecture }),
            engine.findUnderservedRegions({ industry: industry ?? "農業" }),
            engine.getCompetitionDensity({ industry: industry ?? "農業", prefecture }),
          ]);

          // SSW セクション構築 / Build SSW section / Bangun bagian SSW
          const sswByIndustry = sswStats.rows.map((r, idx) => ({
            industry: r.industry,
            count: r.count,
            rank: idx + 1,
          }));
          const sswTotal = sswStats.rows.reduce((sum, r) => sum + r.count, 0);

          // 労働データ / Labor data / Data tenaga kerja
          const regionData = underserved.regions.find((r) => r.prefecture === prefecture);
          const laborSection = regionData
            ? {
                agriculturalWorkers: regionData.laborGap,
                agingRate: regionData.foreignDependencyRate,
                gapScore: regionData.gapScore,
              }
            : { agriculturalWorkers: 0, agingRate: 0, gapScore: 0 };

          // 支援機関 / Support orgs / Organisasi pendukung
          const competitionRow = competition.rows.find((r) => r.prefecture === prefecture);
          const supportOrgsCount = competitionRow?.supportOrgsCount ?? 0;

          // v2 Fetcher から賃金・求人データを取得（接続済みの場合のみ）
          // Fetch wage/job data from v2 fetchers (only when connected)
          // Ambil data upah/lowongan dari v2 fetcher (hanya saat terhubung)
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
                industry: industry ?? "農業",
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
              // v2 fetcher がエラーの場合はデフォルト値を維持
            }

            try {
              const jobSnapshot = await fetchers.jobOpenings.fetch({
                prefecture,
                industry: industry ?? "農業",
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
              // v2 fetcher がエラーの場合はデフォルト値を維持
            }
          }

          // 信頼度セクション / Confidence section / Bagian kepercayaan
          const perField = {
            ssw: determineConfidence(sswStats.rows.length > 0, false),
            labor: determineConfidence(regionData !== undefined, true),
            wage: determineConfidence(wageSection.agricultureMean !== null, false),
            jobOpenings: determineConfidence(jobOpeningsSection.ratio !== null, false),
            supportOrgs: determineConfidence(competitionRow !== undefined, false),
          };
          const confidenceValues = Object.values(perField);
          const highCount = confidenceValues.filter((v) => v === "high").length;
          const overall: "high" | "mixed" | "low" =
            highCount >= 4 ? "high" : highCount >= 2 ? "mixed" : "low";

          // 縮退判定 / Degradation check / Pemeriksaan degradasi
          const degradedReasons: string[] = [];
          if (wageSection.agricultureMean === null) {
            degradedReasons.push(
              "賃金データ未取得 / Wage data unavailable / Data upah tidak tersedia",
            );
          }
          if (jobOpeningsSection.ratio === null) {
            degradedReasons.push(
              "求人データ未取得 / Job openings data unavailable / Data lowongan tidak tersedia",
            );
          }

          const output = {
            prefecture,
            ssw: { byIndustry: sswByIndustry, total: sswTotal },
            labor: laborSection,
            wage: wageSection,
            jobOpenings: jobOpeningsSection,
            supportOrgs: { count: supportOrgsCount },
            confidence: { overall, perField },
            degraded: degradedReasons.length > 0,
            degradedReasons,
            attribution: {
              source: "Workforce Intel",
              sourceUrl: "https://github.com/sugukurukabe/ssw-workforce-intel-mcp",
              license: "Proprietary + 政府標準利用規約 (CC BY 4.0 互換)",
              asOf: new Date().toISOString().slice(0, 10),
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
