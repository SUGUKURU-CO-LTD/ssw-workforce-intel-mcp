/**
 * Public MCP + A2UI v1.0 + WebMCP Agent Discovery Endpoint (`GET /.well-known/mcp.json`).
 */

import { fetchUpstreamDiscovery } from "@/lib/mcp-upstream";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept",
  "Cache-Control": "public, max-age=300",
  "X-Content-Type-Options": "nosniff",
} as const;

export async function OPTIONS(): Promise<Response> {
  return new Response(null, {
    status: 204,
    headers: CORS_HEADERS,
  });
}

export async function GET(): Promise<Response> {
  const result = await fetchUpstreamDiscovery();
  return new Response(JSON.stringify(result.data, null, 2), {
    status: result.status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "X-Workforce-Upstream-Mode": result.upstreamMode,
    },
  });
}
