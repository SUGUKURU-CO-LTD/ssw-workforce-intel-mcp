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
  Phase3ConflictError,
  Phase3NotFoundError,
  Phase3ValidationError,
  ProposalAcceptInputSchema,
  safeDecodeToken,
} from "@/lib/phase3";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function acceptJson(payload: unknown, status: number): Response {
  return NextResponse.json(payload, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function POST(
  req: Request,
  context: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token: rawToken } = await context.params;
  const token = safeDecodeToken(rawToken);

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return acceptJson(
      {
        error: "INVALID_JSON",
        message: "リクエストボディは有効なJSONである必要があります。",
      },
      400,
    );
  }

  const parsed = ProposalAcceptInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    return acceptJson(
      {
        error: "VALIDATION_ERROR",
        message: parsed.error.issues
          .map((i) => `${i.path.join(".")}: ${i.message}`)
          .join("; "),
      },
      400,
    );
  }

  const store = getPhase3Store();

  try {
    const existing = await store.getProposalBundle(token);
    if (!existing) {
      return acceptJson(
        {
          error: "NOT_FOUND",
          message: `提案ルーム「${token}」が見つかりません。`,
        },
        404,
      );
    }

    // M3: Authoritative fail-closed FY2026 regional minimum wage verification
    const minWage2026Yen = getPrefectureMinWage2026(existing.proposal.prefecture);
    if (minWage2026Yen === null) {
      return acceptJson(
        {
          error: "VALIDATION_ERROR",
          message: `対象都道府県「${existing.proposal.prefecture}」の令和8年度地域別最低賃金が確定できないため、基本合意を実行できません。`,
        },
        400,
      );
    }

    if (existing.proposal.status === "open" && existing.proposal.hourly_rate_yen < minWage2026Yen) {
      const shortfallYen = Math.max(
        0,
        Math.ceil(minWage2026Yen - existing.proposal.hourly_rate_yen),
      );
      return acceptJson(
        {
          error: "MIN_WAGE_VIOLATION",
          message: `令和8年度（FY2026）${existing.proposal.prefecture}地域別最低賃金（${minWage2026Yen.toLocaleString("ja-JP")}円/時）を下回る時給（${existing.proposal.hourly_rate_yen.toLocaleString("ja-JP")}円/時・不足${shortfallYen}円）では基本合意および導入ポータル発行はできません。`,
          prefecture: existing.proposal.prefecture,
          hourlyRateYen: existing.proposal.hourly_rate_yen,
          minWage2026Yen,
          shortfallYen,
        },
        422,
      );
    }

    const result = await store.acceptProposalTerms(token, {
      acceptedBy: parsed.data.acceptedBy,
      contactEmail: parsed.data.contactEmail,
    });

    return acceptJson(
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
      200,
    );
  } catch (err) {
    if (err instanceof MinWageViolationError) {
      return acceptJson(
        {
          error: err.code,
          message: err.message,
          prefecture: err.prefecture,
          hourlyRateYen: err.hourlyRateYen,
          minWage2026Yen: err.minWage2026Yen,
          shortfallYen: err.shortfallYen,
        },
        err.httpStatus,
      );
    }
    if (err instanceof Phase3ConflictError) {
      return acceptJson({ error: err.code, message: err.message }, err.httpStatus);
    }
    if (err instanceof Phase3NotFoundError) {
      return acceptJson({ error: err.code, message: err.message }, err.httpStatus);
    }
    if (err instanceof Phase3ValidationError) {
      return acceptJson({ error: err.code, message: err.message }, err.httpStatus);
    }
    console.error("[api/proposals/accept POST] unexpected error:", err);
    return acceptJson(
      {
        error: "INTERNAL_ERROR",
        message: "基本合意処理中にエラーが発生しました。",
      },
      500,
    );
  }
}
