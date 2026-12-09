/**
 * intel_get_agricultural_output ツール。
 * 都道府県別の農業産出額（令和6年確報）を返す。SSW人数との掛け合わせで農家の支払能力を示す。
 */

import { type IntelEngine, normalizePrefecture, type ProductionStatsFetcher } from "../core/index.js";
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
    prefecture: z
      .string()
      .optional()
      .describe("都道府県名（省略時は全国） / Prefecture name (all if omitted)"),
    year: z.number().int().optional().describe("対象年（省略時は最新） / Target year"),
    includePerSswAnalysis: z
      .boolean()
      .default(true)
      .describe("SSW1人あたり産出額を算出するか / Include per-SSW output analysis"),
  })
  .strict();

const OUTPUT_SCHEMA = z.object({
  rows: z.array(
    z.object({
      prefecture: z.string(),
      prefCode: z.string(),
      outputMillionYen: z.number(),
      year: z.number().int(),
    }),
  ),
  perSswAnalysis: z
    .array(
      z.object({
        prefecture: z.string(),
        outputMillionYen: z.number(),
        sswCount: z.number().int(),
        outputPerSswMillionYen: z.number().nullable(),
        rank: z.number().int(),
      }),
    )
    .nullable(),
  metadata: z.object({
    year: z.string(),
    rowCount: z.number().int(),
    fetchedAt: z.string(),
  }),
  degraded: z.boolean().optional(),
  degradedReasons: z.array(z.string()).optional(),
  attribution: IntelAttributionSchema,
  confidence: ConfidenceSchema,
});

export function registerGetAgriculturalOutput(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
  productionFetcher?: ProductionStatsFetcher | null,
): void {
  registerStandardTool(server, {
    name: "intel_get_agricultural_output",
    title: "都道府県別 農業産出額・支払能力 / Prefectural Agricultural Output",
    description:
      "都道府県別の農業産出額（農水省 令和6年確報）とSSW1人あたり産出額ランキングを算出する。" +
      " Returns MAFF 2024 prefectural agricultural output and per-SSW payment capacity rankings.",
    inputSchema: INPUT_SCHEMA,
    outputSchema: OUTPUT_SCHEMA,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    spanName: "get_agricultural_output",
    spanAttributes: (args) => ({
      prefecture: args.prefecture ?? "all",
      year: args.year ?? "latest",
    }),
    handler: async (args) => {
      if (!productionFetcher) {
        return {
          isError: true as const,
          error:
            "農業産出額データが未設定です。data/production-stats/latest.json が必要です。" +
            " / Agricultural output data not configured.",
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
      const { year, includePerSswAnalysis } = args;
      const fetchParams: { industry?: string; prefecture?: string; year?: number } = {
        industry: "農業",
      };
      if (prefecture) fetchParams.prefecture = prefecture;
      if (year) fetchParams.year = year;
      const snapshot = await productionFetcher.fetch(fetchParams);

      const rows = snapshot.rows
        .map((r) => ({
          prefecture: r.prefecture,
          prefCode: r.prefCode,
          outputMillionYen: r.value,
          year: r.year,
        }))
        .sort((a, b) => b.outputMillionYen - a.outputMillionYen);

      let perSswRows: {
        prefecture: string;
        outputMillionYen: number;
        sswCount: number;
        outputPerSswMillionYen: number | null;
        rank: number;
      }[] = [];

      let sswDegraded = false;
      let sswReasons: string[] = [];

      if (includePerSswAnalysis && rows.length > 0) {
        try {
          const sswParams: { industry: string; prefecture?: string } = { industry: "農業" };
          if (prefecture) sswParams.prefecture = prefecture;
          const sswStats = await engine.getSswStats(sswParams);
          sswDegraded = Boolean(sswStats.degraded);
          sswReasons = sswStats.degradedReasons ?? [];
          const sswMap = new Map(sswStats.rows.map((r) => [r.prefecture, r.count]));

          const withSsw = rows.map((r) => {
            const sswCount = sswMap.get(r.prefecture) ?? 0;
            return {
              prefecture: r.prefecture,
              outputMillionYen: r.outputMillionYen,
              sswCount,
              outputPerSswMillionYen:
                sswCount > 0 ? Math.round(r.outputMillionYen / sswCount) : null,
            };
          });

          perSswRows = withSsw
            .filter((r) => r.outputPerSswMillionYen !== null)
            .sort((a, b) => (b.outputPerSswMillionYen ?? 0) - (a.outputPerSswMillionYen ?? 0))
            .map((r, idx) => ({ ...r, rank: idx + 1 }));
        } catch {
          // SSW data unavailable
        }
      }

      const metaObj = snapshot.metadata as { isFallback?: boolean; fallbackReason?: string };
      const estatStatus = getEStatFallbackStatus(engine, false);
      const degradedState = mergeDegradedState(
        Boolean(metaObj.isFallback) || rows.length === 0 || sswDegraded,
        sswReasons,
        [
          metaObj.isFallback ? metaObj.fallbackReason : undefined,
          rows.length === 0 ? "農業産出額データが 0 件です" : undefined,
          estatStatus.isFallback ? estatStatus.reason : undefined,
        ],
      );

      return {
        rows,
        perSswAnalysis: perSswRows.length > 0 ? perSswRows : null,
        metadata: {
          year: snapshot.metadata.periodStart.slice(0, 4),
          rowCount: rows.length,
          fetchedAt: snapshot.metadata.fetchedAt,
        },
        ...degradedState,
        attribution: {
          sourceId: "maff-agriculture-output",
          source: "農林水産省「生産農業所得統計（令和6年確報）」/ MAFF Agricultural Income Statistics",
          sourceUrl: "https://www.maff.go.jp/j/tokei/kouhyou/nougyou_sansyutu/",
          license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
          note:
            "値は百万円単位。SSW1人あたり産出額 = 農業産出額÷同県SSW農業分野在留者数。" +
            " Values in million JPY. Per-SSW output = agri output ÷ SSW agriculture residents in prefecture.",
        },
        confidence: {
          overall:
            rows.length === 0
              ? ("missing" as const)
              : degradedState.degraded
                ? ("degraded" as const)
                : ("actual" as const),
          perField: {
            outputMillionYen: rows.length > 0 ? ("actual" as const) : ("missing" as const),
            sswCount: perSswRows.length > 0 ? ("actual" as const) : ("missing" as const),
            outputPerSswMillionYen: perSswRows.length > 0 ? ("estimated" as const) : ("missing" as const),
          },
          methodology:
            "農林水産省の公式統計値（令和6年確報）を使用。SSW人数は出入国在留管理庁の最新公表値。1人あたり産出額は単純除算（参考値）。",
        },
      };
    },
  });
}
