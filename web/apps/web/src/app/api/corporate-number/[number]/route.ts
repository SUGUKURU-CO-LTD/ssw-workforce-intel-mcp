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

export const dynamic = "force-dynamic";

function jsonResponse(payload: unknown, status: number): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ number: string }> },
): Promise<Response> {
  const { number: rawParam } = await context.params;
  let decodedNumber = "";
  try {
    decodedNumber = decodeURIComponent(rawParam ?? "");
  } catch {
    decodedNumber = rawParam ?? "";
  }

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
}
