/**
 * Phase 4 Surface D Internal Ops Cockpit API (`GET` & `POST /api/ops/cockpit`).
 *
 * Architectural & Security Guarantees:
 * - `GET`: Authorizes internal operator (`authorizeInternalOpsRequest(req, false)`),
 *   enforces per-IP rate limiting, loads UI-safe Zone 1 summary (all residence cards
 *   & passports masked), runs default Zero-PII Airlock aggregation
 *   (`intel_optimize_dispatch_relay`), forwards ONLY `sanitizedArgs` to Zone 2
 *   (`fetchUpstreamSurface`), and returns `Cache-Control: no-store, private` +
 *   `X-Content-Type-Options: nosniff`.
 * - `POST`: Authorizes write role (`authorizeInternalOpsRequest(req, true)` -> `403`
 *   for `readonly_viewer`), enforces bounded `32 KB` JSON body (`413`), and executes
 *   strictly Zone 1 mutations (`advance_visa_step`, `assign_standby_relay`) with
 *   ZERO Zone 2 MCP calls!
 */

import type { A2uiWireMessage } from "@sugukuru/workforce-a2ui-core";
import { fetchUpstreamSurface, type UpstreamMode } from "@/lib/mcp-upstream";
import { MAX_BFF_BODY_BYTES, readLimitedJsonBody } from "@/lib/rate-limiter";
import {
  advanceVisaCaseStep,
  AdvanceVisaStepRequestSchema,
  aggregateZeroStandbyRelayPayload,
  assignStandbyStaffToRelayCohort,
  authorizeInternalOpsRequest,
  getAirlockAuditLog,
  getZone1OpsDashboardSnapshot,
  getZone1OpsStoreState,
  OPS_NO_STORE_HEADERS,
  OpsForbiddenError,
  OpsRateLimitError,
  OpsUnauthorizedError,
  Phase4ConflictError,
  Phase4NotFoundError,
  Phase4ValidationError,
  ReassignStandbyRequestSchema,
  ZeroPiiAirlockBreachError,
  type AirlockAuditEntry,
  type AirlockTargetTool,
  type EffectiveStandbySummary,
  type OpsRole,
  type VisaRadarSummary,
  type Zone1OpenDealDemand,
  type Zone1OpsDashboardSnapshot,
  type Zone1StaffUiView,
} from "@/lib/phase4";

export const dynamic = "force-dynamic";

const OPS_SSOT_BANNER =
  "Zone 1 (Supabase SSOT — Slack List 直接編集禁止・個人情報Zone 2送信遮断)";

export interface OpsCockpitZone1Payload {
  todayJst: string;
  generatedAtJst: string;
  staff: Zone1StaffUiView[];
  effectiveStandby: EffectiveStandbySummary;
  visaRadar: VisaRadarSummary;
  openDeals: Zone1OpenDealDemand[];
  auditLog: AirlockAuditEntry[];
}

export interface OpsCockpitGetResponse {
  ok: true;
  role: OpsRole;
  authMode: "bearer_token" | "demo_header";
  ssotBanner: string;
  zone1: OpsCockpitZone1Payload;
  airlockReceipt: AirlockAuditEntry;
  initialSurface: A2uiWireMessage[];
  surfaceId: string;
  toolName: AirlockTargetTool;
  upstreamMode: UpstreamMode;
}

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

function buildZone1Payload(snapshot: Zone1OpsDashboardSnapshot): OpsCockpitZone1Payload {
  return {
    todayJst: snapshot.todayJst,
    generatedAtJst: snapshot.generatedAtJst,
    staff: snapshot.staff,
    effectiveStandby: snapshot.standby,
    visaRadar: snapshot.visaRadar,
    openDeals: snapshot.openDeals,
    auditLog: getAirlockAuditLog(20),
  };
}

function mapOpsErrorToResponse(err: unknown): Response {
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
  if (err instanceof Phase4NotFoundError) {
    return opsJsonResponse(
      { ok: false, error: "not_found", message: err.message },
      404,
    );
  }
  if (err instanceof Phase4ConflictError) {
    return opsJsonResponse(
      { ok: false, error: "conflict", message: err.message },
      409,
    );
  }
  if (err instanceof Phase4ValidationError) {
    return opsJsonResponse(
      { ok: false, error: "validation_error", message: err.message },
      400,
    );
  }
  if (err instanceof ZeroPiiAirlockBreachError) {
    return opsJsonResponse(
      {
        ok: false,
        error: "zero_pii_airlock_breach",
        message: "Zero-PII Airlock により外部送信を遮断しました。",
        pattern: err.pattern ?? null,
        denylistMatches: err.denylistMatches,
      },
      400,
    );
  }

  console.error("[api/ops/cockpit] unexpected error:", err);
  return opsJsonResponse(
    {
      ok: false,
      error: "internal_error",
      message: "社内オペレーションコックピットの処理中に予期しないエラーが発生しました。",
    },
    500,
  );
}

export async function GET(request: Request): Promise<Response> {
  try {
    const session = authorizeInternalOpsRequest(request, false, {
      rateLimitKey: "phase4-ops-cockpit-get",
    });

    const storeState = getZone1OpsStoreState();
    const snapshot = getZone1OpsDashboardSnapshot();

    // STRICT ZERO-PII AIRLOCK: ONLY sanitized anonymous aggregate args leave Zone 1
    const airlockBuild = aggregateZeroStandbyRelayPayload(storeState, {
      operatorRole: session.operatorRole,
    });

    const surfaceId = "ops-cockpit-relay";
    const upstream = await fetchUpstreamSurface({
      toolName: airlockBuild.toolName,
      arguments: airlockBuild.arguments,
      surfaceId,
    });

    const initialSurface: A2uiWireMessage[] =
      upstream.status === 200 && Array.isArray(upstream.data)
        ? (upstream.data as A2uiWireMessage[])
        : [];

    const responseBody: OpsCockpitGetResponse = {
      ok: true,
      role: session.operatorRole,
      authMode: session.authMode,
      ssotBanner: OPS_SSOT_BANNER,
      zone1: buildZone1Payload(snapshot),
      airlockReceipt: airlockBuild.auditReceipt,
      initialSurface,
      surfaceId,
      toolName: airlockBuild.toolName,
      upstreamMode: upstream.upstreamMode,
    };

    return opsJsonResponse(responseBody, 200, {
      "X-Workforce-Upstream-Mode": upstream.upstreamMode,
    });
  } catch (err) {
    return mapOpsErrorToResponse(err);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const session = authorizeInternalOpsRequest(request, true, {
      rateLimitKey: "phase4-ops-cockpit-post",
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
    const action = typeof body.action === "string" ? body.action.trim() : "";

    // Action 1: Monotonic forward-only Zone 1 visa step progression (ZERO MCP calls)
    if (action === "advance_visa_step") {
      const caseId =
        typeof body.caseId === "string"
          ? body.caseId.trim()
          : typeof body.case_id === "string"
            ? body.case_id.trim()
            : "";

      if (!caseId) {
        return opsJsonResponse(
          {
            ok: false,
            error: "validation_error",
            message: "`caseId` は必須です。",
          },
          400,
        );
      }

      const parsed = AdvanceVisaStepRequestSchema.safeParse({
        nextStep: body.nextStep,
        note: typeof body.note === "string" ? body.note : undefined,
      });

      if (!parsed.success) {
        return opsJsonResponse(
          {
            ok: false,
            error: "validation_error",
            message: "`nextStep` の指定が不正です。",
          },
          400,
        );
      }

      const result = advanceVisaCaseStep(
        caseId,
        parsed.data.nextStep,
        parsed.data.note,
        session.operatorRole,
      );

      const snapshot = getZone1OpsDashboardSnapshot();
      return opsJsonResponse(
        {
          ok: true,
          action: "advance_visa_step",
          role: session.operatorRole,
          result,
          zone1: buildZone1Payload(snapshot),
        },
        200,
      );
    }

    // Action 2: Reassign effective-standby staff into relay cohort + auto-create dispatch_change (+14d) (ZERO MCP calls)
    if (action === "assign_standby_relay") {
      const staffId =
        typeof body.staffId === "string"
          ? body.staffId.trim()
          : typeof body.staff_id === "string"
            ? body.staff_id.trim()
            : "";

      if (!staffId) {
        return opsJsonResponse(
          {
            ok: false,
            error: "validation_error",
            message: "`staffId` は必須です。",
          },
          400,
        );
      }

      const parsed = ReassignStandbyRequestSchema.safeParse({
        targetPrefecture: body.targetPrefecture,
        targetCompany: body.targetCompany,
        targetMunicipality:
          typeof body.targetMunicipality === "string" ? body.targetMunicipality : undefined,
        cropTypes: Array.isArray(body.cropTypes) ? body.cropTypes : undefined,
        transferDate: typeof body.transferDate === "string" ? body.transferDate : undefined,
        assignmentEndDate:
          body.assignmentEndDate === null || typeof body.assignmentEndDate === "string"
            ? body.assignmentEndDate
            : undefined,
      });

      if (!parsed.success) {
        return opsJsonResponse(
          {
            ok: false,
            error: "validation_error",
            message: "`targetPrefecture` と `targetCompany` を正しく指定してください。",
          },
          400,
        );
      }

      const result = assignStandbyStaffToRelayCohort(
        staffId,
        parsed.data.targetPrefecture,
        parsed.data.targetCompany,
        session.operatorRole,
        {
          targetMunicipality: parsed.data.targetMunicipality,
          cropTypes: parsed.data.cropTypes,
          transferDate: parsed.data.transferDate,
          assignmentEndDate: parsed.data.assignmentEndDate,
        },
      );

      const snapshot = getZone1OpsDashboardSnapshot();
      return opsJsonResponse(
        {
          ok: true,
          action: "assign_standby_relay",
          role: session.operatorRole,
          result,
          zone1: buildZone1Payload(snapshot),
        },
        200,
      );
    }

    return opsJsonResponse(
      {
        ok: false,
        error: "invalid_action",
        message:
          "`action` には `advance_visa_step` または `assign_standby_relay` を指定してください。",
      },
      400,
    );
  } catch (err) {
    return mapOpsErrorToResponse(err);
  }
}
