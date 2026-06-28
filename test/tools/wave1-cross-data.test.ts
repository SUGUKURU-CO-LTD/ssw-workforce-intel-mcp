/**
 * Wave 1 クロスデータツールのテスト。
 * Tests for Wave 1 cross-data tools.
 * Pengujian tool data silang Wave 1.
 */

import { describe, expect, it } from "vitest";
import { MinimumWageBundledCsvFetcher } from "../../src/adapters/minimum-wage-bundled-csv-fetcher.js";
import { ManualProductionStatsFetcher } from "../../src/adapters/production-stats-fetcher.js";
import { WageBundledCsvFetcher } from "../../src/adapters/wage-bundled-csv-fetcher.js";
import { registerFindSubsidiesForEmployer } from "../../src/tools/find-subsidies-for-employer.js";
import { registerGetAgriculturalOutput } from "../../src/tools/get-agricultural-output.js";
import { registerGetMinimumWagePremium } from "../../src/tools/get-minimum-wage-premium.js";
import { createFakeEngine, createFakeServer } from "../helpers.js";

describe("intel_get_agricultural_output", () => {
  const productionFetcher = new ManualProductionStatsFetcher();

  it("全都道府県の農業産出額を返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetAgriculturalOutput(server, engine, productionFetcher);

    const result = (await server.call("intel_get_agricultural_output", {})) as {
      structuredContent?: {
        rows: { prefecture: string; outputMillionYen: number }[];
        perSswAnalysis: unknown[] | null;
        metadata: { rowCount: number };
        attribution: { sourceId: string };
      };
    };
    const sc = result.structuredContent;
    expect(sc).toBeDefined();
    if (!sc) throw new Error("missing structuredContent");
    expect(sc.rows.length).toBe(47);
    expect(sc.metadata.rowCount).toBe(47);
    expect(sc.attribution.sourceId).toBe("maff-agriculture-output");
    const kagoshima = sc.rows.find((r) => r.prefecture === "鹿児島県");
    expect(kagoshima).toBeDefined();
    expect(kagoshima?.outputMillionYen).toBeGreaterThan(0);
  });

  it("指定県のみを返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetAgriculturalOutput(server, engine, productionFetcher);

    const result = (await server.call("intel_get_agricultural_output", {
      prefecture: "北海道",
    })) as {
      structuredContent?: {
        rows: { prefecture: string; outputMillionYen: number }[];
      };
    };
    const sc = result.structuredContent;
    expect(sc).toBeDefined();
    if (!sc) throw new Error("missing structuredContent");
    expect(sc.rows.length).toBe(1);
    expect(sc.rows[0]?.prefecture).toBe("北海道");
  });

  it("SSW人数との掛け合わせ分析を返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetAgriculturalOutput(server, engine, productionFetcher);

    const result = (await server.call("intel_get_agricultural_output", {
      includePerSswAnalysis: true,
    })) as {
      structuredContent?: {
        perSswAnalysis:
          | {
              prefecture: string;
              outputPerSswMillionYen: number | null;
              rank: number;
            }[]
          | null;
      };
    };
    const sc = result.structuredContent;
    expect(sc).toBeDefined();
    if (!sc) throw new Error("missing structuredContent");
    expect(sc.perSswAnalysis).not.toBeNull();
    if (sc.perSswAnalysis) {
      expect(sc.perSswAnalysis.length).toBeGreaterThan(0);
      expect(sc.perSswAnalysis[0]?.rank).toBe(1);
    }
  });

  it("productionFetcher が null のときエラーを返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetAgriculturalOutput(server, engine, null);

    const result = (await server.call("intel_get_agricultural_output", {})) as {
      isError?: boolean;
    };
    expect(result.isError).toBe(true);
  });
});

describe("intel_get_minimum_wage_premium", () => {
  const wageFetcher = new WageBundledCsvFetcher();
  const minWageFetcher = new MinimumWageBundledCsvFetcher();

  it("全都道府県のプレミアム率を返す", async () => {
    const engine = createFakeEngine(undefined, { wageInsightsFetcher: wageFetcher });
    const server = createFakeServer();
    registerGetMinimumWagePremium(server, engine, minWageFetcher);

    const result = (await server.call("intel_get_minimum_wage_premium", {})) as {
      structuredContent?: {
        rows: {
          prefecture: string;
          minimumWageYen: number;
          premiumRate: number | null;
          rank: number;
        }[];
        sswMonthlyWageYen: number | null;
        attribution: { sourceId: string };
      };
    };
    const sc = result.structuredContent;
    expect(sc).toBeDefined();
    if (!sc) throw new Error("missing structuredContent");
    expect(sc.rows.length).toBe(47);
    expect(sc.sswMonthlyWageYen).toBeGreaterThan(0);
    expect(sc.attribution.sourceId).toBe("mhlw-minimum-wage");
    const withPremium = sc.rows.filter((r) => r.premiumRate !== null);
    expect(withPremium.length).toBeGreaterThan(0);
    expect(withPremium[0]?.rank).toBe(1);
  });

  it("指定県のみを返す", async () => {
    const engine = createFakeEngine(undefined, { wageInsightsFetcher: wageFetcher });
    const server = createFakeServer();
    registerGetMinimumWagePremium(server, engine, minWageFetcher);

    const result = (await server.call("intel_get_minimum_wage_premium", {
      prefecture: "鹿児島県",
    })) as {
      structuredContent?: {
        rows: { prefecture: string }[];
      };
    };
    const sc = result.structuredContent;
    expect(sc).toBeDefined();
    if (!sc) throw new Error("missing structuredContent");
    expect(sc.rows.length).toBe(1);
    expect(sc.rows[0]?.prefecture).toBe("鹿児島県");
  });

  it("minimumWageFetcher が null のときエラーを返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetMinimumWagePremium(server, engine, null);

    const result = (await server.call("intel_get_minimum_wage_premium", {})) as {
      isError?: boolean;
    };
    expect(result.isError).toBe(true);
  });
});

describe("intel_find_subsidies_for_employer", () => {
  it("gatewayClient が null のとき degraded レスポンスを返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerFindSubsidiesForEmployer(server, engine, null);

    const result = (await server.call("intel_find_subsidies_for_employer", {
      industry: "農業",
    })) as {
      content?: { type: string; text: string }[];
    };
    expect(result.content).toBeDefined();
    if (!result.content) throw new Error("missing content");
    const parsed = JSON.parse(result.content[0]?.text ?? "{}");
    expect(parsed.degraded).toBe(true);
    expect(parsed.subsidies).toEqual([]);
  });

  it("モックゲートウェイで補助金を検索する", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();

    const mockGateway = {
      searchSubsidies: async () => ({
        success: true,
        data: {
          items: [
            { title: "農業経営基盤強化促進事業 外国人材活用支援", status: "accepting" },
            { title: "スマート農業推進補助金", status: "accepting" },
          ],
        },
        attribution: { source: "J-Grants", license: "CC BY 4.0" },
      }),
    };

    registerFindSubsidiesForEmployer(server, engine, mockGateway as never);

    const result = (await server.call("intel_find_subsidies_for_employer", {
      industry: "農業",
    })) as {
      structuredContent?: {
        subsidies: { title: string; relevanceScore: number }[];
        totalFound: number;
        attribution: { sourceId: string };
      };
    };
    const sc = result.structuredContent;
    expect(sc).toBeDefined();
    if (!sc) throw new Error("missing structuredContent");
    expect(sc.subsidies.length).toBeGreaterThan(0);
    expect(sc.attribution.sourceId).toBe("jgrants-public-mcp");
  });
});

describe("MinimumWageBundledCsvFetcher", () => {
  const fetcher = new MinimumWageBundledCsvFetcher();

  it("47都道府県のデータを読み込む", () => {
    expect(fetcher.rowCount).toBe(47);
  });

  it("特定県を検索できる", () => {
    const rows = fetcher.getByPrefecture("東京都");
    expect(rows.length).toBe(1);
    expect(rows[0]?.minimumWageYen).toBeGreaterThan(1000);
  });

  it("マップに変換できる", () => {
    const map = fetcher.toMap();
    expect(map.size).toBe(47);
    expect(map.get("鹿児島県")).toBeDefined();
  });
});

describe("ManualProductionStatsFetcher (with data)", () => {
  const fetcher = new ManualProductionStatsFetcher();

  it("全都道府県の農業産出額を返す", async () => {
    const snapshot = await fetcher.fetch({ industry: "農業" });
    expect(snapshot.rows.length).toBe(47);
    expect(snapshot.metadata.sourceId).toBe("maff-agriculture-output");
  });

  it("都道府県フィルタが効く", async () => {
    const snapshot = await fetcher.fetch({ prefecture: "鹿児島県" });
    expect(snapshot.rows.length).toBe(1);
    expect(snapshot.rows[0]?.prefecture).toBe("鹿児島県");
  });
});
