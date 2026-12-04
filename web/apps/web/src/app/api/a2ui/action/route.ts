/**
 * Mode 1 `<50ms` Incremental Action Patch Route (`POST /api/a2ui/action`).
 *
 * Layer-2 Zero-PII Airlock:
 * Enforces NFKC `containsPiiInValue(body)` BEFORE forwarding `action` (`recalculate_economics`,
 * `auto_fix_min_wage`, `optimize_relay`, `plan_leadtime`, `refresh_tool`) to `/a2ui/action`.
 * Returns `[updateDataModel]` (`application/a2ui+json`).
 */

import { containsPiiInValue } from "@sugukuru/workforce-a2ui-core";
import { forwardUpstreamAction } from "@/lib/mcp-upstream";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function jsonResponse(
  payload: unknown,
  status: number,
  contentType = "application/json; charset=utf-8",
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...(extraHeaders ?? {}),
    },
  });
}

export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse(
      { error: "invalid_json", message: "Request body must be valid JSON." },
      400,
    );
  }

  // Layer-2 NFKC Zero-PII Airlock BEFORE upstream invocation
  const piiCheck = containsPiiInValue(body);
  if (piiCheck.detected) {
    return jsonResponse(
      {
        error: "PII detected in input",
        reason: piiCheck.reason,
        pattern: piiCheck.pattern,
      },
      400,
    );
  }

  if (!isPlainRecord(body)) {
    return jsonResponse(
      { error: "invalid_action", message: "Action payload must be a JSON object." },
      400,
    );
  }

  const upstream = await forwardUpstreamAction(body);

  return jsonResponse(upstream.data, upstream.status, upstream.contentType, {
    "X-Workforce-Upstream-Mode": upstream.upstreamMode,
  });
}
