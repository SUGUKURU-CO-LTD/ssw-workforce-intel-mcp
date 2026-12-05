/**
 * Self-Contained Local + Remote Upstream Adapter (`src/lib/mcp-upstream.ts`).
 *
 * - Reads `WORKFORCE_MCP_BASE_URL` (default `"http://127.0.0.1:8081"`).
 * - When `WORKFORCE_MCP_BASE_URL` (or a custom injected `fetch` in Vitest integration tests
 *   pointing directly to Phase 1's Hono `app.fetch`) responds over HTTP, forwards to:
 *   `GET /a2ui/catalog`, `POST /a2ui/surface`, `POST /a2ui/action`, `GET /.well-known/mcp.json`
 *   with `upstreamMode: "remote"`.
 * - When no external `:8081` server is running (connection refused / network timeout),
 *   cleanly falls back to the deterministic Embedded A2UI v1.0 Engine with
 *   `upstreamMode: "embedded"` (always tagged `degraded: true`, `degradedReasons: ["embedded_fallback_engine"]`)
 *   so standalone `next dev` and static previews always work!
 */

import {
  A2UI_WIRE_MIME_TYPE,
  type A2uiWireMessage,
} from "@sugukuru/workforce-a2ui-core";
import {
  buildEmbeddedActionPatch,
  buildEmbeddedCatalog,
  buildEmbeddedDiscoveryDocument,
  buildEmbeddedSurfaceMessages,
} from "./embedded-a2ui-engine";

export type UpstreamMode = "remote" | "embedded";

export interface UpstreamResult<T = unknown> {
  status: number;
  data: T;
  contentType: string;
  upstreamMode: UpstreamMode;
}

export type UpstreamFetchFn = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

let customUpstreamFetch: UpstreamFetchFn | null = null;

/**
 * Allows Vitest integration tests (`bff-airlock.test.ts`) to bind the BFF directly
 * to Phase 1's Hono `app.fetch` in-memory with zero network port flakiness!
 */
export function setUpstreamFetchOverride(fn: UpstreamFetchFn | null): void {
  customUpstreamFetch = fn;
}

export function getUpstreamFetchOverride(): UpstreamFetchFn | null {
  return customUpstreamFetch;
}

export function getWorkforceMcpBaseUrl(): string {
  const raw = (process.env.WORKFORCE_MCP_BASE_URL ?? "http://127.0.0.1:8081").trim();
  return raw.replace(/\/+$/, "");
}

async function tryParseJsonResponse<T>(response: Response): Promise<T | null> {
  if (response.status >= 500) {
    return null;
  }
  const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
  if (contentType && !contentType.includes("json")) {
    return null;
  }
  try {
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

function buildUpstreamHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: `${A2UI_WIRE_MIME_TYPE}, application/json`,
    ...(extra ?? {}),
  };
  const bearer = (process.env.INTEL_MCP_BEARER_TOKEN ?? "").trim();
  if (bearer) {
    headers.Authorization = `Bearer ${bearer}`;
  }
  return headers;
}

async function tryRemoteFetch(
  path: string,
  init: RequestInit,
  timeoutMs = 2000,
): Promise<Response | null> {
  if ((process.env.WORKFORCE_UPSTREAM_MODE ?? "").trim().toLowerCase() === "embedded") {
    return null;
  }

  const baseUrl = getWorkforceMcpBaseUrl();
  const url = `${baseUrl}${path.startsWith("/") ? path : `/${path}`}`;
  const fetcher: UpstreamFetchFn = customUpstreamFetch ?? ((input, reqInit) => fetch(input, reqInit));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("upstream_timeout"), timeoutMs);

  try {
    const response = await fetcher(url, {
      ...init,
      signal: controller.signal,
    });
    return response;
  } catch {
    // Network unreachable / ECONNREFUSED / timeout -> fall back to embedded deterministic engine
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Forwards `POST /a2ui/surface` to remote MCP server or deterministic embedded fallback.
 */
export async function fetchUpstreamSurface(params: {
  toolName: string;
  arguments: Record<string, unknown>;
  surfaceId?: string;
}): Promise<UpstreamResult<A2uiWireMessage[] | Record<string, unknown>>> {
  const payload: Record<string, unknown> = {
    toolName: params.toolName,
    arguments: params.arguments,
    ...(params.surfaceId ? { surfaceId: params.surfaceId } : {}),
  };

  const remoteRes = await tryRemoteFetch("/a2ui/surface", {
    method: "POST",
    headers: buildUpstreamHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });

  if (remoteRes) {
    const contentType = remoteRes.headers.get("content-type") ?? "application/json; charset=utf-8";
    const data = await tryParseJsonResponse<A2uiWireMessage[] | Record<string, unknown>>(remoteRes);
    if (data !== null) {
      return {
        status: remoteRes.status,
        data,
        contentType,
        upstreamMode: "remote",
      };
    }
  }

  const embedded = buildEmbeddedSurfaceMessages(
    params.toolName,
    params.arguments,
    params.surfaceId,
  );
  if (embedded.status === 404) {
    return {
      status: 404,
      data: embedded.error,
      contentType: "application/json; charset=utf-8",
      upstreamMode: "embedded",
    };
  }

  return {
    status: 200,
    data: embedded.messages,
    contentType: `${A2UI_WIRE_MIME_TYPE}; charset=utf-8`,
    upstreamMode: "embedded",
  };
}

/**
 * Forwards `POST /a2ui/action` to remote MCP server or deterministic embedded fallback.
 */
export async function forwardUpstreamAction(
  actionBody: Record<string, unknown>,
): Promise<UpstreamResult<A2uiWireMessage[] | Record<string, unknown>>> {
  const remoteRes = await tryRemoteFetch("/a2ui/action", {
    method: "POST",
    headers: buildUpstreamHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(actionBody),
  });

  if (remoteRes) {
    const contentType = remoteRes.headers.get("content-type") ?? "application/json; charset=utf-8";
    const data = await tryParseJsonResponse<A2uiWireMessage[] | Record<string, unknown>>(remoteRes);
    if (data !== null) {
      return {
        status: remoteRes.status,
        data,
        contentType,
        upstreamMode: "remote",
      };
    }
  }

  const embedded = buildEmbeddedActionPatch(actionBody);
  if (embedded.status !== 200) {
    return {
      status: embedded.status,
      data: embedded.error,
      contentType: "application/json; charset=utf-8",
      upstreamMode: "embedded",
    };
  }

  return {
    status: 200,
    data: embedded.messages,
    contentType: `${A2UI_WIRE_MIME_TYPE}; charset=utf-8`,
    upstreamMode: "embedded",
  };
}

/**
 * Forwards `GET /a2ui/catalog` to remote MCP server or deterministic embedded fallback.
 */
export async function fetchUpstreamCatalog(): Promise<UpstreamResult<Record<string, unknown>>> {
  const remoteRes = await tryRemoteFetch("/a2ui/catalog", {
    method: "GET",
    headers: buildUpstreamHeaders({ Accept: "application/json" }),
  });

  if (remoteRes && remoteRes.ok) {
    const data = await tryParseJsonResponse<Record<string, unknown>>(remoteRes);
    if (data !== null) {
      return {
        status: remoteRes.status,
        data,
        contentType: "application/json; charset=utf-8",
        upstreamMode: "remote",
      };
    }
  }

  return {
    status: 200,
    data: buildEmbeddedCatalog(),
    contentType: "application/json; charset=utf-8",
    upstreamMode: "embedded",
  };
}

/**
 * Forwards `GET /.well-known/mcp.json` to remote MCP server and enriches it with
 * web BFF & WebMCP discovery metadata, or falls back to embedded discovery JSON.
 */
export async function fetchUpstreamDiscovery(): Promise<UpstreamResult<Record<string, unknown>>> {
  const remoteRes = await tryRemoteFetch("/.well-known/mcp.json", {
    method: "GET",
    headers: buildUpstreamHeaders({ Accept: "application/json" }),
  });

  const embeddedDoc = buildEmbeddedDiscoveryDocument();

  if (remoteRes && remoteRes.ok) {
    const remoteDoc = await tryParseJsonResponse<Record<string, unknown>>(remoteRes);
    if (remoteDoc !== null) {
      return {
        status: 200,
        data: {
          ...embeddedDoc,
          ...remoteDoc,
          upstreamMode: "remote",
          web_bff_endpoints: embeddedDoc.a2ui_endpoints,
          webmcp_tools: embeddedDoc.webmcp_tools,
          zero_pii_policy: embeddedDoc.zero_pii_policy,
        },
        contentType: "application/json; charset=utf-8",
        upstreamMode: "remote",
      };
    }
  }

  return {
    status: 200,
    data: {
      ...embeddedDoc,
      upstreamMode: "embedded",
    },
    contentType: "application/json; charset=utf-8",
    upstreamMode: "embedded",
  };
}
