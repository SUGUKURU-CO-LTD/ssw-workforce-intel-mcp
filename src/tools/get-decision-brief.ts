/**
 * 経営意思決定ブリーフツール。
 * 県×産業の主要指標を 1 回の MCP 呼び出しで統合する。
 *
 * Executive decision brief tool.
 * Combines key prefecture × industry indicators in a single MCP call.
 *
 * Tool ringkasan keputusan manajemen.
 * Menggabungkan indikator utama prefektur × industri dalam satu panggilan MCP.
 */

import type { IntelEngine, ProductionStatsFetcher } from "../core/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { MinimumWageBundledCsvFetcher } from "../adapters/minimum-wage-bundled-csv-fetcher.js";
import { withToolSpan } from "../observability.js";

const STANDARD_MONTHLY_HOURS = 168;

const INPUT_SCHEMA = z
  .object({
    prefecture: z.string().min(1).describe("都道府県 / Prefecture / Prefektur"),
    industry: z
      .string()
      .min(1)
      .default("農業")
      .describe("対象分野（デフォルト: 農業） / Target industry / Bidang target"),
  })
  .strict();

/**
 * 数値を安全に丸める。
 * Safely round a number.
 * Membulatkan angka dengan aman.
 */
function round(value: number, digits = 2): number {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

/**
 * 推奨アクションを生成する。
 * Generate recommended action.
 * Menghasilkan tindakan yang direkomendasikan.
 */
function recommendAction(params: {
  gapScore: number | null;
  sswCountPerOrg: number | null;
  outputPerSswMillionYen: number | null;
  premiumRate: number | null;
}): "enter_now" | "watch" | "deprioritize" {
  const gap = params.gapScore ?? 0;
  const competitionPressure = params.sswCountPerOrg ?? 0;
  const outputPower = params.outputPerSswMillionYen ?? 0;
  const premium = params.premiumRate ?? 0;

  if (gap >= 60 && competitionPressure >= 20 && outputPower >= 100 && premium >= 1.2) {
    return "enter_now";
  }
  if (gap >= 35 || outputPower >= 80 || premium >= 1.15) {
    return "watch";
  }
  return "deprioritize";
}

/**
 * intel_get_decision_brief ツールを登録する。
 * Register the intel_get_decision_brief tool.
 * Mendaftarkan tool intel_get_decision_brief.
 */
export function registerGetDecisionBrief(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
  minimumWageFetcher?: MinimumWageBundledCsvFetcher | null,
  productionStatsFetcher?: ProductionStatsFetcher | null,
): void {
  server.registerTool(
    "intel_get_decision_brief",
    {
      title: "経営意思決定ブリーフ",
      description:
        "都道府県×産業について、SSW人数・空白地域スコア・競合密度・農業産出額・最低賃金プレミアムを統合し、進出判断を返す。" +
        " Combines SSW count, gap score, competition density, agricultural output, and minimum wage premium for a prefecture × industry decision." +
        " Menggabungkan jumlah SSW, skor gap, kepadatan kompetisi, output pertanian, dan premi upah minimum untuk keputusan prefektur × industri.",
      inputSchema: INPUT_SCHEMA.shape,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args: Record<string, unknown>) => {
      const parsed = INPUT_SCHEMA.safeParse(args);
      if (!parsed.success) {
        return {
          content: [
            {
              type: "text",
              text: `入力エラー: ${parsed.error.message} / Input error: ${parsed.error.message}`,
            },
          ],
          isError: true,
        };
      }

      const { prefecture, industry } = parsed.data;

      return withToolSpan("get_decision_brief", { prefecture, industry }, async () => {
        const [ssw, underserved, competition, quota] = await Promise.all([
          engine.getSswStats({ industry, prefecture }),
          engine.findUnderservedRegions({ industry, prefecture }),
          engine.getCompetitionDensity({ industry, prefecture }),
          engine.getQuotaStatus({ industry, includeNew2024: true }),
        ]);

        const sswCount = ssw.rows.reduce((sum, row) => sum + row.count, 0);
        const region = underserved.regions.find((row) => row.prefecture === prefecture) ?? null;
        const competitionRow =
          competition.rows.find((row) => row.prefecture === prefecture) ?? null;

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

        const minimumMonthlyYen =
          minWage !== null ? minWage.minimumWageYen * STANDARD_MONTHLY_HOURS : null;
        const premiumRate =
          sswMonthlyWageYen !== null && minimumMonthlyYen !== null
            ? round(sswMonthlyWageYen / minimumMonthlyYen, 3)
            : null;

        const action = recommendAction({
          gapScore: region?.gapScore ?? null,
          sswCountPerOrg: competitionRow?.sswCountPerOrg ?? null,
          outputPerSswMillionYen,
          premiumRate,
        });

        const output = {
          prefecture,
          industry,
          recommendation: {
            action,
            rationale: [
              region ? `空白地域スコア ${region.gapScore}` : "空白地域スコアなし",
              competitionRow ? `SSW/支援機関 ${competitionRow.sswCountPerOrg}` : "競合密度なし",
              outputPerSswMillionYen !== null
                ? `SSW1人あたり産出額 ${outputPerSswMillionYen}百万円`
                : "産出額クロスなし",
              premiumRate !== null ? `最低賃金プレミアム ${premiumRate}倍` : "賃金プレミアムなし",
            ],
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
            quotaUtilizationRate: quota.rows[0]?.utilizationRate ?? null,
          },
          confidence: {
            overall: "mixed" as const,
            perField: {
              sswCount: "actual" as const,
              gapScore: "estimated" as const,
              supportOrgsCount: competition.confidence?.perField.supportOrgsCount ?? "estimated",
              agriculturalOutputMillionYen:
                agriculturalOutputMillionYen !== null ? ("actual" as const) : ("missing" as const),
              premiumRate: premiumRate !== null ? ("estimated" as const) : ("missing" as const),
            },
            methodology:
              "既存 IntelEngine の実測・推計を合成。recommendation は閾値ベースの経営判断補助であり、最終判断ではない。",
          },
          attribution: {
            source:
              "Workforce Intel composite brief（MOJ / MAFF / MHLW / Curation data）",
            license: "政府標準利用規約（CC BY compatible）+ Proprietary",
            asOf: new Date().toISOString().slice(0, 10),
          },
        };

        return {
          content: [{ type: "text", text: JSON.stringify(output, null, 2) }],
          structuredContent: output,
        };
      });
    },
  );
}
