/**
 * Surface B: B2B Proposal 1-Click Agreement API (`POST /api/proposals/[token]/accept`).
 *
 * Strict Zone 1 Isolation & Statutory Guardrails:
 * - Zero MCP/Zone 2 upstream calls: company, contact, and signer PII NEVER leave Zone 1.
 * - Server-side FY2026 regional minimum wage check (`getPrefectureMinWage2026`):
 *   if `proposal.hourly_rate_yen < minWage2026Yen`, returns HTTP `422` statutory block!
 * - Transitions `deals.stage` (`proposal` / `negotiation` -> `"agreement"`),
 *   auto-creates `client_portal_sessions`, and returns `{ ok: true, dealStage: "agreement", portalToken, portalUrl, acceptedAt }`.
 */

import { getPrefectureMinWage2026 } from "@sugukuru/workforce-a2ui-core";
import { NextResponse } from "next/server";
import {
  getPhase3Store,
  MinWageViolationError,
  Phase3NotFoundError,
  Phase3ValidationError,
  ProposalAcceptInputSchema,
} from "@/lib/phase3";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ token: string }> },
): Promise<Response> {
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

  const parsed = ProposalAcceptInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "VALIDATION_ERROR",
        message: parsed.error.issues
          .map((i) => `${i.path.join(".")}: ${i.message}`)
          .join("; "),
      },
      { status: 400 },
    );
  }

  const store = getPhase3Store();
  const existing = await store.getProposalBundle(token);
  if (!existing) {
    return NextResponse.json(
      {
        error: "NOT_FOUND",
        message: `提案ルーム「${token}」が見つかりません。`,
      },
      { status: 404 },
    );
  }

  // Authoritative server-side FY2026 regional minimum wage verification
  const minWage2026Yen =
    getPrefectureMinWage2026(existing.proposal.prefecture) ?? existing.minWage2026Yen;

  if (existing.proposal.hourly_rate_yen < minWage2026Yen) {
    const shortfallYen = Math.max(0, Math.ceil(minWage2026Yen - existing.proposal.hourly_rate_yen));
    return NextResponse.json(
      {
        error: "MIN_WAGE_VIOLATION",
        message: `令和8年度（FY2026）${existing.proposal.prefecture}地域別最低賃金（${minWage2026Yen.toLocaleString("ja-JP")}円/時）を下回る時給（${existing.proposal.hourly_rate_yen.toLocaleString("ja-JP")}円/時・不足${shortfallYen}円）では基本合意および導入ポータル発行はできません。`,
        prefecture: existing.proposal.prefecture,
        hourlyRateYen: existing.proposal.hourly_rate_yen,
        minWage2026Yen,
        shortfallYen,
      },
      { status: 422 },
    );
  }

  try {
    const result = await store.acceptProposalTerms(token, {
      acceptedBy: parsed.data.acceptedBy,
      minWage2026Yen,
      contactEmail: parsed.data.contactEmail,
    });

    return NextResponse.json(
      {
        ok: true,
        dealStage: result.deal.stage,
        portalToken: result.portalToken,
        portalUrl: `/portal/${result.portalToken}`,
        acceptedAt: result.acceptedAt,
        acceptedBy: result.proposal.accepted_by,
        proposal: result.proposal,
        deal: result.deal,
        company: result.company,
        persistenceMode: result.persistenceMode,
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
        },
      },
    );
  } catch (err) {
    if (err instanceof MinWageViolationError) {
      return NextResponse.json(
        {
          error: err.code,
          message: err.message,
          prefecture: err.prefecture,
          hourlyRateYen: err.hourlyRateYen,
          minWage2026Yen: err.minWage2026Yen,
          shortfallYen: err.shortfallYen,
        },
        { status: err.httpStatus },
      );
    }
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
}
