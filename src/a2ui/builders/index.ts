/**
 * Unified Registry & Dispatcher for All 29 Workforce Intel A2UI v1.0 Surface Builders
 * plus Inbound A2UI Action -> MCP Tool Call Resolution.
 */

import { resolve } from "node:path";
import { MinimumWageBundledCsvFetcher } from "../../adapters/minimum-wage-bundled-csv-fetcher.js";
import type { McpEdition } from "../../core/index.js";
import type {
  A2uiActionMessage,
  A2uiActionPayload,
  CreateSurfaceMessage,
  UpdateComponentsMessage,
  UpdateDataModelMessage,
} from "../schema.js";
import {
  ALL_WORKFORCE_TOOL_NAMES,
  type ArchetypeBuilder,
  getDefaultSurfaceId,
  isWorkforceToolName,
  type WorkforceToolName,
} from "./common.js";
import { complianceSubsidyBuilder } from "./compliance-subsidy-builder.js";
import { dashboardBuilder } from "./dashboard-builder.js";
import { geoRankingBuilder } from "./geo-ranking-builder.js";
import { narrativeDeckBuilder } from "./narrative-deck-builder.js";
import { simulatorBuilder } from "./simulator-builder.js";
import { statsWageBuilder } from "./stats-wage-builder.js";
import { timelineBuilder } from "./timeline-builder.js";

export {
  A2UI_URIS,
  ALL_WORKFORCE_TOOL_NAMES,
  getDefaultSurfaceId,
  isWorkforceToolName,
  normalizeAttribution,
  normalizeConfidenceSummary,
  normalizeDegradedState,
  type ArchetypeBuilder,
  type NormalizedAttribution,
  type NormalizedConfidenceSummary,
  type NormalizedSurfaceDataModel,
  type SurfaceArchetype,
  type WorkforceToolName,
} from "./common.js";

const ARCHETYPE_BUILDERS: readonly ArchetypeBuilder[] = [
  simulatorBuilder,
  timelineBuilder,
  geoRankingBuilder,
  dashboardBuilder,
  statsWageBuilder,
  complianceSubsidyBuilder,
  narrativeDeckBuilder,
];

const TOOL_TO_BUILDER = new Map<WorkforceToolName, ArchetypeBuilder>();
for (const builder of ARCHETYPE_BUILDERS) {
  for (const toolName of builder.tools) {
    TOOL_TO_BUILDER.set(toolName, builder);
  }
}

function resolveBuilderOrThrow(toolName: string): {
  tool: WorkforceToolName;
  builder: ArchetypeBuilder;
} {
  if (!isWorkforceToolName(toolName)) {
    throw new Error(`Unknown Workforce Intel tool for A2UI surface: ${toolName}`);
  }
  const builder = TOOL_TO_BUILDER.get(toolName);
  if (!builder) {
    throw new Error(`No A2UI surface builder registered for tool: ${toolName}`);
  }
  return { tool: toolName, builder };
}

/**
 * Builds the static A2UI v1.0 surface template `[createSurface, updateComponents]`
 * for any of the 29 registered tools.
 */
export function buildA2uiTemplate(
  toolName: string,
  edition: McpEdition = "sugukuru",
  surfaceId?: string,
): [CreateSurfaceMessage, UpdateComponentsMessage] {
  const { tool, builder } = resolveBuilderOrThrow(toolName);
  const resolvedSurfaceId = surfaceId ?? getDefaultSurfaceId(tool);
  return builder.buildTemplate(tool, edition, resolvedSurfaceId);
}

/**
 * Builds the A2UI v1.0 data model patch `[updateDataModel]` for a tool execution result.
 */
export function buildA2uiDataPatch(
  toolName: string,
  args: Record<string, unknown>,
  structuredContent: Record<string, unknown>,
  edition: McpEdition = "sugukuru",
  surfaceId?: string,
): [UpdateDataModelMessage] {
  const { tool, builder } = resolveBuilderOrThrow(toolName);
  const resolvedSurfaceId = surfaceId ?? getDefaultSurfaceId(tool);
  return builder.buildDataPatch(tool, args, structuredContent, edition, resolvedSurfaceId);
}

/**
 * Builds the full 3-message A2UI v1.0 sequence `[createSurface, updateComponents, updateDataModel]`
 * suitable for 1-RTT HTTP/SSE/JSONL rendering.
 */
export function buildA2uiFullMessages(
  toolName: string,
  args: Record<string, unknown>,
  structuredContent: Record<string, unknown>,
  edition: McpEdition = "sugukuru",
  surfaceId?: string,
): [CreateSurfaceMessage, UpdateComponentsMessage, UpdateDataModelMessage] {
  const { tool, builder } = resolveBuilderOrThrow(toolName);
  const resolvedSurfaceId = surfaceId ?? getDefaultSurfaceId(tool);
  const [createMsg, componentsMsg] = builder.buildTemplate(tool, edition, resolvedSurfaceId);
  const [dataMsg] = builder.buildDataPatch(
    tool,
    args,
    structuredContent,
    edition,
    resolvedSurfaceId,
  );
  return [createMsg, componentsMsg, dataMsg];
}

// ==========================================================================
// Inbound A2UI Action -> MCP Tool Call Resolution
// ==========================================================================

export interface ResolvedToolCall {
  toolName: WorkforceToolName;
  arguments: Record<string, unknown>;
}

const ECONOMICS_ALLOWED_KEYS = new Set([
  "prefecture",
  "municipality",
  "cropTypes",
  "hourlyRateYen",
  "billingRateYen",
  "targetNetMarginRate",
  "monthlyScheduledHours",
  "overtimeHoursMonthly",
  "overtimeBillMultiplier",
  "employerSocialInsuranceRate",
  "paidLeaveReserveRate",
  "housingSubsidyNetYen",
  "shuttleCostMonthlyYen",
  "registrationSupportAndCouncilMonthlyYen",
  "initialRecruitmentAndTravelYen",
  "contractMonths",
  "expectedAnnualStandbyDays",
  "farmerAlternativeCostMonthlyYen",
  "expectedAvoidedCropLossYenMonthly",
]);

const RELAY_ALLOWED_KEYS = new Set([
  "standbyHeadcount",
  "activeSiteCohorts",
  "openDealDemands",
  "avgHourlyRateYen",
  "dailyHousingSupportFixedYen",
]);

const LEADTIME_ALLOWED_KEYS = new Set([
  "targetStartDate",
  "currentDate",
  "prefecture",
  "requestedCount",
  "track",
  "entryJapaneseLevel",
  "asatPassed",
]);

const ECONOMICS_NUMERIC_KEYS = new Set([
  "hourlyRateYen",
  "billingRateYen",
  "targetNetMarginRate",
  "monthlyScheduledHours",
  "overtimeHoursMonthly",
  "overtimeBillMultiplier",
  "employerSocialInsuranceRate",
  "paidLeaveReserveRate",
  "housingSubsidyNetYen",
  "shuttleCostMonthlyYen",
  "registrationSupportAndCouncilMonthlyYen",
  "initialRecruitmentAndTravelYen",
  "contractMonths",
  "expectedAnnualStandbyDays",
  "farmerAlternativeCostMonthlyYen",
  "expectedAvoidedCropLossYenMonthly",
]);

const RELAY_NUMERIC_KEYS = new Set([
  "standbyHeadcount",
  "avgHourlyRateYen",
  "dailyHousingSupportFixedYen",
]);

const LEADTIME_NUMERIC_KEYS = new Set(["requestedCount"]);

// Authoritative FY2026 prefectural minimum wage lookup cache (lazy-loaded from bundled MHLW CSV)
let cachedFy2026MinWages: Map<string, number> | null = null;
let cachedNationalMaxMinWage = 1280;

function getFy2026MinWageMap(): Map<string, number> {
  if (cachedFy2026MinWages) return cachedFy2026MinWages;
  const map = new Map<string, number>();
  try {
    let fetcher: MinimumWageBundledCsvFetcher;
    try {
      fetcher = new MinimumWageBundledCsvFetcher();
    } catch {
      fetcher = new MinimumWageBundledCsvFetcher({
        dataDir: resolve(process.cwd(), "src/adapters"),
      });
    }
    let maxWage = 0;
    for (const row of fetcher.getByPrefecture()) {
      map.set(row.prefecture, row.minimumWageYen);
      if (row.minimumWageYen > maxWage) maxWage = row.minimumWageYen;
    }
    if (maxWage > 0) {
      cachedNationalMaxMinWage = maxWage;
    }
  } catch {
    // Keep national max fallback (Tokyo FY2026 = 1280 JPY) if bundled CSV cannot be loaded
  }
  cachedFy2026MinWages = map;
  return map;
}

function lookupAuthoritativeFy2026MinWage(prefecture: unknown): number | null {
  if (typeof prefecture !== "string" || prefecture.trim().length === 0) return null;
  const wage = getFy2026MinWageMap().get(prefecture.trim());
  return wage !== undefined ? wage : null;
}

function coerceNumericString(value: unknown): unknown {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length > 0) {
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return value;
}

function pickAllowedKeys(
  context: Record<string, unknown>,
  allowedKeys: ReadonlySet<string>,
  numericKeys?: ReadonlySet<string>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(context)) {
    if (!allowedKeys.has(k)) continue;
    if (v === undefined || v === null || v === "") continue;
    out[k] = numericKeys?.has(k) ? coerceNumericString(v) : v;
  }
  return out;
}

function coercePositiveNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function unwrapActionPayload(
  input: A2uiActionMessage | A2uiActionPayload,
): A2uiActionPayload {
  return "action" in input ? input.action : input;
}

/**
 * Maps a normalized A2UI v1.0 action (`A2uiActionMessage` or `A2uiActionPayload`)
 * to its backing MCP tool invocation `{ toolName, arguments }`.
 *
 * Strips UI-only helper fields (such as `minWage2026Yen`) so downstream Zod `.strict()`
 * tool input schemas validate cleanly.
 */
export function resolveActionToToolCall(
  input: A2uiActionMessage | A2uiActionPayload,
): ResolvedToolCall | null {
  const action = unwrapActionPayload(input);
  const ctx = action.context ?? {};

  switch (action.name) {
    case "recalculate_economics": {
      const args = pickAllowedKeys(ctx, ECONOMICS_ALLOWED_KEYS, ECONOMICS_NUMERIC_KEYS);
      return {
        toolName: "intel_simulate_dispatch_unit_economics",
        arguments: args,
      };
    }

    case "auto_fix_min_wage": {
      const args = pickAllowedKeys(ctx, ECONOMICS_ALLOWED_KEYS, ECONOMICS_NUMERIC_KEYS);
      const currentHourly = coercePositiveNumber(ctx.hourlyRateYen) ?? 0;
      const ctxMinWage = coercePositiveNumber(ctx.minWage2026Yen);
      const authoritativeMinWage = lookupAuthoritativeFy2026MinWage(args.prefecture);
      // Ensure cachedNationalMaxMinWage is initialized even for unknown prefectures
      getFy2026MinWageMap();
      const statutoryFloor =
        authoritativeMinWage !== null
          ? Math.max(authoritativeMinWage, ctxMinWage ?? 0)
          : ctxMinWage !== null
            ? ctxMinWage
            : cachedNationalMaxMinWage;
      args.hourlyRateYen = Math.ceil(Math.max(currentHourly, statutoryFloor));
      // Clear manual billingRateYen so recommendedBillingRateYen B* is freshly recomputed
      delete args.billingRateYen;
      return {
        toolName: "intel_simulate_dispatch_unit_economics",
        arguments: args,
      };
    }

    case "optimize_relay": {
      const args = pickAllowedKeys(ctx, RELAY_ALLOWED_KEYS, RELAY_NUMERIC_KEYS);
      return {
        toolName: "intel_optimize_dispatch_relay",
        arguments: args,
      };
    }

    case "plan_leadtime": {
      const args = pickAllowedKeys(ctx, LEADTIME_ALLOWED_KEYS, LEADTIME_NUMERIC_KEYS);
      return {
        toolName: "intel_plan_recruitment_leadtime",
        arguments: args,
      };
    }

    case "refresh_tool": {
      const targetTool = typeof ctx.toolName === "string" ? ctx.toolName : "";
      if (!isWorkforceToolName(targetTool)) {
        return null;
      }
      const nestedArgs =
        ctx.arguments && typeof ctx.arguments === "object" && !Array.isArray(ctx.arguments)
          ? (ctx.arguments as Record<string, unknown>)
          : Object.fromEntries(Object.entries(ctx).filter(([k]) => k !== "toolName"));
      return {
        toolName: targetTool,
        arguments: nestedArgs,
      };
    }

    default: {
      if (isWorkforceToolName(action.name)) {
        return {
          toolName: action.name,
          arguments: { ...ctx },
        };
      }
      return null;
    }
  }
}

export const REGISTERED_A2UI_TOOL_COUNT = ALL_WORKFORCE_TOOL_NAMES.length;
