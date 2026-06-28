/**
 * createMcpServer の基本構造テスト。
 * Basic structural tests for createMcpServer.
 * Pengujian struktur dasar createMcpServer.
 */

import type { DataFetcher, WageInsightsFetcher } from "../src/core/index.js";
import { InMemoryCache } from "../src/core/index.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMcpServer, UI_URIS } from "../src/mcp-server.js";

function createFakeFetcher(): DataFetcher {
  return {
    fetchSswStats: async () => [],
    fetchLaborStats: async () => [],
    fetchSupportOrgStats: async () => [],
  };
}

function createFakeWageFetcher(): WageInsightsFetcher {
  return {
    fetchWageByVisaStatus: async () => [],
    fetchWageByIndustry: async () => [],
    fetchWageByIndustryTenure: async () => [],
    latestVisaStatusYear: () => 2023,
    latestIndustryYear: () => 2023,
    latestIndustryTenureYear: () => 2023,
  };
}

describe("createMcpServer", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("MCP サーバーが構築される", () => {
    const fetcher = createFakeFetcher();
    const server = createMcpServer(fetcher, null);

    // McpServer が正常に構築されることを確認
    expect(server).toBeDefined();
    // McpServer インスタンスが tools/resources を内部に持つことを間接的に確認
    expect(typeof server.registerTool).toBe("function");
  });

  it("wageInsightsFetcher 指定時は賃金 3 ツールが登録される", () => {
    const registeredNames: string[] = [];
    vi.spyOn(McpServer.prototype, "registerTool").mockImplementation(function registerToolMock(
      this: McpServer,
      name: string,
    ) {
      registeredNames.push(name);
      return {
        name,
        enable: () => {},
        disable: () => {},
        update: () => {},
        remove: () => {},
      };
    });

    createMcpServer(
      createFakeFetcher(),
      null,
      null,
      null,
      null,
      { isCsvFallback: false },
      createFakeWageFetcher(),
    );

    expect(registeredNames).toContain("intel_get_wage_by_visa_status");
    expect(registeredNames).toContain("intel_get_wage_by_industry");
    expect(registeredNames).toContain("intel_get_wage_by_industry_tenure");
  });

  it("UI_URIS が正しい値を返す", () => {
    expect(UI_URIS.statsTable).toContain("stats-table.html");
    expect(UI_URIS.marketMap).toContain("market-map.html");
    expect(UI_URIS.gapDashboard).toContain("gap-dashboard.html");
    expect(UI_URIS.intelCommand).toContain("intel-command.html");
  });

  it("L2 キャッシュを渡した場合でも正常に動作する", () => {
    const fetcher = createFakeFetcher();
    const l2 = new InMemoryCache();
    const server = createMcpServer(fetcher, l2);
    expect(server).toBeDefined();
  });
});
