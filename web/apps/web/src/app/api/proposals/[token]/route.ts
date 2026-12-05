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
  getPhase3Store,
  Phase3NotFoundError,
  Phase3ValidationError,
  ProposalTermsPatchSchema,
} from "@/lib/phase3";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PROPOSAL_SURFACE_IDS = {
  pitchPack: "proposal-pitch-pack-surface",
  economics: "proposal-economics-surface",
  leadtime: "proposal-leadtime-surface",
} as const;

interface ExtractedEconomicsMetrics {
  recommendedBillingRateYen: number | null;
  appliedBillingRateYen: number | null;
  disclosedMarginRate: number | null;
  netContributionMarginRate: number | null;
  kyugyoTeateMonthlyYen: number | null;
  activeRevenueMonthlyYen: number | null;
  estimatedTotalMonthlyRevenueYen: number | null;
  minWageViolation: boolean | null;
  minWage2026Yen: number | null;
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

function extractEconomicsMetrics(
  messages: A2uiWireMessage[],
  requestedCount: number,
  fallbackBillingRateYen: number,
): ExtractedEconomicsMetrics {
  const out: ExtractedEconomicsMetrics = {
    recommendedBillingRateYen: null,
    appliedBillingRateYen: null,
    disclosedMarginRate: null,
    netContributionMarginRate: null,
    kyugyoTeateMonthlyYen: null,
    activeRevenueMonthlyYen: null,
    estimatedTotalMonthlyRevenueYen: null,
    minWageViolation: null,
    minWage2026Yen: null,
  };

  for (const msg of messages) {
    const updateDm = msg.updateDataModel as { value?: Record<string, unknown> } | undefined;
    const val = updateDm?.value;
    if (!val || typeof val !== "object") continue;

    const result = val.result as Record<string, unknown> | undefined;
    const compliance = val.compliance as Record<string, unknown> | undefined;

    if (typeof result?.recommendedBillingRateYen === "number") {
      out.recommendedBillingRateYen = Math.round(result.recommendedBillingRateYen);
    }
    if (typeof result?.appliedBillingRateYen === "number") {
      out.appliedBillingRateYen = Math.round(result.appliedBillingRateYen);
    }
    if (typeof result?.disclosedMarginRate === "number") {
      out.disclosedMarginRate = result.disclosedMarginRate;
    } else if (typeof compliance?.disclosedMarginRate === "number") {
      out.disclosedMarginRate = compliance.disclosedMarginRate;
    }
    if (typeof result?.netContributionMarginRate === "number") {
      out.netContributionMarginRate = result.netContributionMarginRate;
    }
    if (typeof result?.kyugyoTeateMonthlyYen === "number") {
      out.kyugyoTeateMonthlyYen = Math.round(result.kyugyoTeateMonthlyYen);
    } else if (typeof compliance?.kyugyoTeateMonthlyYen === "number") {
      out.kyugyoTeateMonthlyYen = Math.round(compliance.kyugyoTeateMonthlyYen);
    }
    if (typeof result?.activeRevenueMonthlyYen === "number") {
      out.activeRevenueMonthlyYen = Math.round(result.activeRevenueMonthlyYen);
    }
    if (typeof compliance?.minWageViolation === "boolean") {
      out.minWageViolation = compliance.minWageViolation;
    } else if (typeof result?.minWageViolation === "boolean") {
      out.minWageViolation = result.minWageViolation;
    }
    if (typeof compliance?.minWage2026Yen === "number") {
      out.minWage2026Yen = compliance.minWage2026Yen;
    } else if (typeof result?.minWage2026Yen === "number") {
      out.minWage2026Yen = result.minWage2026Yen;
    }
  }

  const effectiveBilling = out.recommendedBillingRateYen ?? out.appliedBillingRateYen ?? fallbackBillingRateYen;
  out.estimatedTotalMonthlyRevenueYen =
    out.activeRevenueMonthlyYen !== null
      ? Math.round(out.activeRevenueMonthlyYen * requestedCount)
      : Math.round(effectiveBilling * 168 * requestedCount);

  return out;
}

function resolveUpstreamMode(modes: UpstreamMode[]): UpstreamMode {
  return modes.every((m) => m === "remote") ? "remote" : "embedded";
}

export async function GET(
  _req: Request,
  context: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token } = await context.params;
  const store = getPhase3Store();
  const bundle = await store.getProposalBundle(token);

  if (!bundle) {
    return NextResponse.json(
      {
        error: "NOT_FOUND",
        message: `提案ルーム「${token}」が見つかりません。`,
      },
      { status: 404 },
    );
  }

  let anonArgs: AnonymousIntelArgs;
  try {
    anonArgs = buildAnonymousIntelArgs(bundle.proposal);
  } catch (err) {
    if (err instanceof ZeroPiiViolationError) {
      return NextResponse.json(
        {
          error: "PII detected in input",
          message: err.message,
          pattern: err.pattern,
        },
        { status: 400 },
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

  const economicsMetrics = extractEconomicsMetrics(
    economicsMessages,
    bundle.proposal.requested_count,
    bundle.proposal.billing_rate_yen,
  );

  return NextResponse.json(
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
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
        "X-Workforce-Upstream-Mode": upstreamMode,
      },
    },
  );
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ token: string }> },
): Promise<Response> {
  const startedAt = performance.now();
  const { token } = await context.params;

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json(
      {
        error: "INVALID_JSON",
        message: "リクエストボディは有効なJSONである必要があります。",
      },
      { status: 400 },
    );
  }

  const parsedPatch = ProposalTermsPatchSchema.safeParse(rawBody);
  if (!parsedPatch.success) {
    return NextResponse.json(
      {
        error: "VALIDATION_ERROR",
        message: parsedPatch.error.issues
          .map((i) => `${i.path.join(".")}: ${i.message}`)
          .join("; "),
      },
      { status: 400 },
    );
  }

  const store = getPhase3Store();
  let updatedBundle;
  try {
    updatedBundle = await store.updateProposalTerms(token, parsedPatch.data);
  } catch (err) {
    if (err instanceof Phase3NotFoundError) {
      return NextResponse.json(
        { error: err.code, message: err.message },
        { status: err.httpStatus },
      );
    }
    if (err instanceof Phase3ValidationError) {
      return NextResponse.json(
        { error: err.code, message: err.message },
        { status: err.httpStatus },
      );
    }
    throw err;
  }

  let anonArgs: AnonymousIntelArgs;
  try {
    anonArgs = buildAnonymousIntelArgs(updatedBundle.proposal);
  } catch (err) {
    if (err instanceof ZeroPiiViolationError) {
      return NextResponse.json(
        {
          error: "PII detected in input",
          message: err.message,
          pattern: err.pattern,
        },
        { status: 400 },
      );
    }
    throw err;
  }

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

  const economicsMetrics = extractEconomicsMetrics(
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

  return NextResponse.json(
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
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
        "X-Workforce-Upstream-Mode": upstreamMode,
      },
    },
  );
}
