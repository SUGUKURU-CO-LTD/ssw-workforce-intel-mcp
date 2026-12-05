/**
 * Mode 1 Deterministic Fast-Path Surface Route (`POST /api/a2ui/surface`).
 *
 * Security & Airlock Guardrails:
 * 1. Generous per-IP token-bucket rate limit (`120 req / 60s` so sliders never throttle while blocking floods)
 * 2. Strict `32 KB` body size cap (`413 Payload Too Large`)
 * 3. Layer-2 Zero-PII Airlock (`containsPiiInValue(body)` after NFKC normalization BEFORE upstream)
 * 4. Allowlisted CORS headers + `OPTIONS` preflight handler
 */

import { containsPiiInValue } from "@sugukuru/workforce-a2ui-core";
import { fetchUpstreamSurface } from "@/lib/mcp-upstream";
import {
  buildBffCorsHeaders,
  checkRouteRateLimit,
  extractClientIp,
  handleBffCorsPreflight,
  MAX_BFF_BODY_BYTES,
  readLimitedJsonBody,
} from "@/lib/rate-limiter";

const SURFACE_MAX_REQ_PER_MIN = 120;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function jsonResponse(
  request: Request,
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
      ...buildBffCorsHeaders(request, "POST, OPTIONS"),
      ...(extraHeaders ?? {}),
    },
  });
}

export async function OPTIONS(request: Request): Promise<Response> {
  return handleBffCorsPreflight(request, "POST, OPTIONS");
}

export async function POST(request: Request): Promise<Response> {
  const clientIp = extractClientIp(request);
  const rateDecision = checkRouteRateLimit("a2ui_surface", clientIp, {
    maxTokens: SURFACE_MAX_REQ_PER_MIN,
  });
  if (!rateDecision.allowed) {
    return jsonResponse(
      request,
      {
        error: "rate_limit_exceeded",
        message: "リクエスト上限に達しました。しばらく待ってから再試行してください。",
        retryAfterSec: rateDecision.retryAfterSec,
      },
      429,
      "application/json; charset=utf-8",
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
      request,
      { error: bodyResult.error, message: bodyResult.message },
      bodyResult.status,
    );
  }
  const body = bodyResult.data;

  // Layer-2 NFKC Zero-PII Airlock BEFORE upstream invocation
  const piiCheck = containsPiiInValue(body);
  if (piiCheck.detected) {
    return jsonResponse(
      request,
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
      request,
      { error: "invalid_request", message: "`toolName` (non-empty string) is required." },
      400,
    );
  }

  const rawArgs = body.arguments === undefined ? {} : body.arguments;
  if (!isPlainRecord(rawArgs)) {
    return jsonResponse(
      request,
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

  return jsonResponse(request, upstream.data, upstream.status, upstream.contentType, {
    "X-Workforce-Upstream-Mode": upstream.upstreamMode,
    "X-RateLimit-Limit": String(rateDecision.limit),
    "X-RateLimit-Remaining": String(rateDecision.remaining),
  });
}
