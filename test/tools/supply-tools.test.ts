/**
 * 供給系ツール（C2: Indonesian Supply / C4: Sending Org Capacity）のテスト。
 * Tests for supply tools (C2: Indonesian Supply / C4: Sending Org Capacity).
 * Pengujian untuk tool pasokan (C2: Pasokan Indonesia / C4: Kapasitas Org Pengirim).
 */

import path from "node:path";
import type { DataFetcher } from "../../src/core/index.js";
import { InMemoryCache, IntelEngine } from "../../src/core/index.js";
import type { SswStatsRow } from "../../src/types/intel.js";
import { describe, expect, it, vi } from "vitest";
import { NationalityResidentFetcher } from "../../src/adapters/nationality-resident-fetcher.js";
import { registerGetIndonesianSupply } from "../../src/tools/get-indonesian-supply.js";
import { registerGetSendingOrgCapacity } from "../../src/tools/get-sending-org-capacity.js";

// テスト用データディレクトリ（実際の seed データを使用）
// Test data directory (uses actual seed data)
// Direktori data pengujian (menggunakan data seed aktual)
const TEST_DATA_DIR = path.resolve(import.meta.dirname ?? ".", "../../src/data/sending-orgs");

const DEFAULT_ROWS: SswStatsRow[] = [
  { prefecture: "鹿児島県", industry: "農業", count: 2400, asOf: "2026-03-31" },
  { prefecture: "茨城県", industry: "農業", count: 1800, asOf: "2026-03-31" },
  { prefecture: "熊本県", industry: "農業", count: 1200, asOf: "2026-03-31" },
];

function createFakeEngine(rows: SswStatsRow[] = DEFAULT_ROWS): IntelEngine {
  const fetcher: DataFetcher = {
    fetchSswStats: async () => rows,
    fetchLaborStats: async () => [],
    fetchSupportOrgStats: async () => [],
  };
  return new IntelEngine({ dataFetcher: fetcher, cache: new InMemoryCache() });
}

function createFakeServer() {
  const registered: {
    name: string;
    handler: (...args: unknown[]) => unknown;
  }[] = [];
  return {
    registerTool: (name: string, _config: unknown, handler: (...args: unknown[]) => unknown) => {
      registered.push({ name, handler });
      return {
        name,
        enable: () => {},
        disable: () => {},
        update: () => {},
        remove: () => {},
      };
    },
    tool: (name: string, _desc: unknown, _schema: unknown, handler?: unknown) => {
      const h = typeof _schema === "function" ? _schema : handler;
      registered.push({ name, handler: h as (...args: unknown[]) => unknown });
    },
    call: async (name: string, args: unknown) => {
      const t = registered.find((r) => r.name === name);
      if (!t) throw new Error(`Tool ${name} not registered`);
      return t.handler(args, {});
    },
    registered,
  };
}

// ==========================================================================
// intel_get_indonesian_supply
// ==========================================================================

describe("intel_get_indonesian_supply", () => {
  it("正常系: フォールバック推計でインドネシア人 SSW データを返す / returns estimated Indonesian SSW data", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetIndonesianSupply(server as never, engine, null);

    const result = (await server.call("intel_get_indonesian_supply", {})) as {
      content: { text: string }[];
    };
    const data = JSON.parse(result.content[0].text);

    expect(data.totalIndonesianSsw).toBeGreaterThan(0);
    expect(data.byIndustry).toBeDefined();
    expect(Array.isArray(data.byIndustry)).toBe(true);
    expect(data.byPrefecture).toBeDefined();
    expect(Array.isArray(data.byPrefecture)).toBe(true);
    expect(data.confidence.overall).toBe("mixed");
    expect(data.confidence.perField.totalIndonesianSsw).toBe("estimated");
  });

  it("NationalityResidentFetcher 使用時は実データを返す / returns actual data when nationality fetcher available", async () => {
    const mockResponse = {
      GET_STATS_DATA: {
        RESULT: { STATUS: 0 },
        STATISTICAL_DATA: {
          DATA_INF: {
            VALUE: [
              {
                "@area": "46000",
                "@cat02": "001",
                "@cat03": "100",
                $: "1200",
                "@time": "2026-03-31",
              },
            ],
          },
        },
      },
    };
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("getStatsList")) {
        return {
          ok: true,
          json: async () => ({
            GET_STATS_LIST: {
              RESULT: { STATUS: 0 },
              DATALIST_INF: {
                NUMBER: 1,
                TABLE_INF: [{ "@id": "0003448238", TITLE: "在留外国人統計 国籍 特定技能" }],
              },
            },
          }),
        };
      }
      return {
        ok: true,
        json: async () => mockResponse,
      };
    }) as unknown as typeof fetch;

    const nationalityFetcher = new NationalityResidentFetcher({
      appId: "test",
      fetchFn: mockFetch,
    });

    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetIndonesianSupply(server as never, engine, nationalityFetcher);

    const result = (await server.call("intel_get_indonesian_supply", {})) as {
      content: { text: string }[];
    };
    const data = JSON.parse(result.content[0].text);

    expect(data.totalIndonesianSsw).toBe(1200);
    expect(data.confidence.perField.totalIndonesianSsw).toBe("actual");
  });

  it("出力に正しい構造が含まれる / output has correct structure", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetIndonesianSupply(server as never, engine, null);

    const result = (await server.call("intel_get_indonesian_supply", {})) as {
      content: { text: string }[];
    };
    const data = JSON.parse(result.content[0].text);

    expect(data).toHaveProperty("totalIndonesianSsw");
    expect(data).toHaveProperty("byIndustry");
    expect(data).toHaveProperty("byPrefecture");
    expect(data).toHaveProperty("growth");
    expect(data).toHaveProperty("testResults");
    expect(data).toHaveProperty("confidence");
    expect(data).toHaveProperty("attribution");
    expect(data.testResults).toHaveProperty("jftBasic");
    expect(data.testResults).toHaveProperty("sswAgriculture");
    expect(data.growth).toHaveProperty("threeYearCagr");
  });

  it("不正な入力は error を返す / returns error for invalid input", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetIndonesianSupply(server as never, engine, null);

    const result = (await server.call("intel_get_indonesian_supply", {
      unknownField: "x",
    })) as {
      content: { text: string }[];
      isError?: boolean;
    };
    const data = JSON.parse(result.content[0].text);
    expect(data.error).toBeDefined();
  });

  it("PII 検出で reject / rejects PII in input", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetIndonesianSupply(server as never, engine, null);

    const result = (await server.call("intel_get_indonesian_supply", {
      industry: "AB12345678CD",
    })) as {
      content: { text: string }[];
    };
    const data = JSON.parse(result.content[0].text);
    expect(data.error).toBe("PII detected in input");
  });

  it("出力に個人情報が含まれない / output contains no personal information", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetIndonesianSupply(server as never, engine, null);

    const result = (await server.call("intel_get_indonesian_supply", {})) as {
      content: { text: string }[];
    };
    const text = result.content[0].text;

    // 個人名・住所・電話番号等のパターンがないことを確認
    // Verify no personal name, address, or phone number patterns
    // Verifikasi tidak ada pola nama pribadi, alamat, atau nomor telepon
    expect(text).not.toMatch(/\d{3}-\d{4}-\d{4}/);
    expect(text).not.toMatch(/〒\d{3}-\d{4}/);
    expect(text).not.toMatch(/@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  });
});

// ==========================================================================
// intel_get_sending_org_capacity
// ==========================================================================

describe("intel_get_sending_org_capacity", () => {
  it("正常系: 送出機関キャパシティを返す / returns sending org capacity", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetSendingOrgCapacity(server as never, engine, TEST_DATA_DIR);

    const result = (await server.call("intel_get_sending_org_capacity", {})) as {
      content: { text: string }[];
    };
    const data = JSON.parse(result.content[0].text);

    expect(data.totalContractedOrgs).toBeGreaterThan(0);
    expect(data.totalAnnualCapacity).toBeGreaterThan(0);
    expect(data.bp2miApprovedTotal).toBeGreaterThan(0);
    expect(Array.isArray(data.byIndustry)).toBe(true);
  });

  it("分野フィルタが機能する / industry filter works", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetSendingOrgCapacity(server as never, engine, TEST_DATA_DIR);

    const result = (await server.call("intel_get_sending_org_capacity", {
      industry: "農業",
    })) as {
      content: { text: string }[];
    };
    const data = JSON.parse(result.content[0].text);

    expect(data.totalContractedOrgs).toBeGreaterThanOrEqual(1);
    for (const entry of data.byIndustry) {
      expect(entry.industry).toBe("農業");
    }
  });

  it("PII フリー: 個人名・住所・電話番号が出力されない / PII-free: no personal names, addresses, or phone numbers in output", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetSendingOrgCapacity(server as never, engine, TEST_DATA_DIR);

    const result = (await server.call("intel_get_sending_org_capacity", {})) as {
      content: { text: string }[];
    };
    const text = result.content[0].text;

    // orgName（送出機関名）がレスポンスに含まれていないことを確認
    // Verify orgName is not in the response
    // Verifikasi orgName tidak ada dalam respons
    expect(text).not.toContain("PT Nusantara");
    expect(text).not.toContain("PT Bali");
    expect(text).not.toContain("PT Surabaya");
    expect(text).not.toContain("orgName");
    expect(text).not.toContain("province");

    // 電話番号・メールアドレスのパターンがないことを確認
    // Verify no phone or email patterns
    // Verifikasi tidak ada pola telepon atau email
    expect(text).not.toMatch(/\d{3}-\d{4}-\d{4}/);
    expect(text).not.toMatch(/@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  });

  it("confidence 情報が含まれる / includes confidence information", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetSendingOrgCapacity(server as never, engine, TEST_DATA_DIR);

    const result = (await server.call("intel_get_sending_org_capacity", {})) as {
      content: { text: string }[];
    };
    const data = JSON.parse(result.content[0].text);

    expect(data.confidence).toBeDefined();
    expect(data.confidence.overall).toBe("actual");
    expect(data.confidence.perField).toBeDefined();
    expect(data.attribution).toBeDefined();
  });

  it("不正な入力は error を返す / returns error for invalid input", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetSendingOrgCapacity(server as never, engine, TEST_DATA_DIR);

    const result = (await server.call("intel_get_sending_org_capacity", {
      unknownField: "x",
    })) as {
      content: { text: string }[];
      isError?: boolean;
    };
    const data = JSON.parse(result.content[0].text);
    expect(data.error).toBeDefined();
  });

  it("データファイルが見つからない場合はエラーを返す / returns error when data files not found", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetSendingOrgCapacity(server as never, engine, "/nonexistent/path");

    const result = (await server.call("intel_get_sending_org_capacity", {})) as {
      content: { text: string }[];
      isError?: boolean;
    };
    const data = JSON.parse(result.content[0].text);
    expect(data.error).toBeDefined();
  });
});
