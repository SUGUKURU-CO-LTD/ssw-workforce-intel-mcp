/**
 * intel_get_agricultural_output ツール。
 * 都道府県別の農業産出額を返す。SSW人数との掛け合わせで農家の支払能力を示す。
 *
 * intel_get_agricultural_output tool.
 * Returns agricultural output by prefecture. Cross-referenced with SSW count
 * to indicate farmers' payment capacity.
 *
 * Tool intel_get_agricultural_output.
 * Mengembalikan output pertanian per prefektur. Direferensi silang dengan
 * jumlah SSW untuk menunjukkan kapasitas pembayaran petani.
 */

import type { IntelEngine, ProductionStatsFetcher } from "../core/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { withToolSpan } from "../observability.js";

const INPUT_SCHEMA = {
  prefecture: z
    .string()
    .optional()
    .describe(
      "都道府県名（省略時は全国） / Prefecture name (all if omitted) / Nama prefektur (semua jika dihilangkan)",
    ),
  year: z
    .number()
    .int()
    .optional()
    .describe(
      "対象年（省略時は最新） / Target year (latest if omitted) / Tahun target (terbaru jika dihilangkan)",
    ),
  includePerSswAnalysis: z
    .boolean()
    .default(true)
    .describe(
      "SSW1人あたり産出額を算出するか / Include per-SSW output analysis / Sertakan analisis output per SSW",
    ),
};

/**
 * intel_get_agricultural_output ツールを登録する。
 * Register the intel_get_agricultural_output tool.
 * Mendaftarkan tool intel_get_agricultural_output.
 */
export function registerGetAgriculturalOutput(
  server: Pick<McpServer, "tool">,
  engine: IntelEngine,
  productionFetcher?: ProductionStatsFetcher | null,
): void {
  server.tool(
    "intel_get_agricultural_output",
    "都道府県別の農業産出額（農林水産省）を返す。SSW人数と掛け合わせて農家の支払能力ランキングを算出する。" +
      " Returns agricultural output by prefecture (MAFF). Cross-references with SSW count to rank farmer payment capacity." +
      " Mengembalikan output pertanian per prefektur (MAFF). Mereferensi silang dengan jumlah SSW untuk peringkat kapasitas pembayaran petani.",
    INPUT_SCHEMA,
    async (args: Record<string, unknown>) => {
      const prefecture = args.prefecture as string | undefined;
      const year = args.year as number | undefined;
      const includePerSswAnalysis = (args.includePerSswAnalysis as boolean) ?? true;

      return withToolSpan(
        "get_agricultural_output",
        { prefecture: prefecture ?? "all", year: year ?? "latest" },
        async () => {
          if (!productionFetcher) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify(
                    {
                      error:
                        "農業産出額データが未設定です。data/production-stats/latest.json が必要です。" +
                        " / Agricultural output data not configured." +
                        " / Data output pertanian belum dikonfigurasi.",
                    },
                    null,
                    2,
                  ),
                },
              ],
              isError: true,
            };
          }

          const fetchParams: { industry?: string; prefecture?: string; year?: number } = {
            industry: "農業",
          };
          if (prefecture) fetchParams.prefecture = prefecture;
          if (year) fetchParams.year = year;
          const snapshot = await productionFetcher.fetch(fetchParams);

          const rows = snapshot.rows.map((r) => ({
            prefecture: r.prefecture,
            prefCode: r.prefCode,
            outputMillionYen: r.value,
            year: r.year,
          }));

          let perSswRows: {
            prefecture: string;
            outputMillionYen: number;
            sswCount: number;
            outputPerSswMillionYen: number | null;
            rank: number;
          }[] = [];

          if (includePerSswAnalysis && rows.length > 0) {
            try {
              const sswParams: { industry: string; prefecture?: string } = {
                industry: "農業",
              };
              if (prefecture) sswParams.prefecture = prefecture;
              const sswStats = await engine.getSswStats(sswParams);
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
              // SSW data unavailable — return output-only data
            }
          }

          rows.sort((a, b) => b.outputMillionYen - a.outputMillionYen);

          const output = {
            rows,
            perSswAnalysis: perSswRows.length > 0 ? perSswRows : null,
            metadata: {
              year: snapshot.metadata.periodStart.slice(0, 4),
              rowCount: rows.length,
              fetchedAt: snapshot.metadata.fetchedAt,
            },
            attribution: {
              sourceId: "maff-agriculture-output",
              source: "農林水産省「生産農業所得統計」/ MAFF Agricultural Income Statistics",
              sourceUrl: "https://www.maff.go.jp/j/tokei/kouhyou/nougyou_sansyutu/",
              license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
              note:
                "値は百万円単位。SSW1人あたり産出額 = 農業産出額÷同県SSW農業分野在留者数。" +
                " Values in million JPY. Per-SSW output = agri output ÷ SSW agriculture residents in prefecture.",
            },
            confidence: {
              overall: rows.length > 0 ? "actual" : "missing",
              perField: {
                outputMillionYen: "actual",
                sswCount: perSswRows.length > 0 ? "actual" : "missing",
                outputPerSswMillionYen: perSswRows.length > 0 ? "estimated" : "missing",
              },
              methodology:
                "農林水産省の公式統計値をそのまま使用。SSW人数は出入国在留管理庁の最新公表値。" +
                "1人あたり産出額は単純除算（SSW以外の労働者も産出に貢献しているため参考値）。",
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
