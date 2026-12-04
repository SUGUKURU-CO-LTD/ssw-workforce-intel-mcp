/**
 * BFF A2UI v1.0 Catalog Route (`GET /api/a2ui/catalog`).
 */

import { fetchUpstreamCatalog } from "@/lib/mcp-upstream";

export async function GET(): Promise<Response> {
  const result = await fetchUpstreamCatalog();
  return new Response(JSON.stringify(result.data), {
    status: result.status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=60",
      "X-Content-Type-Options": "nosniff",
      "X-Workforce-Upstream-Mode": result.upstreamMode,
    },
  });
}
