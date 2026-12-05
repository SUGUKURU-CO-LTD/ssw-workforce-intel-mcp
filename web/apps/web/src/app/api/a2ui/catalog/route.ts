/**
 * BFF A2UI v1.0 Catalog Route (`GET /api/a2ui/catalog`).
 */

import { fetchUpstreamCatalog } from "@/lib/mcp-upstream";
import { buildBffCorsHeaders, handleBffCorsPreflight } from "@/lib/rate-limiter";

export async function OPTIONS(request: Request): Promise<Response> {
  return handleBffCorsPreflight(request, "GET, OPTIONS");
}

export async function GET(request?: Request): Promise<Response> {
  const result = await fetchUpstreamCatalog();
  const corsHeaders = request ? buildBffCorsHeaders(request, "GET, OPTIONS") : { Vary: "Origin" };
  return new Response(JSON.stringify(result.data), {
    status: result.status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=60",
      "X-Content-Type-Options": "nosniff",
      "X-Workforce-Upstream-Mode": result.upstreamMode,
      ...corsHeaders,
    },
  });
}
