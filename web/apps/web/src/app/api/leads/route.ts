/**
 * Zone 1 Isolated Lead Capture Route (`POST /api/leads`).
 *
 * STRICT ARCHITECTURAL INVARIANTS:
 * 1. Contact PII (`companyName`, `contactName`, `email`, `phone`) stays strictly inside
 *    Zone 1 (`persistZone1Lead` -> bounded store / Supabase `companies` + `deals`).
 *    This file NEVER imports or invokes `mcp-upstream`, `/api/a2ui/*`, or `/mcp`,
 *    and NEVER echoes internal table schemas or contact PII in the public HTTP response.
 * 2. STRICT 47-PREFECTURE VALIDATION (`400 Bad Request`):
 *    Rejects any unknown prefecture where `getPrefectureMinWage2026(prefecture) === null`.
 *    NEVER falls back to client-supplied `simulationSnapshot.minWage2026Yen`.
 * 3. HARD STATUTORY BLOCK (`422 Unprocessable Entity`):
 *    Rejects immediately if `simulationSnapshot.minWageViolation === true` OR
 *    `simulationSnapshot.hourlyRateYen < simulationSnapshot.minWage2026Yen` OR
 *    `simulationSnapshot.hourlyRateYen` is below the official MHLW FY2026 prefectural minimum wage.
 */

import { randomUUID } from "node:crypto";
import { getPrefectureMinWage2026 } from "@sugukuru/workforce-a2ui-core";
import { z } from "zod";
import {
  checkRouteRateLimit,
  extractClientIp,
  MAX_BFF_BODY_BYTES,
  readLimitedJsonBody,
} from "@/lib/rate-limiter";
import { persistZone1Lead } from "./lead-store";

const LEADS_MAX_REQ_PER_MIN = 20;

const SimulationSnapshotSchema = z.object({
  hourlyRateYen: z.number().finite(),
  minWage2026Yen: z.number().finite().positive(),
  minWageViolation: z.boolean(),
  headcount: z.number().int().min(1).max(500),
  recommendedTrack: z.string().min(1).max(120),
  recommendedBillingRateYen: z.number().finite().optional(),
  cropTypes: z.array(z.string().max(60)).max(20).optional(),
});

const LeadCaptureRequestSchema = z.object({
  companyName: z.string().trim().min(1, "法人名・農園名は必須です。").max(200),
  contactName: z.string().trim().min(1, "ご担当者名は必須です。").max(120),
  email: z.string().trim().email("有効なメールアドレスを入力してください。").max(254),
  phone: z.string().trim().max(40).optional(),
  prefecture: z.string().trim().min(2).max(20),
  notes: z.string().trim().max(1000).optional(),
  simulationSnapshot: SimulationSnapshotSchema,
});

function jsonResponse(
  payload: Record<string, unknown>,
  status: number,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Data-Zone": "zone1-isolated-crm",
      ...(extraHeaders ?? {}),
    },
  });
}

export async function POST(request: Request): Promise<Response> {
  const clientIp = extractClientIp(request);
  const rateDecision = checkRouteRateLimit("leads", clientIp, {
    maxTokens: LEADS_MAX_REQ_PER_MIN,
  });
  if (!rateDecision.allowed) {
    return jsonResponse(
      {
        error: "rate_limit_exceeded",
        message: "相談送信の上限に達しました。しばらく待ってから再試行してください。",
        retryAfterSec: rateDecision.retryAfterSec,
      },
      429,
      {
        "Retry-After": String(rateDecision.retryAfterSec),
        "X-RateLimit-Limit": String(rateDecision.limit),
        "X-RateLimit-Remaining": "0",
      },
    );
  }

  const bodyResult = await readLimitedJsonBody(request, MAX_BFF_BODY_BYTES);
  if (!bodyResult.ok) {
    return jsonResponse(
      { error: bodyResult.error, message: bodyResult.message },
      bodyResult.status,
    );
  }

  const parsed = LeadCaptureRequestSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return jsonResponse(
      {
        error: "validation_error",
        message: "入力内容に不備があります。",
        issues: parsed.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      },
      400,
    );
  }

  const data = parsed.data;
  const snap = data.simulationSnapshot;

  // STRICT 47-PREFECTURE CHECK: never fall back to client-supplied minWage2026Yen
  const authoritativeMinWage = getPrefectureMinWage2026(data.prefecture);
  if (authoritativeMinWage === null) {
    return jsonResponse(
      {
        error: "invalid_prefecture",
        message: "有効な47都道府県名を指定してください。",
      },
      400,
    );
  }

  const effectiveMinWage = Math.max(snap.minWage2026Yen, authoritativeMinWage);

  // HARD STATUTORY BLOCK: FY2026 Regional Minimum Wage Violation -> 422 Unprocessable Entity
  if (
    snap.minWageViolation === true ||
    snap.hourlyRateYen < snap.minWage2026Yen ||
    snap.hourlyRateYen < authoritativeMinWage
  ) {
    return jsonResponse(
      {
        error: "min_wage_violation",
        message: `令和8年度（FY2026）${data.prefecture}地域別最低賃金（${effectiveMinWage.toLocaleString("ja-JP")}円/時）を下回る条件（${snap.hourlyRateYen.toLocaleString("ja-JP")}円/時）では相談・お見積り依頼を送信できません。時給を最低賃金以上に補正してください。`,
        statutoryBasis: "最低賃金法第4条・労働者派遣法第30条の4（労使協定方式）",
        prefecture: data.prefecture,
        hourlyRateYen: snap.hourlyRateYen,
        minWage2026Yen: effectiveMinWage,
      },
      422,
    );
  }

  const leadId = `lead_${randomUUID()}`;
  const createdAt = new Date().toISOString();

  const persisted = await persistZone1Lead({
    leadId,
    createdAt,
    companyName: data.companyName,
    contactName: data.contactName,
    email: data.email,
    phone: data.phone ?? null,
    prefecture: data.prefecture,
    notes: data.notes ?? null,
    headcount: snap.headcount,
    hourlyRateYen: snap.hourlyRateYen,
    recommendedBillingRateYen: snap.recommendedBillingRateYen ?? null,
    fy2026MinWageYen: effectiveMinWage,
    recommendedTrack: snap.recommendedTrack,
    cropTypes: snap.cropTypes ?? [],
  });

  if (!persisted.ok) {
    return jsonResponse(
      {
        error: persisted.error,
        message: persisted.message,
      },
      persisted.status,
    );
  }

  // Public HTTP response strips internal table/column names (`supabaseReadyPayload`) and echoed PII
  return jsonResponse(
    {
      ok: true,
      leadId,
      createdAt,
      zone: "zone1_isolated_crm",
      zeroPiiForwardedToMcp: true,
      persistedTo: persisted.persistedTo,
      prefecture: data.prefecture,
      headcount: snap.headcount,
      minWageCompliant: true,
      message:
        "無料シミュレーション結果に基づく個別相談を受け付けました。専任コンサルタントよりご連絡いたします。",
    },
    200,
    {
      "X-RateLimit-Limit": String(rateDecision.limit),
      "X-RateLimit-Remaining": String(rateDecision.remaining),
    },
  );
}
