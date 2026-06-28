/**
 * intel_get_ssw_stats ツールのテスト。
 * Tests for intel_get_ssw_stats tool.
 * Pengujian tool intel_get_ssw_stats.
 */

import type { DataFetcher } from "../../src/core/index.js";
import { InMemoryCache, IntelEngine } from "../../src/core/index.js";
import type { SswStatsRow } from "../../src/types/intel.js";
import { describe, expect, it } from "vitest";
import { registerGetSswStats } from "../../src/tools/get-ssw-stats.js";

function createFakeEngine(rows: SswStatsRow[] = []): IntelEngine {
  const fetcher: DataFetcher = {
    fetchSswStats: async () => rows,
    fetchLaborStats: async () => [],
    fetchSupportOrgStats: async () => [],
  };
  return new IntelEngine({ dataFetcher: fetcher, cache: new InMemoryCache() });
}

// registerAppTool は server.registerTool を使う
// registerAppTool uses server.registerTool
// registerAppTool menggunakan server.registerTool
function createFakeServer() {
  const registered: { name: string; handler: (...args: unknown[]) => unknown }[] = [];
  return {
    registerTool: (name: string, _config: unknown, handler: (...args: unknown[]) => unknown) => {
      registered.push({ name, handler });
      return { name, enable: () => {}, disable: () => {}, update: () => {}, remove: () => {} };
    },
    call: async (name: string, args: unknown) => {
      const t = registered.find((r) => r.name === name);
      if (!t) throw new Error(`Tool ${name} not registered`);
      return t.handler(args, {});
    },
    registered,
  };
}

describe("intel_get_ssw_stats", () => {
  it("正常系: 農業の統計を返す / returns agricultural stats", async () => {
    const rows: SswStatsRow[] = [
      { prefecture: "鹿児島県", industry: "農業", count: 2400, asOf: "2026-03-31" },
    ];
    const engine = createFakeEngine(rows);
    const server = createFakeServer();
    registerGetSswStats(server, engine);

    const result = (await server.call("intel_get_ssw_stats", { industry: "農業" })) as {
      content: { text: string }[];
      structuredContent?: unknown;
    };
    const data = JSON.parse(result.content[0].text);
    expect(data.rows).toHaveLength(1);
    expect(data.rows[0].prefecture).toBe("鹿児島県");
    expect(data.rows[0].count).toBe(2400);
  });

  it("structuredContent が返る / returns structuredContent", async () => {
    const rows: SswStatsRow[] = [
      { prefecture: "鹿児島県", industry: "農業", count: 2400, asOf: "2026-03-31" },
    ];
    const engine = createFakeEngine(rows);
    const server = createFakeServer();
    registerGetSswStats(server, engine);

    const result = (await server.call("intel_get_ssw_stats", { industry: "農業" })) as {
      structuredContent?: { rows: unknown[] };
    };
    expect(result.structuredContent).toBeDefined();
    expect(result.structuredContent?.rows).toHaveLength(1);
  });

  it("attribution が付与される / attribution is attached", async () => {
    const rows: SswStatsRow[] = [
      { prefecture: "鹿児島県", industry: "農業", count: 2400, asOf: "2026-03-31" },
    ];
    const engine = createFakeEngine(rows);
    const server = createFakeServer();
    registerGetSswStats(server, engine);

    const result = (await server.call("intel_get_ssw_stats", { industry: "農業" })) as {
      structuredContent?: { attribution?: { source: string } };
    };
    expect(result.structuredContent?.attribution).toBeDefined();
    expect(result.structuredContent?.attribution?.source).toContain("出入国在留管理庁");
  });

  it("不正な入力は error を返す / returns error for invalid input", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetSswStats(server, engine);

    const result = (await server.call("intel_get_ssw_stats", { industry: "" })) as {
      content: { text: string }[];
    };
    const data = JSON.parse(result.content[0].text);
    expect(data.error).toBeDefined();
  });

  it("PII 検出で reject / rejects PII in input", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetSswStats(server, engine);

    const result = (await server.call("intel_get_ssw_stats", { industry: "AB12345678CD" })) as {
      content: { text: string }[];
    };
    const data = JSON.parse(result.content[0].text);
    expect(data.error).toBe("PII detected in input");
  });

  it("strict で未知フィールドを reject / rejects unknown fields", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetSswStats(server, engine);

    const result = (await server.call("intel_get_ssw_stats", {
      industry: "農業",
      secretData: "x",
    })) as { content: { text: string }[] };
    const data = JSON.parse(result.content[0].text);
    expect(data.error).toBeDefined();
  });
});
