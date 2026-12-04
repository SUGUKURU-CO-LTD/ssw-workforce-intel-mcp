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
import type { Hono } from "hono";
import type { McpEdition } from "../core/index.js";
import {
  checkRateLimit,
  createCorsPreflightResponse,
  getClientIp,
  isAllowedOrigin,
  verifyBearerToken,
  withCorsHeaders,
} from "../http-security.js";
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

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function jsonWithCors(
  payload: unknown,
  status: number,
  origin: string | undefined,
  contentType = "application/json; charset=utf-8",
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
    if (origin && !isAllowedOrigin(origin)) {
      return c.json(
        {
          error: "forbidden_origin",
          message: `Invalid Origin header: ${origin}`,
        },
        403,
      );
    }

    // Handle CORS preflight BEFORE Bearer token check
    if (c.req.method === "OPTIONS") {
      return createCorsPreflightResponse(origin);
    }

    if (bearerToken) {
      const authorization = c.req.header("Authorization") ?? "";
      if (!verifyBearerToken(authorization, bearerToken)) {
        return jsonWithCors(
          {
            error: "unauthorized",
            message: "Authorization Bearer token is required for A2UI access.",
          },
          401,
          origin,
        );
      }
    }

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
            },
          },
        ),
        origin,
      );
    }

    await next();
    return;
  });

  // GET /a2ui/catalog — returns the edition-aware A2UI v1.0 catalog
  app.get("/a2ui/catalog", (c) => {
    const origin = c.req.header("origin");
    return jsonWithCors(getWorkforceCatalog(edition), 200, origin);
  });

  // POST /a2ui/surface — 1-RTT tool execution + full A2UI v1.0 surface sequence
  app.post("/a2ui/surface", async (c) => {
    const origin = c.req.header("origin");

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonWithCors(
        { error: "invalid_json", message: "Request body must be valid JSON." },
        400,
        origin,
      );
    }

    if (!isPlainRecord(body) || typeof body.toolName !== "string" || body.toolName.trim() === "") {
      return jsonWithCors(
        { error: "invalid_request", message: "`toolName` (non-empty string) is required." },
        400,
        origin,
      );
    }

    const toolName = body.toolName.trim();
    const rawArgs = body.arguments === undefined ? {} : body.arguments;
    if (!isPlainRecord(rawArgs)) {
      return jsonWithCors(
        { error: "invalid_request", message: "`arguments` must be a JSON object when provided." },
        400,
        origin,
      );
    }

    const surfaceId =
      typeof body.surfaceId === "string" && body.surfaceId.trim().length > 0
        ? body.surfaceId.trim()
        : undefined;
    const streamFlag = body.stream === true;

    // Validate toolName is one of the 29 registered tools
    if (!isWorkforceToolName(toolName) || !getToolDispatcher(server).has(toolName)) {
      return jsonWithCors(
        { error: "unknown_tool", message: `Unknown tool: ${toolName}` },
        404,
        origin,
      );
    }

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
      );
    }

    const messages = buildA2uiFullMessages(
      toolName,
      rawArgs,
      dispatchResult.structuredContent,
      edition,
      surfaceId,
    );

    const accept = (c.req.header("accept") ?? "").toLowerCase();
    if (streamFlag || accept.includes("text/event-stream")) {
      return streamMessages(messages, "sse", origin);
    }
    if (accept.includes("application/x-ndjson") || accept.includes("application/jsonl")) {
      return streamMessages(messages, "ndjson", origin);
    }

    return jsonWithCors(messages, 200, origin, A2UI_MIME_TYPE);
  });

  // POST /a2ui/action — Inbound A2UI v1.0 action (or legacy v0.8 userAction) -> [updateDataModel]
  app.post("/a2ui/action", async (c) => {
    const origin = c.req.header("origin");

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return jsonWithCors(
        { error: "invalid_json", message: "Request body must be valid JSON." },
        400,
        origin,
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
      );
    }

    if (!getToolDispatcher(server).has(resolved.toolName)) {
      return jsonWithCors(
        { error: "unknown_tool", message: `Unknown tool: ${resolved.toolName}` },
        404,
        origin,
      );
    }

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
      );
    }

    const patch = buildA2uiDataPatch(
      resolved.toolName,
      resolved.arguments,
      dispatchResult.structuredContent,
      edition,
      normalized.action.surfaceId,
    );

    return jsonWithCors(patch, 200, origin, A2UI_MIME_TYPE);
  });
}
