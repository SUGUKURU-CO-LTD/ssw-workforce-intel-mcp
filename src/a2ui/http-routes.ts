/**
 * Stateless 1-RTT Hono HTTP Routes for A2UI v1.0 Surfaces & Actions (`/a2ui/*`).
 *
 * Routes:
 * - `GET  /a2ui/catalog`  — Edition-aware trusted component & action catalog (`application/json`)
 * - `POST /a2ui/surface`  — 1-RTT tool dispatch + A2UI v1.0 surface rendering (`application/a2ui+json`, SSE, or JSONL)
 * - `POST /a2ui/action`   — Inbound v1.0 `action` (or legacy v0.8 `userAction`) -> `[updateDataModel]` patch
 *
 * Security:
 * - Shared origin allowlist (`isAllowedOrigin`), CORS preflight BEFORE Bearer auth (`204`),
 *   constant-time Bearer auth (`verifyBearerToken`), per-IP sliding-window rate limiting (`429` + `Retry-After`),
 *   and strict NFKC Zero-PII + Zod `.strict()` enforcement via `dispatchToolCall`.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Context, Hono } from "hono";
import type { McpEdition } from "../core/index.js";
import {
  checkRateLimit,
  createCorsPreflightResponse,
  createPayloadTooLargeResponse,
  getClientIp,
  isAllowedOrigin,
  MAX_REQUEST_BODY_BYTES,
  readBoundedRequestText,
  verifyBearerToken,
  withCorsHeaders,
} from "../http-security.js";
import { logger } from "../logging/pino-logger.js";
import { containsPiiInValue } from "../security/index.js";
import {
  dispatchToolCall,
  getToolDispatcher,
  type ToolDispatchResult,
} from "../tools/register-standard-tool.js";
import {
  A2UI_MIME_TYPE,
  type A2uiAgentToRendererMessage,
  buildA2uiDataPatch,
  buildA2uiFullMessages,
  getWorkforceCatalog,
  isWorkforceToolName,
  normalizeInboundAction,
  resolveActionToToolCall,
} from "./index.js";

export interface A2uiHttpRouteOptions {
  server: McpServer;
  edition: McpEdition;
  bearerToken?: string;
}

const SURFACE_ID_REGEX = /^[a-zA-Z0-9_.:-]{1,128}$/;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getRequestHost(c: Context): string | undefined {
  return (
    c.req.header("x-forwarded-host")?.split(",")[0]?.trim() ||
    c.req.header("host")?.trim() ||
    undefined
  );
}

function isRoutePublicOpenCors(edition: McpEdition, bearerToken?: string): boolean {
  if (edition !== "public") return false;
  if ((bearerToken ?? "").trim()) return false;
  if ((process.env.INTEL_MCP_BEARER_TOKEN ?? "").trim()) return false;
  return true;
}

function jsonWithCors(
  payload: unknown,
  status: number,
  origin: string | undefined,
  contentType = "application/json; charset=utf-8",
  requestHost?: string,
  openPublicCors?: boolean,
): Response {
  return withCorsHeaders(
    new Response(JSON.stringify(payload), {
      status,
      headers: {
        "content-type": contentType,
        "x-content-type-options": "nosniff",
      },
    }),
    origin,
    requestHost,
    openPublicCors,
  );
}

function extractToolErrorDetail(result: ToolDispatchResult): unknown {
  const firstBlock = result.content[0];
  if (firstBlock && firstBlock.type === "text") {
    try {
      return JSON.parse(firstBlock.text);
    } catch {
      return firstBlock.text;
    }
  }
  return { error: "Tool execution failed" };
}

function streamMessages(
  messages: readonly A2uiAgentToRendererMessage[],
  format: "sse" | "ndjson",
  origin: string | undefined,
  requestHost?: string,
  openPublicCors?: boolean,
): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const msg of messages) {
        const chunk =
          format === "sse" ? `data: ${JSON.stringify(msg)}\n\n` : `${JSON.stringify(msg)}\n`;
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });

  const contentType =
    format === "sse"
      ? "text/event-stream; charset=utf-8"
      : "application/x-ndjson; charset=utf-8";

  return withCorsHeaders(
    new Response(body, {
      status: 200,
      headers: {
        "content-type": contentType,
        "cache-control": "no-cache",
        "x-content-type-options": "nosniff",
      },
    }),
    origin,
    requestHost,
    openPublicCors,
  );
}

/**
 * Registers stateless `/a2ui/catalog`, `/a2ui/surface`, and `/a2ui/action` Hono routes.
 */
export function registerA2uiHttpRoutes(app: Hono, options: A2uiHttpRouteOptions): void {
  const { server, edition, bearerToken } = options;

  // Shared security middleware for all /a2ui/* endpoints
  app.use("/a2ui/*", async (c, next) => {
    const origin = c.req.header("origin");
    const requestHost = getRequestHost(c);
    const openPublicCors = isRoutePublicOpenCors(edition, bearerToken);
    if (!openPublicCors && origin && !isAllowedOrigin(origin, requestHost)) {
      return new Response(
        JSON.stringify({
          error: "forbidden_origin",
          message: `Invalid Origin header: ${origin}`,
        }),
        {
          status: 403,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "x-content-type-options": "nosniff",
          },
        },
      );
    }

    // Handle CORS preflight BEFORE rate limit & Bearer token check
    if (c.req.method === "OPTIONS") {
      return createCorsPreflightResponse(origin, requestHost, openPublicCors);
    }

    // Rate limit BEFORE Bearer auth to protect against token brute-force & flood
    const rateLimit = checkRateLimit(getClientIp(c));
    if (!rateLimit.allowed) {
      return withCorsHeaders(
        new Response(
          JSON.stringify({
            error: "rate_limit_exceeded",
            message: "Rate limit exceeded",
          }),
          {
            status: 429,
            headers: {
              "content-type": "application/json; charset=utf-8",
              "retry-after": String(rateLimit.retryAfterSec ?? 60),
              "x-content-type-options": "nosniff",
            },
          },
        ),
        origin,
        requestHost,
        openPublicCors,
      );
    }

    if (bearerToken) {
      const authorization = c.req.header("Authorization") ?? "";
      if (!verifyBearerToken(authorization, bearerToken)) {
        return withCorsHeaders(
          new Response(
            JSON.stringify({
              error: "unauthorized",
              message: "Authorization Bearer token is required for A2UI access.",
            }),
            {
              status: 401,
              headers: {
                "content-type": "application/json; charset=utf-8",
                "x-content-type-options": "nosniff",
              },
            },
          ),
          origin,
          requestHost,
          openPublicCors,
        );
      }
    }

    await next();
    return;
  });

  // GET /a2ui/catalog — returns the edition-aware A2UI v1.0 catalog
  app.get("/a2ui/catalog", (c) => {
    const origin = c.req.header("origin");
    const requestHost = getRequestHost(c);
    const openPublicCors = isRoutePublicOpenCors(edition, bearerToken);
    return jsonWithCors(
      getWorkforceCatalog(edition),
      200,
      origin,
      "application/json; charset=utf-8",
      requestHost,
      openPublicCors,
    );
  });

  // POST /a2ui/surface — 1-RTT tool execution + full A2UI v1.0 surface sequence
  app.post("/a2ui/surface", async (c) => {
    const origin = c.req.header("origin");
    const requestHost = getRequestHost(c);
    const openPublicCors = isRoutePublicOpenCors(edition, bearerToken);

    const bodyResult = await readBoundedRequestText(c.req.raw, MAX_REQUEST_BODY_BYTES);
    if (!bodyResult.ok) {
      return createPayloadTooLargeResponse(origin, false, requestHost, openPublicCors);
    }

    let body: unknown;
    try {
      body = JSON.parse(bodyResult.text);
    } catch {
      return jsonWithCors(
        { error: "invalid_json", message: "Request body must be valid JSON." },
        400,
        origin,
        "application/json; charset=utf-8",
        requestHost,
        openPublicCors,
      );
    }

    // Defense-in-depth Zero-PII guard across the full POST /a2ui/surface payload
    const rawPii = containsPiiInValue(body);
    if (rawPii.detected) {
      return jsonWithCors(
        {
          error: "PII detected in input",
          reason: rawPii.reason,
          detail: {
            error: "PII detected in input",
            reason: rawPii.reason,
          },
        },
        400,
        origin,
        "application/json; charset=utf-8",
        requestHost,
        openPublicCors,
      );
    }

    if (!isPlainRecord(body) || typeof body.toolName !== "string" || body.toolName.trim() === "") {
      return jsonWithCors(
        { error: "invalid_request", message: "`toolName` (non-empty string) is required." },
        400,
        origin,
        "application/json; charset=utf-8",
        requestHost,
        openPublicCors,
      );
    }

    const toolName = body.toolName.trim();
    const rawArgs = body.arguments === undefined ? {} : body.arguments;
    if (!isPlainRecord(rawArgs)) {
      return jsonWithCors(
        { error: "invalid_request", message: "`arguments` must be a JSON object when provided." },
        400,
        origin,
        "application/json; charset=utf-8",
        requestHost,
        openPublicCors,
      );
    }

    let surfaceId: string | undefined;
    if (body.surfaceId !== undefined) {
      if (typeof body.surfaceId !== "string" || !SURFACE_ID_REGEX.test(body.surfaceId.trim())) {
        return jsonWithCors(
          {
            error: "invalid_surface_id",
            message: "`surfaceId` must match /^[a-zA-Z0-9_.:-]{1,128}$/.",
          },
          400,
          origin,
          "application/json; charset=utf-8",
          requestHost,
          openPublicCors,
        );
      }
      surfaceId = body.surfaceId.trim();
    }
    const streamFlag = body.stream === true;

    // Validate toolName is one of the 29 registered tools
    if (!isWorkforceToolName(toolName) || !getToolDispatcher(server).has(toolName)) {
      return jsonWithCors(
        { error: "unknown_tool", message: `Unknown tool: ${toolName}` },
        404,
        origin,
        "application/json; charset=utf-8",
        requestHost,
        openPublicCors,
      );
    }

    try {
      // Dispatch through the standard tool pipeline (NFKC Zero-PII + Zod .strict() + OTel + outputSchema)
      const dispatchResult = await dispatchToolCall(server, toolName, rawArgs);
      if (dispatchResult.isError === true || !dispatchResult.structuredContent) {
        return jsonWithCors(
          {
            error: "tool_error",
            toolName,
            detail: extractToolErrorDetail(dispatchResult),
          },
          400,
          origin,
          "application/json; charset=utf-8",
          requestHost,
          openPublicCors,
        );
      }

      const effectiveArgs = dispatchResult.parsedArgs ?? rawArgs;
      const messages = buildA2uiFullMessages(
        toolName,
        effectiveArgs,
        dispatchResult.structuredContent,
        edition,
        surfaceId,
      );

      const accept = (c.req.header("accept") ?? "").toLowerCase();
      if (streamFlag || accept.includes("text/event-stream")) {
        return streamMessages(messages, "sse", origin, requestHost, openPublicCors);
      }
      if (accept.includes("application/x-ndjson") || accept.includes("application/jsonl")) {
        return streamMessages(messages, "ndjson", origin, requestHost, openPublicCors);
      }

      return jsonWithCors(messages, 200, origin, A2UI_MIME_TYPE, requestHost, openPublicCors);
    } catch (err) {
      logger.error({ err, toolName }, "Unhandled error in POST /a2ui/surface");
      return jsonWithCors(
        {
          error: "internal_error",
          message: "Internal error while generating A2UI surface.",
        },
        500,
        origin,
        "application/json; charset=utf-8",
        requestHost,
        openPublicCors,
      );
    }
  });

  // POST /a2ui/action — Inbound A2UI v1.0 action (or legacy v0.8 userAction) -> [updateDataModel]
  app.post("/a2ui/action", async (c) => {
    const origin = c.req.header("origin");
    const requestHost = getRequestHost(c);
    const openPublicCors = isRoutePublicOpenCors(edition, bearerToken);

    const bodyResult = await readBoundedRequestText(c.req.raw, MAX_REQUEST_BODY_BYTES);
    if (!bodyResult.ok) {
      return createPayloadTooLargeResponse(origin, false, requestHost, openPublicCors);
    }

    let body: unknown;
    try {
      body = JSON.parse(bodyResult.text);
    } catch {
      return jsonWithCors(
        { error: "invalid_json", message: "Request body must be valid JSON." },
        400,
        origin,
        "application/json; charset=utf-8",
        requestHost,
        openPublicCors,
      );
    }

    // Defense-in-depth Zero-PII guard across the entire inbound action payload before key filtering
    const rawPii = containsPiiInValue(body);
    if (rawPii.detected) {
      return jsonWithCors(
        {
          error: "PII detected in input",
          reason: rawPii.reason,
        },
        400,
        origin,
        "application/json; charset=utf-8",
        requestHost,
        openPublicCors,
      );
    }

    const normalized = normalizeInboundAction(body);
    if (!normalized) {
      return jsonWithCors(
        {
          error: "invalid_action",
          message:
            "Request body must be a valid A2UI v1.0 `action` or legacy v0.8 `userAction` message.",
        },
        400,
        origin,
        "application/json; charset=utf-8",
        requestHost,
        openPublicCors,
      );
    }

    if (!SURFACE_ID_REGEX.test(normalized.action.surfaceId)) {
      return jsonWithCors(
        {
          error: "invalid_surface_id",
          message: "`action.surfaceId` must match /^[a-zA-Z0-9_.:-]{1,128}$/.",
        },
        400,
        origin,
        "application/json; charset=utf-8",
        requestHost,
        openPublicCors,
      );
    }

    const resolved = resolveActionToToolCall(normalized);
    if (!resolved) {
      return jsonWithCors(
        {
          error: "unsupported_action",
          message: `Unsupported A2UI action: ${normalized.action.name}`,
          actionName: normalized.action.name,
        },
        400,
        origin,
        "application/json; charset=utf-8",
        requestHost,
        openPublicCors,
      );
    }

    if (!getToolDispatcher(server).has(resolved.toolName)) {
      return jsonWithCors(
        { error: "unknown_tool", message: `Unknown tool: ${resolved.toolName}` },
        404,
        origin,
        "application/json; charset=utf-8",
        requestHost,
        openPublicCors,
      );
    }

    try {
      const dispatchResult = await dispatchToolCall(server, resolved.toolName, resolved.arguments);
      if (dispatchResult.isError === true || !dispatchResult.structuredContent) {
        return jsonWithCors(
          {
            error: "tool_error",
            toolName: resolved.toolName,
            actionName: normalized.action.name,
            detail: extractToolErrorDetail(dispatchResult),
          },
          400,
          origin,
          "application/json; charset=utf-8",
          requestHost,
          openPublicCors,
        );
      }

      const effectiveArgs = dispatchResult.parsedArgs ?? resolved.arguments;
      const patch = buildA2uiDataPatch(
        resolved.toolName,
        effectiveArgs,
        dispatchResult.structuredContent,
        edition,
        normalized.action.surfaceId,
      );

      return jsonWithCors(patch, 200, origin, A2UI_MIME_TYPE, requestHost, openPublicCors);
    } catch (err) {
      logger.error(
        { err, toolName: resolved.toolName, actionName: normalized.action.name },
        "Unhandled error in POST /a2ui/action",
      );
      return jsonWithCors(
        {
          error: "internal_error",
          message: "Internal error while processing A2UI action.",
        },
        500,
        origin,
        "application/json; charset=utf-8",
        requestHost,
        openPublicCors,
      );
    }
  });
}
