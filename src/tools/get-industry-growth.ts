import {
  type IntelEngine,
  normalizeIndustry,
  normalizePrefecture,
} from "../core/index.js";
import {
  GetIndustryGrowthInputSchema,
  GetIndustryGrowthOutputSchema,
} from "../types/intel.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { UI_URIS } from "../mcp-server.js";
import {
  getEStatFallbackStatus,
  mergeDegradedState,
  registerStandardTool,
} from "./register-standard-tool.js";

/**
 * intel_get_industry_growth ツールを登録する。
 */
export function registerGetIndustryGrowth(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
  isCsvFallback = false,
): void {
  registerStandardTool(server, {
    name: "intel_get_industry_growth",
    title: "業界別成長トレンド / Industry Growth & CAGR",
    description:
      "特定技能分野の年次成長トレンドとCAGRを返す。" +
      " Returns multi-year SSW resident growth trends and CAGR by industry.",
    inputSchema: GetIndustryGrowthInputSchema,
    outputSchema: GetIndustryGrowthOutputSchema,
    annotations: {
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    ui: { resourceUri: UI_URIS.gapDashboard },
    spanName: "get_industry_growth",
    spanAttributes: (args) => ({
      industry: String(args.industry ?? "all"),
      prefecture: String(args.prefecture ?? "all"),
    }),
    handler: async (args) => {
      const indNorm = normalizeIndustry(args.industry);
      if (!indNorm.ok) {
        return {
          isError: true as const,
          error: { message: indNorm.error, candidates: indNorm.candidates },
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
      const result = await engine.getIndustryGrowth({
        ...args,
        industry: indNorm.value,
        ...(prefecture !== undefined ? { prefecture } : {}),
      });
      const estatStatus = getEStatFallbackStatus(engine, isCsvFallback);
      const degradedState = mergeDegradedState(result.degraded, result.degradedReasons, [
        estatStatus.isFallback ? estatStatus.reason : undefined,
      ]);

      const hasTimeSeries = result.rows.filter((r) => r.sswCount > 0).length > 1;
      const prefectureSpecified = Boolean(args.prefecture);
      const note = hasTimeSeries
        ? "出入国在留管理庁 公表値（半期・年次速報値）の時系列を集計。"
        : prefectureSpecified
          ? "都道府県別の過年度データはバンドル CSV に未収録です。全国合計（prefecture を省略）で再実行してください。"
          : "対象分野の複数年データが2年未満のため、CAGR は null を返却します。";

      return {
        ...result,
        ...degradedState,
        attribution: {
          source:
            "出入国在留管理庁 特定技能在留外国人数（公表値）/ ISA SSW Resident Counts (press release)",
          sourceUrl: "https://www.moj.go.jp/isa/applications/ssw/nyuukokukanri07_00215.html",
          license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
          note,
        },
        confidence: {
          overall: hasTimeSeries
            ? ("actual" as const)
            : degradedState.degraded
              ? ("degraded" as const)
              : ("estimated" as const),
          perField: {
            sswCount: hasTimeSeries ? ("actual" as const) : ("estimated" as const),
            yoyGrowthRate: hasTimeSeries ? ("actual" as const) : ("missing" as const),
            cagr: hasTimeSeries ? ("actual" as const) : ("missing" as const),
          },
          methodology: hasTimeSeries
            ? "ISA 公表値の時系列から実 YoY 成長率と CAGR を算出。"
            : "単一スナップショットのみ（複数年データが不足しているためゼロ埋めは行いません）。",
        },
      };
    },
  });
}
