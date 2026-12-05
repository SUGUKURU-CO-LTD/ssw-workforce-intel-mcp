/**
 * Zone 1 Client Onboarding Portal (Steps 1–6) & Active Dispatch Ops Route
 * (`GET /api/portal/[token]` & `PATCH /api/portal/[token]`).
 *
 * Architectural & Statutory Guarantees:
 * - Zone 1 isolation: Company details, corporate numbers, supervisors, documents,
 *   IP audit stamps, and electronic signatures stay strictly inside Zone 1.
 * - Zero-PII Airlock: The optional `leadtimeSurface` (`intel_plan_recruitment_leadtime`)
 *   is fetched EXCLUSIVELY through `buildAnonymousPortalLeadtimeArgs()`, passing ONLY
 *   prefecture, headcount, and targetStartDate (validated by `containsPiiInValue`).
 * - Step 4 extracts the client IP (`x-forwarded-for` / `x-real-ip` / `"127.0.0.1"`)
 *   and stamps `explanation_confirmed_at` + `explanation_ip_address` (労働者派遣法第36条).
 * - Step 5 saves `company_attendance_rules` and executes `"1日8時間超"` vs `"週40時間超"`
 *   comparison + timecard-vs-report billing drift detection (Data Dict §2.8 & §6.4).
 * - Step 6 records electronic signature, sets `company.portal_completed = true`,
 *   `deals.portal_progress = 100`, and transitions `deals.stage` -> `"preparation"`.
 */

import {
  ZeroPiiViolationError,
  type A2uiWireMessage,
} from "@sugukuru/workforce-a2ui-core";
import { fetchUpstreamSurface, type UpstreamMode } from "@/lib/mcp-upstream";
import {
  addCalendarDays,
  buildAnonymousPortalLeadtimeArgs,
  getPhase3Store,
  MinWageViolationError,
  Phase3NotFoundError,
  Phase3ValidationError,
  type AnonymousPortalLeadtimeArgs,
  type ComplianceCalendarEvaluation,
  type FilingDeadlineEvaluation,
  type PatrolVisitInput,
  type PatrolVisitRecord,
  type PortalBundle,
  type PortalStepNumber,
  type VisaCaseStep,
} from "@/lib/phase3";

export const dynamic = "force-dynamic";

export interface PortalLeadtimeSurfacePayload {
  surfaceId: string;
  toolName: "intel_plan_recruitment_leadtime";
  upstreamMode: UpstreamMode;
  anonymousArgs: AnonymousPortalLeadtimeArgs;
  messages: A2uiWireMessage[];
}

export interface PortalComplianceCalendarResponse extends ComplianceCalendarEvaluation {
  patrolVisits: PatrolVisitRecord[];
  dispatchChangeFilings: FilingDeadlineEvaluation[];
}

export interface PortalApiResponse extends Omit<PortalBundle, "complianceCalendar"> {
  complianceCalendar: PortalComplianceCalendarResponse;
  leadtimeSurface: PortalLeadtimeSurfacePayload | null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function jsonResponse(
  payload: unknown,
  status: number,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...(extraHeaders ?? {}),
    },
  });
}

function extractClientIp(request: Request): string {
  const xff = request.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff
      .split(",")
      .map((s) => s.trim())
      .find((s) => s.length > 0);
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "127.0.0.1";
}

function resolveDefaultTargetStartDate(bundle: PortalBundle): string {
  // Derive a clean anonymous YYYY-MM-DD arrival target (~180 days out) without exposing any PII
  const baseDate = bundle.complianceCalendar.asOfDate;
  if (/^\d{4}-\d{2}-\d{2}$/.test(baseDate)) {
    return addCalendarDays(baseDate, 180);
  }
  return "2027-09-01";
}

async function fetchAnonymousLeadtimeSurface(
  bundle: PortalBundle,
): Promise<PortalLeadtimeSurfacePayload | null> {
  try {
    // STRICT ZERO-PII AIRLOCK: ONLY prefecture, headcount, targetStartDate, track="all"
    const anonymousArgs = buildAnonymousPortalLeadtimeArgs({
      prefecture: bundle.company.region || "熊本県",
      requestedCount: bundle.deal.requested_count,
      targetStartDate: resolveDefaultTargetStartDate(bundle),
    });

    const surfaceId = "portal-leadtime-surface";
    const upstream = await fetchUpstreamSurface({
      toolName: "intel_plan_recruitment_leadtime",
      arguments: {
        prefecture: anonymousArgs.prefecture,
        requestedCount: anonymousArgs.requestedCount,
        targetStartDate: anonymousArgs.targetStartDate,
        track: anonymousArgs.track,
      },
      surfaceId,
    });

    if (upstream.status === 200 && Array.isArray(upstream.data)) {
      return {
        surfaceId,
        toolName: "intel_plan_recruitment_leadtime",
        upstreamMode: upstream.upstreamMode,
        anonymousArgs,
        messages: upstream.data as A2uiWireMessage[],
      };
    }
    return null;
  } catch {
    return null;
  }
}

function buildPortalApiResponse(
  bundle: PortalBundle,
  leadtimeSurface: PortalLeadtimeSurfacePayload | null = null,
): PortalApiResponse {
  return {
    session: bundle.session,
    company: bundle.company,
    deal: bundle.deal,
    sites: bundle.sites,
    attendanceRule: bundle.attendanceRule,
    patrolVisits: bundle.patrolVisits,
    filings: bundle.filings,
    threeDocsPreview: bundle.threeDocsPreview,
    overtimeSimulation: bundle.overtimeSimulation,
    complianceCalendar: {
      ...bundle.complianceCalendar,
      patrolVisits: bundle.patrolVisits,
      dispatchChangeFilings: bundle.complianceCalendar.filingEvaluations,
    },
    leadtimeSurface,
    persistenceMode: bundle.persistenceMode,
  };
}

function mapDomainErrorToResponse(err: unknown): Response {
  if (err instanceof Phase3NotFoundError) {
    return jsonResponse({ error: "not_found", message: err.message }, 404);
  }
  if (err instanceof MinWageViolationError) {
    return jsonResponse(
      {
        error: "min_wage_violation",
        message: err.message,
        prefecture: err.prefecture,
        hourlyRateYen: err.hourlyRateYen,
        minWage2026Yen: err.minWage2026Yen,
        shortfallYen: err.shortfallYen,
      },
      422,
    );
  }
  if (err instanceof Phase3ValidationError) {
    return jsonResponse({ error: "validation_error", message: err.message }, 400);
  }
  if (err instanceof ZeroPiiViolationError) {
    return jsonResponse(
      {
        error: "PII detected in input",
        message: err.message,
        pattern: err.pattern,
      },
      400,
    );
  }
  const message =
    err instanceof Error ? err.message : "ポータル処理中に予期しないエラーが発生しました。";
  return jsonResponse({ error: "internal_error", message }, 500);
}

export async function GET(
  request: Request,
  context: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token: rawToken } = await context.params;
  let token = rawToken ?? "";
  try {
    token = decodeURIComponent(token);
  } catch {
    // Keep raw token if malformed percent-encoding
  }

  const bundle = await getPhase3Store().getPortalBundle(token);
  if (!bundle) {
    return jsonResponse(
      {
        error: "not_found",
        message: "指定された導入ポータルが見つからないか、有効期限が切れています。",
      },
      404,
    );
  }

  let includeLeadtime = true;
  try {
    const url = new URL(request.url);
    if (url.searchParams.get("includeLeadtime") === "false") {
      includeLeadtime = false;
    }
  } catch {
    // Ignore invalid URL in synthetic Request tests
  }

  const leadtimeSurface = includeLeadtime
    ? await fetchAnonymousLeadtimeSurface(bundle)
    : null;

  const extraHeaders: Record<string, string> = {};
  if (leadtimeSurface) {
    extraHeaders["X-Workforce-Upstream-Mode"] = leadtimeSurface.upstreamMode;
  }

  return jsonResponse(buildPortalApiResponse(bundle, leadtimeSurface), 200, extraHeaders);
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token: rawToken } = await context.params;
  let token = rawToken ?? "";
  try {
    token = decodeURIComponent(token);
  } catch {
    // Keep raw token if malformed percent-encoding
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse(
      { error: "invalid_json", message: "リクエストボディは有効なJSONである必要があります。" },
      400,
    );
  }

  if (!isPlainRecord(body)) {
    return jsonResponse(
      { error: "invalid_request", message: "JSONオブジェクト形式で送信してください。" },
      400,
    );
  }

  const store = getPhase3Store();
  const clientIp = extractClientIp(request);

  try {
    // Post-onboarding Active Dispatch Ops Action 1: Monthly Patrol Visit (`月1回巡回訪問`)
    if (body.action === "log_patrol_visit") {
      const rawVisit = isPlainRecord(body.visit)
        ? body.visit
        : isPlainRecord(body.payload)
          ? body.payload
          : body;

      const visitInput: PatrolVisitInput = {
        visit_date: String(rawVisit.visit_date ?? ""),
        inspector_name: String(rawVisit.inspector_name ?? ""),
        status:
          rawVisit.status === "completed" ||
          rawVisit.status === "scheduled" ||
          rawVisit.status === "overdue"
            ? rawVisit.status
            : "completed",
        summary: String(rawVisit.summary ?? ""),
        ...(typeof rawVisit.next_visit_due === "string" && rawVisit.next_visit_due.trim()
          ? { next_visit_due: rawVisit.next_visit_due.trim() }
          : {}),
      };

      const updated = await store.addPatrolVisit(token, visitInput);
      return jsonResponse(buildPortalApiResponse(updated, null), 200);
    }

    // Post-onboarding Active Dispatch Ops Action 2: Advance Visa Filing (`dispatch_change` / `renewal`)
    if (body.action === "update_filing_step") {
      const rawFiling = isPlainRecord(body.payload) ? body.payload : body;
      const filingId =
        typeof rawFiling.filingId === "string"
          ? rawFiling.filingId.trim()
          : typeof rawFiling.filing_id === "string"
            ? rawFiling.filing_id.trim()
            : "";
      const nextStep =
        typeof rawFiling.step === "string"
          ? rawFiling.step.trim()
          : typeof rawFiling.nextStep === "string"
            ? rawFiling.nextStep.trim()
            : "";
      const note =
        typeof rawFiling.note === "string" ? rawFiling.note.trim() : undefined;

      if (!filingId || !nextStep) {
        return jsonResponse(
          {
            error: "validation_error",
            message: "`filingId` と `step` は必須です。",
          },
          400,
        );
      }

      const updated = await store.updateFilingStep(
        token,
        filingId,
        nextStep as VisaCaseStep,
        note,
      );
      return jsonResponse(buildPortalApiResponse(updated, null), 200);
    }

    // Onboarding Steps 1–6
    const rawStep = body.step;
    if (
      typeof rawStep === "number" &&
      Number.isInteger(rawStep) &&
      rawStep >= 1 &&
      rawStep <= 6
    ) {
      const nested = isPlainRecord(body.payload)
        ? body.payload
        : isPlainRecord(body.data)
          ? body.data
          : {};

      const mergedPayload: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(body)) {
        if (k === "step" || k === "payload" || k === "data" || k === "includeLeadtime") {
          continue;
        }
        mergedPayload[k] = v;
      }
      for (const [k, v] of Object.entries(nested)) {
        mergedPayload[k] = v;
      }

      const updated = await store.updatePortalStep(
        token,
        rawStep as PortalStepNumber,
        mergedPayload,
        clientIp,
      );

      // Keep PATCH strictly Zone 1 unless caller explicitly requests refreshing the anonymous leadtime surface
      const leadtimeSurface =
        body.includeLeadtime === true
          ? await fetchAnonymousLeadtimeSurface(updated)
          : null;

      return jsonResponse(buildPortalApiResponse(updated, leadtimeSurface), 200);
    }

    return jsonResponse(
      {
        error: "invalid_action",
        message:
          "`step` (1–6) または `action` (`log_patrol_visit` | `update_filing_step`) を指定してください。",
      },
      400,
    );
  } catch (err) {
    return mapDomainErrorToResponse(err);
  }
}
