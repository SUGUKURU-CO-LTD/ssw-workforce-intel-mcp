import {
  type IntelEngine,
  normalizeIndustry,
  SSW_QUOTA_CABINET_DECISION_DATE,
  SSW_QUOTA_PERIOD,
} from "../core/index.js";
import { GetQuotaStatusInputSchema, GetQuotaStatusOutputSchema } from "../types/intel.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { UI_URIS } from "../mcp-server.js";
import {
  getEStatFallbackStatus,
  mergeDegradedState,
  registerStandardTool,
} from "./register-standard-tool.js";

/**
 * intel_get_quota_status ツールを登録する。
 */
export function registerGetQuotaStatus(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
  isCsvFallback = false,
): void {
  registerStandardTool(server, {
    name: "intel_get_quota_status",
    title: "特定技能 受入見込数・残余枠 / SSW Acceptance Quotas",
    description:
      "令和6〜10年度（2026年1月23日閣議決定・19分野計805,700人）の受入枠と現在在留者数を比較し、残余枠と消化率を返す。" +
      " Compares FY2024-2028 SSW acceptance targets (19 fields, 805,700 total) against current residents.",
    inputSchema: GetQuotaStatusInputSchema,
    outputSchema: GetQuotaStatusOutputSchema,
    annotations: {
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    ui: {
      resourceUri: UI_URIS.intelCommand,
      entrypoints: { aux_pane: true },
    },
    spanName: "get_quota_status",
    spanAttributes: (args) => ({ industry: String(args.industry ?? "all") }),
    handler: async (args) => {
      let industry: string | undefined;
      if (args.industry !== undefined) {
        const indNorm = normalizeIndustry(args.industry);
        if (!indNorm.ok) {
          return {
            isError: true as const,
            error: { message: indNorm.error, candidates: indNorm.candidates },
          };
        }
        industry = indNorm.value;
      }
      const result = await engine.getQuotaStatus({
        ...args,
        ...(industry !== undefined ? { industry } : {}),
      });
      const estatStatus = getEStatFallbackStatus(engine, isCsvFallback);
      const degradedState = mergeDegradedState(result.degraded, result.degradedReasons, [
        estatStatus.isFallback ? estatStatus.reason : undefined,
      ]);

      return {
        ...result,
        ...degradedState,
        attribution: {
          sourceId: "cabinet-decision-2026-01-23",
          source: `出入国在留管理庁 在留外国人統計 + 閣議決定（${SSW_QUOTA_CABINET_DECISION_DATE}）`,
          sourceUrl: SSW_QUOTA_PERIOD.sourceUrl,
          license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
          asOf: result.asOf,
          note: `${SSW_QUOTA_PERIOD.labelJa} / ${SSW_QUOTA_PERIOD.source}`,
        },
        confidence: {
          overall: degradedState.degraded ? ("degraded" as const) : ("actual" as const),
          perField: {
            fiveYearQuota: "actual" as const,
            currentCount: result.totalCurrent > 0 ? ("actual" as const) : ("missing" as const),
            utilizationRate: result.totalCurrent > 0 ? ("actual" as const) : ("missing" as const),
          },
          methodology:
            "2026年1月23日閣議決定（全19分野・合計805,700人・農業73,300人）と ISA/e-Stat 在留者数から算出。",
        },
      };
    },
  });
}
