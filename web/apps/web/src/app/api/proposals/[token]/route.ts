/**
 * Surface B: B2B Live Proposal Room API (`GET` & `PATCH /api/proposals/[token]`).
 *
 * Strict Zone 1 / Zone 2 Airlock:
 * - Zone 1 (`getPhase3Store()`) stores company name, corporate number, representative,
 *   deal metadata, and commercial terms.
 * - Zone 2 (`fetchUpstreamSurface` / `forwardUpstreamAction`) ONLY receives anonymous
 *   aggregated inputs produced by `buildAnonymousIntelArgs(proposal)` (prefecture,
 *   municipality, cropTypes, requestedCount, hourlyRateYen, targetNetMarginRate,
 *   expectedAnnualStandbyDays, targetStartDate).
 * - ZERO company, contact, or personal PII is ever transmitted to MCP / A2UI upstream.
 */

import {
  type A2uiWireMessage,
  ZeroPiiViolationError,
} from "@sugukuru/workforce-a2ui-core";
import { NextResponse } from "next/server";
import {
  fetchUpstreamSurface,
  forwardUpstreamAction,
  type UpstreamMode,
} from "@/lib/mcp-upstream";
import {
  type AnonymousIntelArgs,
  buildAnonymousIntelArgs,
  extractMetricsFromEconomics,
  getPhase3Store,
  Phase3ConflictError,
  Phase3NotFoundError,
  Phase3ValidationError,
  ProposalTermsPatchSchema,
  safeDecodeToken,
} from "@/lib/phase3";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PROPOSAL_SURFACE_IDS = {
  pitchPack: "proposal-pitch-pack-surface",
  economics: "proposal-economics-surface",
  leadtime: "proposal-leadtime-surface",
} as const;

function proposalJson(
  payload: unknown,
  status: number,
  extraHeaders?: Record<string, string>,
): Response {
  return NextResponse.json(payload, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...(extraHeaders ?? {}),
    },
  });
}

function asA2uiMessages(data: unknown): A2uiWireMessage[] {
  return Array.isArray(data) ? (data as A2uiWireMessage[]) : [];
}

/**
 * Builds strict schema-compliant, Zero-PII arguments for each of the 3 Proposal Room MCP tools.
 * Every field originates solely from `buildAnonymousIntelArgs(proposal)`.
 */
function buildProposalToolArguments(anon: AnonymousIntelArgs): {
  pitchPackArgs: Record<string, unknown>;
  economicsArgs: Record<string, unknown>;
  leadtimeArgs: Record<string, unknown>;
} {
  const safeCropTypes = anon.cropTypes.length > 0 ? anon.cropTypes : ["施設園芸"];
  const targetStartMonth = anon.targetStartDate.slice(0, 7);

  const pitchPackArgs: Record<string, unknown> = {
    prefecture: anon.prefecture,
    ...(anon.municipality ? { municipality: anon.municipality } : {}),
    cropTypes: safeCropTypes,
    requestedCount: anon.requestedCount,
    targetStartMonth,
    audience: "agri_corp",
  };

  const economicsArgs: Record<string, unknown> = {
    prefecture: anon.prefecture,
    ...(anon.municipality ? { municipality: anon.municipality } : {}),
    cropTypes: safeCropTypes,
    hourlyRateYen: anon.hourlyRateYen,
    targetNetMarginRate: anon.targetNetMarginRate,
    expectedAnnualStandbyDays: anon.expectedAnnualStandbyDays,
    farmerAlternativeCostMonthlyYen: 360000,
    expectedAvoidedCropLossYenMonthly: 120000,
  };

  const leadtimeArgs: Record<string, unknown> = {
    prefecture: anon.prefecture,
    requestedCount: anon.requestedCount,
    targetStartDate: anon.targetStartDate,
    track: "all",
  };

  return { pitchPackArgs, economicsArgs, leadtimeArgs };
}

function resolveUpstreamMode(modes: UpstreamMode[]): UpstreamMode {
  return modes.every((m) => m === "remote") ? "remote" : "embedded";
}

export async function GET(
  _req: Request,
  context: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token: rawToken } = await context.params;
  const token = safeDecodeToken(rawToken);
  const store = getPhase3Store();

  try {
    const bundle = await store.getProposalBundle(token);

    if (!bundle) {
      return proposalJson(
        {
          error: "NOT_FOUND",
          message: `提案ルーム「${token}」が見つかりません。`,
        },
        404,
      );
    }

    let anonArgs: AnonymousIntelArgs;
    try {
      anonArgs = buildAnonymousIntelArgs(bundle.proposal);
    } catch (err) {
      if (err instanceof ZeroPiiViolationError) {
        return proposalJson(
          {
            error: "PII detected in input",
            message: err.message,
            pattern: err.pattern,
          },
          400,
        );
      }
      throw err;
    }

    const { pitchPackArgs, economicsArgs, leadtimeArgs } = buildProposalToolArguments(anonArgs);

    const [pitchPackRes, economicsRes, leadtimeRes] = await Promise.all([
      fetchUpstreamSurface({
        toolName: "intel_generate_sales_pitch_pack",
        arguments: pitchPackArgs,
        surfaceId: PROPOSAL_SURFACE_IDS.pitchPack,
      }),
      fetchUpstreamSurface({
        toolName: "intel_simulate_dispatch_unit_economics",
        arguments: economicsArgs,
        surfaceId: PROPOSAL_SURFACE_IDS.economics,
      }),
      fetchUpstreamSurface({
        toolName: "intel_plan_recruitment_leadtime",
        arguments: leadtimeArgs,
        surfaceId: PROPOSAL_SURFACE_IDS.leadtime,
      }),
    ]);

    const pitchPackMessages = asA2uiMessages(pitchPackRes.data);
    const economicsMessages = asA2uiMessages(economicsRes.data);
    const leadtimeMessages = asA2uiMessages(leadtimeRes.data);

    const upstreamMode = resolveUpstreamMode([
      pitchPackRes.upstreamMode,
      economicsRes.upstreamMode,
      leadtimeRes.upstreamMode,
    ]);

    const economicsMetrics = extractMetricsFromEconomics(
      economicsMessages,
      bundle.proposal.requested_count,
      bundle.proposal.billing_rate_yen,
    );

    return proposalJson(
      {
        proposal: bundle.proposal,
        company: bundle.company,
        deal: bundle.deal,
        minWage2026Yen: bundle.minWage2026Yen,
        minWageEvaluation: bundle.minWageEvaluation,
        persistenceMode: bundle.persistenceMode,
        economicsMetrics,
        surfaces: {
          pitchPack: pitchPackMessages,
          economics: economicsMessages,
          leadtime: leadtimeMessages,
        },
        upstreamMode,
      },
      200,
      {
        "X-Workforce-Upstream-Mode": upstreamMode,
      },
    );
  } catch (err) {
    if (err instanceof Phase3ValidationError) {
      return proposalJson({ error: err.code, message: err.message }, err.httpStatus);
    }
    if (err instanceof Phase3NotFoundError) {
      return proposalJson({ error: err.code, message: err.message }, err.httpStatus);
    }
    if (err instanceof Phase3ConflictError) {
      return proposalJson({ error: err.code, message: err.message }, err.httpStatus);
    }
    console.error("[api/proposals GET] unexpected error:", err);
    return proposalJson(
      {
        error: "INTERNAL_ERROR",
        message: "提案ルームの取得中にエラーが発生しました。",
      },
      500,
    );
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ token: string }> },
): Promise<Response> {
  const startedAt = performance.now();
  const { token: rawToken } = await context.params;
  const token = safeDecodeToken(rawToken);

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return proposalJson(
      {
        error: "INVALID_JSON",
        message: "リクエストボディは有効なJSONである必要があります。",
      },
      400,
    );
  }

  const parsedPatch = ProposalTermsPatchSchema.safeParse(rawBody);
  if (!parsedPatch.success) {
    return proposalJson(
      {
        error: "VALIDATION_ERROR",
        message: parsedPatch.error.issues
          .map((i) => `${i.path.join(".")}: ${i.message}`)
          .join("; "),
      },
      400,
    );
  }

  const store = getPhase3Store();
  try {
    let updatedBundle = await store.updateProposalTerms(token, parsedPatch.data);

    const anonArgs = buildAnonymousIntelArgs(updatedBundle.proposal);
    const { economicsArgs, leadtimeArgs } = buildProposalToolArguments(anonArgs);

    // Fast-path A2UI v1.0 incremental `updateDataModel` patch (<50ms)
    const economicsActionRes = await forwardUpstreamAction({
      version: "1.0",
      action: {
        name: "recalculate_economics",
        surfaceId: PROPOSAL_SURFACE_IDS.economics,
        sourceComponentId: "proposal-room-controls",
        context: economicsArgs,
      },
    });

    let economicsMessages = asA2uiMessages(economicsActionRes.data);
    let upstreamMode: UpstreamMode = economicsActionRes.upstreamMode;

    if (economicsActionRes.status !== 200 || economicsMessages.length === 0) {
      const fallbackSurface = await fetchUpstreamSurface({
        toolName: "intel_simulate_dispatch_unit_economics",
        arguments: economicsArgs,
        surfaceId: PROPOSAL_SURFACE_IDS.economics,
      });
      economicsMessages = asA2uiMessages(fallbackSurface.data);
      upstreamMode = fallbackSurface.upstreamMode;
    }

    // If targetStartDate or requestedCount changed, also patch the leadtime surface in-place
    let leadtimeMessages: A2uiWireMessage[] | undefined;
    if (
      parsedPatch.data.targetStartDate !== undefined ||
      parsedPatch.data.requestedCount !== undefined
    ) {
      const leadtimeActionRes = await forwardUpstreamAction({
        version: "1.0",
        action: {
          name: "plan_leadtime",
          surfaceId: PROPOSAL_SURFACE_IDS.leadtime,
          sourceComponentId: "proposal-room-controls",
          context: leadtimeArgs,
        },
      });
      if (leadtimeActionRes.status === 200) {
        leadtimeMessages = asA2uiMessages(leadtimeActionRes.data);
      }
    }

    const economicsMetrics = extractMetricsFromEconomics(
      economicsMessages,
      updatedBundle.proposal.requested_count,
      updatedBundle.proposal.billing_rate_yen,
    );

    // Sync recommended billing rate B* back into proposal/deal if caller did not pin manual billingRateYen
    if (
      parsedPatch.data.billingRateYen === undefined &&
      economicsMetrics.recommendedBillingRateYen !== null &&
      economicsMetrics.recommendedBillingRateYen !== updatedBundle.proposal.billing_rate_yen
    ) {
      updatedBundle = await store.updateProposalTerms(token, {
        billingRateYen: economicsMetrics.recommendedBillingRateYen,
      });
    }

    const elapsedMs = Math.round(performance.now() - startedAt);

    return proposalJson(
      {
        proposal: updatedBundle.proposal,
        company: updatedBundle.company,
        deal: updatedBundle.deal,
        minWage2026Yen: updatedBundle.minWage2026Yen,
        minWageEvaluation: updatedBundle.minWageEvaluation,
        persistenceMode: updatedBundle.persistenceMode,
        economicsMetrics,
        a2uiMessages: economicsMessages,
        ...(leadtimeMessages ? { leadtimeMessages } : {}),
        upstreamMode,
        elapsedMs,
      },
      200,
      {
        "X-Workforce-Upstream-Mode": upstreamMode,
      },
    );
  } catch (err) {
    if (err instanceof Phase3NotFoundError) {
      return proposalJson({ error: err.code, message: err.message }, err.httpStatus);
    }
    if (err instanceof Phase3ConflictError) {
      return proposalJson({ error: err.code, message: err.message }, err.httpStatus);
    }
    if (err instanceof Phase3ValidationError) {
      return proposalJson({ error: err.code, message: err.message }, err.httpStatus);
    }
    if (err instanceof ZeroPiiViolationError) {
      return proposalJson(
        {
          error: "PII detected in input",
          message: err.message,
          pattern: err.pattern,
        },
        400,
      );
    }
    console.error("[api/proposals PATCH] unexpected error:", err);
    return proposalJson(
      {
        error: "INTERNAL_ERROR",
        message: "提案条件の更新中にエラーが発生しました。",
      },
      500,
    );
  }
}
