/**
 * Zone 1 Corporate Number Verification & Auto-Fill Route
 * (`GET /api/corporate-number/[number]`).
 *
 * - Validates Japanese NTA 13-digit format & official check digit via `lookupCorporateNumber`.
 * - Returns HTTP `400` on invalid format or invalid NTA check digit.
 * - Returns HTTP `200` with `{ valid: true, corporateNumber, companyName, address, source, ... }`.
 * - Strictly Zone 1: never forwards corporate number lookups to Zone 2 MCP A2UI endpoints.
 */

import { lookupCorporateNumber } from "@/lib/phase3/corporate-number";
import { extractTrustedClientIp, safeDecodeToken } from "@/lib/phase3/http-helpers";

export const dynamic = "force-dynamic";

interface RateBucket {
  tokens: number;
  lastRefillMs: number;
}

const CORP_RATE_LIMIT_MAX_TOKENS = 30;
const CORP_RATE_LIMIT_WINDOW_MS = 60_000;
const CORP_RATE_LIMIT_MAX_ENTRIES = 2_000;
const corpRateBuckets = new Map<string, RateBucket>();

export function resetCorporateNumberRateLimitStore(): void {
  corpRateBuckets.clear();
}

function checkCorporateNumberRateLimit(ip: string, nowMs = Date.now()): {
  allowed: boolean;
  retryAfterSec: number;
} {
  const refillPerMs = CORP_RATE_LIMIT_MAX_TOKENS / CORP_RATE_LIMIT_WINDOW_MS;
  const existing = corpRateBuckets.get(ip);

  let tokens = CORP_RATE_LIMIT_MAX_TOKENS;
  if (existing) {
    const elapsed = Math.max(0, nowMs - existing.lastRefillMs);
    tokens = Math.min(CORP_RATE_LIMIT_MAX_TOKENS, existing.tokens + elapsed * refillPerMs);
  }

  if (tokens < 1) {
    corpRateBuckets.set(ip, { tokens, lastRefillMs: nowMs });
    const waitMs = Math.ceil((1 - tokens) / refillPerMs);
    const retryAfterSec = Math.max(1, Math.min(60, Math.ceil(waitMs / 1000)));
    return { allowed: false, retryAfterSec };
  }

  corpRateBuckets.set(ip, { tokens: tokens - 1, lastRefillMs: nowMs });

  if (corpRateBuckets.size > CORP_RATE_LIMIT_MAX_ENTRIES) {
    const cutoff = nowMs - CORP_RATE_LIMIT_WINDOW_MS * 2;
    for (const [key, val] of corpRateBuckets.entries()) {
      if (val.lastRefillMs < cutoff) {
        corpRateBuckets.delete(key);
      }
    }
  }

  return { allowed: true, retryAfterSec: 0 };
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

export async function GET(
  request: Request,
  context: { params: Promise<{ number: string }> },
): Promise<Response> {
  const clientIp = extractTrustedClientIp(request);
  const limitDecision = checkCorporateNumberRateLimit(clientIp);
  if (!limitDecision.allowed) {
    return jsonResponse(
      {
        valid: false,
        found: false,
        error: "リクエスト上限に達しました。しばらく待ってから再度お試しください。",
      },
      429,
      { "Retry-After": String(limitDecision.retryAfterSec) },
    );
  }

  const { number: rawParam } = await context.params;
  const decodedNumber = safeDecodeToken(rawParam);

  try {
    const result = await lookupCorporateNumber(decodedNumber);

    if (!result.valid) {
      return jsonResponse(
        {
          valid: false,
          found: false,
          corporateNumber: result.corporateNumber,
          companyName: null,
          address: null,
          error:
            result.error ??
            "法人番号は国税庁チェックデジットに適合する13桁の数字で入力してください。",
        },
        400,
      );
    }

    return jsonResponse(
      {
        valid: true,
        found: result.found,
        corporateNumber: result.corporateNumber,
        companyName: result.companyName,
        nameKana: result.nameKana,
        representative: result.representative,
        address: result.address,
        prefecture: result.prefecture,
        municipality: result.municipality,
        source: result.source ?? "check_digit_only",
      },
      200,
    );
  } catch (err) {
    console.error("[api/corporate-number GET] unexpected error:", err);
    return jsonResponse(
      {
        valid: false,
        found: false,
        error: "法人番号照会中にエラーが発生しました。",
      },
      500,
    );
  }
}
