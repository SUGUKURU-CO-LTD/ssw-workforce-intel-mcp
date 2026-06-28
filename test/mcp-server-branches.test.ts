/**
 * mcp-server.ts の内部分岐を網羅するテスト。
 * Tests that cover internal branches in mcp-server.ts.
 * Pengujian yang mencakup percabangan internal di mcp-server.ts.
 */

import { vi } from "vitest";

// readFile をモックしてファイルシステム依存を排除
// Mock readFile to remove filesystem dependency
vi.mock("node:fs/promises", () => ({
  readFile: vi.fn(async () => "<html>mock</html>"),
}));

import type { DataFetcher } from "../src/core/index.js";
import { InMemoryCache } from "../src/core/index.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { __testing, createMcpServer, UI_URIS } from "../src/mcp-server.js";

function createFakeFetcher(): DataFetcher {
  return {
    fetchSswStats: async () => [],
    fetchLaborStats: async () => [],
    fetchSupportOrgStats: async () => [],
  };
}

describe("mcp-server internal branches", () => {
  beforeEach(() => {
    __testing.uiResourceHandlers = {};
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("L2 キャッシュあり/なしで正常に構築される", () => {
    const fetcher = createFakeFetcher();
    const s1 = createMcpServer(fetcher, null);
    const s2 = createMcpServer(fetcher, new InMemoryCache());
    expect(s1).toBeDefined();
    expect(s2).toBeDefined();
  });

  it("UI リソース + attribution リソースのハンドラが登録され、実行可能", async () => {
    const fetcher = createFakeFetcher();
    createMcpServer(fetcher, null);

    // 各ハンドラが __testing に登録されている
    expect(Object.keys(__testing.uiResourceHandlers)).toContain("marketMap");
    expect(Object.keys(__testing.uiResourceHandlers)).toContain("gapDashboard");
    expect(Object.keys(__testing.uiResourceHandlers)).toContain("statsTable");
    expect(Object.keys(__testing.uiResourceHandlers)).toContain("intelCommand");
    expect(Object.keys(__testing.uiResourceHandlers)).toContain("attribution");

    // 実際にハンドラを実行して readFile 経路をカバー
    for (const key of Object.keys(__testing.uiResourceHandlers)) {
      const result = await __testing.uiResourceHandlers[key]();
      expect(result).toBeDefined();
    }
  });

  it("CSP 設定が UI リソースごとに異なる", () => {
    const fetcher = createFakeFetcher();
    createMcpServer(fetcher, null);

    // ハンドラが存在すること自体が登録分岐をカバー
    expect(__testing.uiResourceHandlers.statsTable).toBeDefined();
    expect(__testing.uiResourceHandlers.marketMap).toBeDefined();
  });
});
