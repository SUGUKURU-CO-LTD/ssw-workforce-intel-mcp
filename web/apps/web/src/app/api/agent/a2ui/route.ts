/**
 * Mode 2 Natural-Language SSE Streaming Route (`POST /api/agent/a2ui`).
 *
 * Security & Compliance Guardrails:
 * 1. Per-IP token-bucket rate limit (`12 req / 60s` -> `429` + `Retry-After`; NO CAPTCHAs)
 * 2. Strict prompt length cap (`2,000` chars) & streaming payload size cap (`16 KB` -> `413`)
 * 3. NFKC `containsPiiInValue(body)` Zero-PII airlock (`400` on PII)
 * 4. Allowlisted CORS headers + `OPTIONS` preflight handler
 * 5. Parallel MCP `/a2ui/surface` execution streaming `text/event-stream` (`data: <v1.0 JSON>\n\n`)
 *    with 0% statutory hallucination (every number & disclaimer comes 100% from MCP DataModels).
 */

import { containsPiiInValue, type A2uiWireMessage } from "@sugukuru/workforce-a2ui-core";
import { routeEmployerPromptToSurfaces } from "@/lib/agent-intent-router";
import { fetchUpstreamSurface } from "@/lib/mcp-upstream";
import {
  buildBffCorsHeaders,
  checkAgentTokenBucket,
  extractClientIp,
  handleBffCorsPreflight,
  readLimitedJsonBody,
} from "@/lib/rate-limiter";

const MAX_PROMPT_CHARS = 2_000;
const MAX_RAW_BODY_BYTES = 16_384;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function jsonError(
  request: Request,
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
      ...buildBffCorsHeaders(request, "POST, OPTIONS"),
      ...(extraHeaders ?? {}),
    },
  });
}

export async function OPTIONS(request: Request): Promise<Response> {
  return handleBffCorsPreflight(request, "POST, OPTIONS");
}

export async function POST(request: Request): Promise<Response> {
  // 1. Strict per-IP token-bucket rate limit (12 req / 60s -> 429 + Retry-After)
  const clientIp = extractClientIp(request);
  const rateDecision = checkAgentTokenBucket(clientIp);
  if (!rateDecision.allowed) {
    return jsonError(
      request,
      {
        error: "rate_limit_exceeded",
        message: "リクエスト上限（60秒あたり12回）に達しました。しばらく待ってから再試行してください。",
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

  const bodyResult = await readLimitedJsonBody(request, MAX_RAW_BODY_BYTES);
  if (!bodyResult.ok) {
    return jsonError(
      request,
      { error: bodyResult.error, message: bodyResult.message },
      bodyResult.status,
    );
  }
  const body = bodyResult.data;

  if (!isPlainRecord(body) || typeof body.prompt !== "string") {
    return jsonError(
      request,
      { error: "invalid_request", message: "`prompt` (string) is required." },
      400,
    );
  }

  const trimmedPrompt = body.prompt.trim();
  if (trimmedPrompt.length === 0) {
    return jsonError(
      request,
      { error: "empty_prompt", message: "質問内容を入力してください。" },
      400,
    );
  }

  // 2. Payload cap: 2,000 characters
  if (trimmedPrompt.length > MAX_PROMPT_CHARS) {
    return jsonError(
      request,
      {
        error: "prompt_too_long",
        message: `質問は${MAX_PROMPT_CHARS}文字以内で入力してください（現在 ${trimmedPrompt.length}文字）。`,
        maxChars: MAX_PROMPT_CHARS,
      },
      400,
    );
  }

  // 3. Layer-2 NFKC Zero-PII Airlock across the entire request body (prompt + context)
  const piiCheck = containsPiiInValue(body);
  if (piiCheck.detected) {
    return jsonError(
      request,
      {
        error: "PII detected in input",
        reason: piiCheck.reason,
        pattern: piiCheck.pattern,
      },
      400,
    );
  }

  const contextObj = isPlainRecord(body.context) ? body.context : undefined;
  const mergedContext: Record<string, unknown> = {
    ...(contextObj ?? {}),
    ...(typeof body.prefecture === "string" ? { prefecture: body.prefecture } : {}),
  };

  // 4. Deterministic intent routing -> parallel MCP `/a2ui/surface` fetches -> SSE stream
  const plan = routeEmployerPromptToSurfaces(trimmedPrompt, mergedContext);
  const results = await Promise.all(
    plan.invocations.map((inv) =>
      fetchUpstreamSurface({
        toolName: inv.toolName,
        arguments: inv.arguments,
        surfaceId: inv.surfaceId,
      }),
    ),
  );

  const upstreamMode = results.some((r) => r.upstreamMode === "remote") ? "remote" : "embedded";
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      // Emit comment header with intent metadata (ignored by A2UI SSE parsers, useful for diagnostics)
      controller.enqueue(
        encoder.encode(
          `: intent prefecture=${plan.prefecture} surfaces=${plan.invocations.length} mode=${upstreamMode}\n\n`,
        ),
      );

      for (const res of results) {
        if (res.status === 200 && Array.isArray(res.data)) {
          for (const msg of res.data as A2uiWireMessage[]) {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(msg)}\n\n`));
          }
        }
      }

      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Content-Type-Options": "nosniff",
      "X-RateLimit-Limit": String(rateDecision.limit),
      "X-RateLimit-Remaining": String(rateDecision.remaining),
      "X-Workforce-Upstream-Mode": upstreamMode,
      ...buildBffCorsHeaders(request, "POST, OPTIONS"),
    },
  });
}
