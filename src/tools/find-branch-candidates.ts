import type { IntelEngine } from "../core/index.js";
import {
  FindBranchCandidatesInputSchema,
  FindBranchCandidatesOutputSchema,
} from "../types/intel.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { UI_URIS } from "../mcp-server.js";
import {
  getEStatFallbackStatus,
  getServerEdition,
  mergeDegradedState,
  registerStandardTool,
} from "./register-standard-tool.js";

/**
 * intel_find_branch_candidates ツールを登録する。
 */
export function registerFindBranchCandidates(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
  isCsvFallback = false,
): void {
  registerStandardTool(server, {
    name: "intel_find_branch_candidates",
    title: "支部候補地域分析（v1）",
    description:
      "登録支援機関数が分野生産高・労働需要に対して不足している都道府県（支部候補）を特定する。" +
      "支部候補スコア = 支援機関不足×0.35 + 労働ギャップ×0.25 + 有効求人×0.25 + 受入枠余裕×0.15 で算出。",
    inputSchema: FindBranchCandidatesInputSchema,
    outputSchema: FindBranchCandidatesOutputSchema,
    annotations: {
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    ui: { resourceUri: UI_URIS.intelCommand },
    spanName: "find_branch_candidates",
    spanAttributes: (args) => ({ industry: String(args.industry ?? "all") }),
    handler: async (args) => {
      const result = await engine.findBranchCandidates(args);
      const estatStatus = getEStatFallbackStatus(engine, isCsvFallback);
      const degradedState = mergeDegradedState(result.degraded, result.degradedReasons, [
        estatStatus.isFallback ? estatStatus.reason : undefined,
      ]);

      return {
        ...result,
        ...degradedState,
        attribution: result.attribution ?? {
          source: "Workforce Intel（出入国在留管理庁・農林水産省・登録支援機関登録簿合成）",
          license:
            getServerEdition(server) === "public"
              ? "政府標準利用規約 第2.0版（CC BY 4.0 互換）"
              : "政府標準利用規約 第2.0版（CC BY 4.0 互換）+ Proprietary",
          note: "支部候補スコアは独自指標。投資判断の参考にとどめてください。",
        },
        confidence: {
          overall: degradedState.degraded
            ? ("degraded" as const)
            : (result.confidence?.overall ?? ("mixed" as const)),
          perField: result.confidence?.perField ?? {
            sswCount: "actual" as const,
            laborGap: "estimated" as const,
            supportOrgCount: "actual" as const,
            branchScore: "estimated" as const,
            estimatedJobOpenings: "estimated" as const,
          },
          ...(result.confidence?.methodology ? { methodology: result.confidence.methodology } : {}),
        },
      };
    },
  });
}
