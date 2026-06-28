/**
 * intel_find_underserved_regions ツールのテスト。
 * Tests for intel_find_underserved_regions tool.
 * Pengujian tool intel_find_underserved_regions.
 */

import type { DataFetcher, LaborStats, SupportOrgStats } from "../../src/core/index.js";
import { InMemoryCache, IntelEngine } from "../../src/core/index.js";
import type { SswStatsRow } from "../../src/types/intel.js";
import { describe, expect, it } from "vitest";
import { registerFindUnderservedRegions } from "../../src/tools/find-underserved-regions.js";

function createFakeEngine(): IntelEngine {
  const fetcher: DataFetcher = {
    fetchSswStats: async () =>
      [
        { prefecture: "鹿児島県", industry: "農業", count: 800, asOf: "2026-03-31" },
      ] satisfies SswStatsRow[],
    fetchLaborStats: async () =>
      [
        {
          prefecture: "鹿児島県",
          totalWorkers: 70000,
          agriculturalWorkers: 28000,
          ageOver60Rate: 0.55,
        },
      ] satisfies LaborStats[],
    fetchSupportOrgStats: async () =>
      [
        { prefecture: "鹿児島県", registeredOrgCount: 5, populationPerOrg: 300000 },
      ] satisfies SupportOrgStats[],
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

describe("intel_find_underserved_regions", () => {
  it("正常系: 地域分析を返す / returns region analysis", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerFindUnderservedRegions(server, engine);

    const result = (await server.call("intel_find_underserved_regions", { industry: "農業" })) as {
      content: { text: string }[];
    };
    const data = JSON.parse(result.content[0].text);
    expect(data.regions).toHaveLength(1);
    expect(data.regions[0].prefecture).toBe("鹿児島県");
    expect(data.regions[0].gapScore).toBeGreaterThanOrEqual(0);
    expect(data.regions[0].gapScore).toBeLessThanOrEqual(100);
    expect(data.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("structuredContent が返る / returns structuredContent", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerFindUnderservedRegions(server, engine);

    const result = (await server.call("intel_find_underserved_regions", { industry: "農業" })) as {
      structuredContent?: { regions: unknown[] };
    };
    expect(result.structuredContent).toBeDefined();
    expect(result.structuredContent?.regions).toHaveLength(1);
  });

  it("attribution が付与される / attribution is attached", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerFindUnderservedRegions(server, engine);

    const result = (await server.call("intel_find_underserved_regions", { industry: "農業" })) as {
      structuredContent?: { attribution?: { source: string; note: string } };
    };
    expect(result.structuredContent?.attribution).toBeDefined();
    expect(result.structuredContent?.attribution?.source).toBeTruthy();
    expect(result.structuredContent?.attribution?.note).toBe("農業");
  });

  it("prefecture 絞り込みを受理 / accepts prefecture filter", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerFindUnderservedRegions(server, engine);

    const result = (await server.call("intel_find_underserved_regions", {
      industry: "農業",
      prefecture: "鹿児島県",
    })) as { content: { text: string }[] };
    const data = JSON.parse(result.content[0].text);
    expect(data.regions).toBeDefined();
  });

  it("PII 検出で reject / rejects PII in input", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerFindUnderservedRegions(server, engine);

    const result = (await server.call("intel_find_underserved_regions", {
      industry: "TK1234567",
    })) as { content: { text: string }[] };
    const data = JSON.parse(result.content[0].text);
    expect(data.error).toBe("PII detected in input");
  });

  it("不正入力は error を返す / returns error for invalid input", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerFindUnderservedRegions(server, engine);

    const result = (await server.call("intel_find_underserved_regions", {})) as {
      content: { text: string }[];
    };
    const data = JSON.parse(result.content[0].text);
    expect(data.error).toBeDefined();
  });
});
