/**
 * Zone 1 Isolated Lead Capture Route (`POST /api/leads`).
 *
 * STRICT ARCHITECTURAL INVARIANTS:
 * 1. Contact PII (`companyName`, `contactName`, `email`, `phone`) stays strictly inside
 *    Zone 1 (`Supabase companies + deals` ready payload). This file NEVER imports or invokes
 *    `mcp-upstream`, `/api/a2ui/*`, or `/mcp`!
 * 2. HARD STATUTORY BLOCK (`422 Unprocessable Entity`):
 *    Rejects immediately if `simulationSnapshot.minWageViolation === true` OR
 *    `simulationSnapshot.hourlyRateYen < simulationSnapshot.minWage2026Yen` OR
 *    `simulationSnapshot.hourlyRateYen` is below the official MHLW FY2026 prefectural minimum wage!
 */

import { randomUUID } from "node:crypto";
import { getPrefectureMinWage2026 } from "@sugukuru/workforce-a2ui-core";
import { z } from "zod";

const SimulationSnapshotSchema = z.object({
  hourlyRateYen: z.number().finite(),
  minWage2026Yen: z.number().finite().positive(),
  minWageViolation: z.boolean(),
  headcount: z.number().int().min(1).max(500),
  recommendedTrack: z.string().min(1),
  recommendedBillingRateYen: z.number().finite().optional(),
  cropTypes: z.array(z.string()).optional(),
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

function jsonResponse(payload: Record<string, unknown>, status: number): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Data-Zone": "zone1-isolated-crm",
    },
  });
}

export async function POST(request: Request): Promise<Response> {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonResponse(
      { error: "invalid_json", message: "Request body must be valid JSON." },
      400,
    );
  }

  const parsed = LeadCaptureRequestSchema.safeParse(rawBody);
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
  const authoritativeMinWage =
    getPrefectureMinWage2026(data.prefecture) ?? snap.minWage2026Yen;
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

  // Zone 1 isolated CRM payload structured directly for Supabase `companies` + `deals` tables
  const supabaseReadyPayload = {
    companies: {
      name: data.companyName,
      industry: "agriculture",
      prefecture: data.prefecture,
      contact_person: data.contactName,
      contact_email: data.email,
      contact_phone: data.phone ?? null,
    },
    deals: {
      title: `【Web試算経由】${data.companyName}（${data.prefecture}・${snap.headcount}名）`,
      stage: "lead",
      deal_type: "dispatch",
      expected_headcount: snap.headcount,
      proposed_hourly_wage_yen: snap.hourlyRateYen,
      proposed_billing_rate_yen: snap.recommendedBillingRateYen ?? null,
      fy2026_min_wage_yen: effectiveMinWage,
      min_wage_compliant: true,
      recommended_track: snap.recommendedTrack,
      crop_types: snap.cropTypes ?? [],
      notes: data.notes ?? null,
    },
  };

  return jsonResponse(
    {
      ok: true,
      leadId,
      createdAt,
      zone: "zone1_isolated_crm",
      zeroPiiForwardedToMcp: true,
      message:
        "無料シミュレーション結果に基づく個別相談を受け付けました。専任コンサルタントよりご連絡いたします。",
      supabaseReadyPayload,
    },
    200,
  );
}
