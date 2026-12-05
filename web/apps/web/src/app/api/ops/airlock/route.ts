/**
 * Phase 4 Surface D Zero-PII Aggregation Airlock API (`POST /api/ops/airlock`).
 *
 * Security & Boundary Guarantees:
 * - Authorizes internal operator (`authorizeInternalOpsRequest(req, false)`) with
 *   per-IP rate limiting and bounded `32 KB` JSON body (`413`).
 * - When `mode === "selftest"`: runs `runAirlockRedTeamSelfTest` locally across
 *   6 adversarial PII injection vectors with ZERO upstream MCP calls.
 * - Otherwise executes ONLY the registered `airlock-aggregator.ts` builders
 *   (`relay` | `branch` | `leadtime` | `decision_brief`), stripping ALL Zone 1
 *   PII, validating via `containsPiiInValue` + Zone 1 denylist (`400` on breach),
 *   forwarding ONLY `sanitizedArgs` to `fetchUpstreamSurface`, and returning
 *   `Cache-Control: no-store, private` + `X-Content-Type-Options: nosniff`.
 */

import type { A2uiWireMessage } from "@sugukuru/workforce-a2ui-core";
import { fetchUpstreamSurface, type UpstreamMode } from "@/lib/mcp-upstream";
import { MAX_BFF_BODY_BYTES, readLimitedJsonBody } from "@/lib/rate-limiter";
import {
  aggregateBranchCandidatesPayload,
  aggregateDecisionBriefPayload,
  aggregateLpkLeadtimePayload,
  aggregateZeroStandbyRelayPayload,
  authorizeInternalOpsRequest,
  getAirlockAuditLog,
  getZone1OpsStoreState,
  OPS_NO_STORE_HEADERS,
  OpsForbiddenError,
  OpsRateLimitError,
  OpsUnauthorizedError,
  Phase4ValidationError,
  runAirlockRedTeamSelfTest,
  ZeroPiiAirlockBreachError,
  type AirlockAuditEntry,
  type AirlockBuildResult,
  type AirlockSelfTestReport,
  type AirlockTargetTool,
  type OpsRole,
} from "@/lib/phase4";

export const dynamic = "force-dynamic";

export type OpsAirlockToolShortKey = "relay" | "branch" | "leadtime" | "decision_brief";

export interface OpsAirlockToolResponse {
  ok: true;
  role: OpsRole;
  toolKey: OpsAirlockToolShortKey;
  toolName: AirlockTargetTool;
  surfaceId: string;
  surface: A2uiWireMessage[];
  auditReceipt: AirlockAuditEntry;
  auditLog: AirlockAuditEntry[];
  upstreamMode: UpstreamMode;
}

export interface OpsAirlockSelfTestResponse {
  ok: true;
  mode: "selftest";
  role: OpsRole;
  selftest: AirlockSelfTestReport;
}

const TOOL_KEY_MAP: Record<string, OpsAirlockToolShortKey> = {
  relay: "relay",
  intel_optimize_dispatch_relay: "relay",
  branch: "branch",
  intel_find_branch_candidates_v2: "branch",
  leadtime: "leadtime",
  intel_plan_recruitment_leadtime: "leadtime",
  decision_brief: "decision_brief",
  intel_get_decision_brief: "decision_brief",
};

const SURFACE_ID_BY_KEY: Record<OpsAirlockToolShortKey, string> = {
  relay: "ops-cockpit-relay",
  branch: "ops-cockpit-branch",
  leadtime: "ops-cockpit-leadtime",
  decision_brief: "ops-cockpit-decision-brief",
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function opsJsonResponse(
  payload: unknown,
  status: number,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...OPS_NO_STORE_HEADERS,
      ...(extraHeaders ?? {}),
    },
  });
}

function parseOptionalString(value: unknown, maxLen = 64): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

function parseOptionalPositiveInt(
  value: unknown,
  min: number,
  max: number,
): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    const rounded = Math.round(value);
    if (rounded >= min && rounded <= max) return rounded;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number.parseInt(value.trim(), 10);
    if (Number.isFinite(parsed) && parsed >= min && parsed <= max) return parsed;
  }
  return undefined;
}

function mapAirlockErrorToResponse(err: unknown): Response {
  if (err instanceof OpsUnauthorizedError) {
    return opsJsonResponse(
      { ok: false, error: "unauthorized", message: err.message },
      401,
    );
  }
  if (err instanceof OpsForbiddenError) {
    return opsJsonResponse(
      { ok: false, error: "forbidden", message: err.message },
      403,
    );
  }
  if (err instanceof OpsRateLimitError) {
    return opsJsonResponse(
      { ok: false, error: "rate_limited", message: err.message },
      429,
      { "Retry-After": String(err.retryAfterSec) },
    );
  }
  if (err instanceof ZeroPiiAirlockBreachError) {
    return opsJsonResponse(
      {
        ok: false,
        error: "zero_pii_airlock_breach",
        message: "Zero-PII Airlock により個人情報を含む送信を遮断しました。",
        pattern: err.pattern ?? null,
        denylistMatches: err.denylistMatches,
      },
      400,
    );
  }
  if (err instanceof Phase4ValidationError) {
    return opsJsonResponse(
      { ok: false, error: "validation_error", message: err.message },
      400,
    );
  }

  console.error("[api/ops/airlock] unexpected error:", err);
  return opsJsonResponse(
    {
      ok: false,
      error: "internal_error",
      message: "Airlock 処理中に予期しないエラーが発生しました。",
    },
    500,
  );
}

export async function POST(request: Request): Promise<Response> {
  try {
    const session = authorizeInternalOpsRequest(request, false, {
      rateLimitKey: "phase4-ops-airlock-post",
    });

    const bodyResult = await readLimitedJsonBody(request, MAX_BFF_BODY_BYTES);
    if (!bodyResult.ok) {
      return opsJsonResponse(
        {
          ok: false,
          error: bodyResult.error,
          message: bodyResult.message,
        },
        bodyResult.status,
      );
    }

    if (!isPlainRecord(bodyResult.data)) {
      return opsJsonResponse(
        {
          ok: false,
          error: "invalid_request",
          message: "JSONオブジェクト形式で送信してください。",
        },
        400,
      );
    }

    const body = bodyResult.data;
    const storeState = getZone1OpsStoreState();

    // Red-Team Adversarial Self-Test Mode (6 synthetic PII probes, ZERO MCP upstream calls)
    if (body.mode === "selftest") {
      const selftest = runAirlockRedTeamSelfTest(storeState);
      const responseBody: OpsAirlockSelfTestResponse = {
        ok: true,
        mode: "selftest",
        role: session.operatorRole,
        selftest,
      };
      return opsJsonResponse(responseBody, 200);
    }

    const rawTool =
      typeof body.tool === "string"
        ? body.tool.trim()
        : typeof body.targetTool === "string"
          ? body.targetTool.trim()
          : "";

    const toolKey = TOOL_KEY_MAP[rawTool];
    if (!toolKey) {
      return opsJsonResponse(
        {
          ok: false,
          error: "invalid_tool",
          message:
            "`tool` には `relay`, `branch`, `leadtime`, `decision_brief` のいずれかを指定してください。",
        },
        400,
      );
    }

    const prefecture = parseOptionalString(body.prefecture, 32);
    const municipality = parseOptionalString(body.municipality, 64);
    const industry = parseOptionalString(body.industry, 40);
    const dealId = parseOptionalString(body.dealId, 64);
    const requestedCount = parseOptionalPositiveInt(body.requestedCount, 1, 200);
    const topN = parseOptionalPositiveInt(body.topN, 1, 47);
    const minScore =
      typeof body.minScore === "number" && Number.isFinite(body.minScore)
        ? Math.max(0, Math.min(100, body.minScore))
        : undefined;
    const dailyHousingSupportFixedYen =
      typeof body.dailyHousingSupportFixedYen === "number" &&
      Number.isFinite(body.dailyHousingSupportFixedYen)
        ? Math.max(0, Math.min(10_000, Math.round(body.dailyHousingSupportFixedYen)))
        : undefined;

    let targetStartDate: string | undefined;
    if (body.targetStartDate !== undefined && body.targetStartDate !== null) {
      if (
        typeof body.targetStartDate !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(body.targetStartDate.trim())
      ) {
        return opsJsonResponse(
          {
            ok: false,
            error: "validation_error",
            message: "`targetStartDate` は YYYY-MM-DD 形式で指定してください。",
          },
          400,
        );
      }
      targetStartDate = body.targetStartDate.trim();
    }

    const track =
      body.track === "all" ||
      body.track === "lombok_lpk" ||
      body.track === "domestic_transfer" ||
      body.track === "internal_relay"
        ? body.track
        : undefined;

    const entryJapaneseLevel =
      body.entryJapaneseLevel === "none" ||
      body.entryJapaneseLevel === "N5" ||
      body.entryJapaneseLevel === "N4_JFT_passed"
        ? body.entryJapaneseLevel
        : undefined;

    const asatPassed = typeof body.asatPassed === "boolean" ? body.asatPassed : undefined;

    let airlockBuild: AirlockBuildResult;
    switch (toolKey) {
      case "relay":
        airlockBuild = aggregateZeroStandbyRelayPayload(storeState, {
          operatorRole: session.operatorRole,
          dailyHousingSupportFixedYen,
        });
        break;
      case "branch":
        airlockBuild = aggregateBranchCandidatesPayload(storeState, {
          operatorRole: session.operatorRole,
          industry,
          topN,
          minScore,
          municipality,
        });
        break;
      case "leadtime":
        airlockBuild = aggregateLpkLeadtimePayload(storeState, {
          operatorRole: session.operatorRole,
          prefecture,
          targetStartDate,
          requestedCount,
          dealId,
          track,
          entryJapaneseLevel,
          asatPassed,
        });
        break;
      case "decision_brief":
        airlockBuild = aggregateDecisionBriefPayload(storeState, {
          operatorRole: session.operatorRole,
          prefecture,
          industry,
        });
        break;
    }

    const surfaceId = SURFACE_ID_BY_KEY[toolKey];
    // STRICT ZERO-PII AIRLOCK: Forward ONLY `airlockBuild.arguments` (validated sanitizedArgs)
    const upstream = await fetchUpstreamSurface({
      toolName: airlockBuild.toolName,
      arguments: airlockBuild.arguments,
      surfaceId,
    });

    const surface: A2uiWireMessage[] =
      upstream.status === 200 && Array.isArray(upstream.data)
        ? (upstream.data as A2uiWireMessage[])
        : [];

    const responseBody: OpsAirlockToolResponse = {
      ok: true,
      role: session.operatorRole,
      toolKey,
      toolName: airlockBuild.toolName,
      surfaceId,
      surface,
      auditReceipt: airlockBuild.auditReceipt,
      auditLog: getAirlockAuditLog(20),
      upstreamMode: upstream.upstreamMode,
    };

    return opsJsonResponse(responseBody, 200, {
      "X-Workforce-Upstream-Mode": upstream.upstreamMode,
    });
  } catch (err) {
    return mapAirlockErrorToResponse(err);
  }
}
