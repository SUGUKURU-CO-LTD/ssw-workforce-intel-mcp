/**
 * Mode 1 Deterministic Fast-Path Surface Route (`POST /api/a2ui/surface`).
 *
 * Layer-2 Zero-PII Airlock:
 * Runs `containsPiiInValue(body)` after NFKC normalization BEFORE touching the MCP upstream!
 */

import { containsPiiInValue } from "@sugukuru/workforce-a2ui-core";
import { fetchUpstreamSurface } from "@/lib/mcp-upstream";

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

  if (!isPlainRecord(body) || typeof body.toolName !== "string" || body.toolName.trim() === "") {
    return jsonResponse(
      { error: "invalid_request", message: "`toolName` (non-empty string) is required." },
      400,
    );
  }

  const rawArgs = body.arguments === undefined ? {} : body.arguments;
  if (!isPlainRecord(rawArgs)) {
    return jsonResponse(
      { error: "invalid_request", message: "`arguments` must be a plain JSON object." },
      400,
    );
  }

  const surfaceId =
    typeof body.surfaceId === "string" && body.surfaceId.trim().length > 0
      ? body.surfaceId.trim()
      : undefined;

  const upstream = await fetchUpstreamSurface({
    toolName: body.toolName.trim(),
    arguments: rawArgs,
    surfaceId,
  });

  return jsonResponse(upstream.data, upstream.status, upstream.contentType, {
    "X-Workforce-Upstream-Mode": upstream.upstreamMode,
  });
}
