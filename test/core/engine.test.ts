/**
 * IntelEngine のテスト（DataFetcher mock + cache hit/miss）。
 * Tests for IntelEngine with mocked DataFetcher and cache behavior.
 * Pengujian IntelEngine dengan DataFetcher mock dan perilaku cache.
 */

import type { SswStatsRow } from "../../src/types/intel.js";
import { describe, expect, it, vi } from "vitest";
import { InMemoryCache } from "../../src/core/cache.js";
import type { DataFetcher, LaborStats, SupportOrgStats } from "../../src/core/data-fetcher.js";
import { IntelEngine } from "../../src/core/engine.js";

function createFakeDataFetcher(overrides?: Partial<DataFetcher>): DataFetcher {
  return {
    fetchSswStats:
      overrides?.fetchSswStats ??
      (async () =>
        [
          { prefecture: "鹿児島県", industry: "農業", count: 500, asOf: "2026-03-31" },
        ] satisfies SswStatsRow[]),
    fetchLaborStats:
      overrides?.fetchLaborStats ??
      (async () =>
        [
          {
            prefecture: "鹿児島県",
            totalWorkers: 30000,
            agriculturalWorkers: 12000,
            ageOver60Rate: 0.5,
          },
        ] satisfies LaborStats[]),
    fetchSupportOrgStats:
      overrides?.fetchSupportOrgStats ??
      (async () =>
        [
          { prefecture: "鹿児島県", registeredOrgCount: 8, populationPerOrg: 200000 },
        ] satisfies SupportOrgStats[]),
  };
}

describe("IntelEngine.getSswStats", () => {
  it("DataFetcher を呼び出して結果を返す / calls DataFetcher and returns result", async () => {
    const fetcher = createFakeDataFetcher();
    const engine = new IntelEngine({ dataFetcher: fetcher, cache: new InMemoryCache() });

    const result = await engine.getSswStats({ industry: "農業" });
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.prefecture).toBe("鹿児島県");
    expect(result.source).toBe("workforce-intel-data");
    expect(result.fetchedAt).toBeTruthy();
  });

  it("キャッシュヒット時は DataFetcher を呼ばない / does not call DataFetcher on cache hit", async () => {
    const fetchSswStats = vi.fn(
      async () =>
        [
          { prefecture: "鹿児島県", industry: "農業", count: 500, asOf: "2026-03-31" },
        ] satisfies SswStatsRow[],
    );
    const fetcher = createFakeDataFetcher({ fetchSswStats });
    const engine = new IntelEngine({ dataFetcher: fetcher, cache: new InMemoryCache() });

    await engine.getSswStats({ industry: "農業" });
    await engine.getSswStats({ industry: "農業" });

    expect(fetchSswStats).toHaveBeenCalledTimes(1);
  });

  it("異なるキーではキャッシュミス / different keys cause cache miss", async () => {
    const fetchSswStats = vi.fn(async () => [] satisfies SswStatsRow[]);
    const fetcher = createFakeDataFetcher({ fetchSswStats });
    const engine = new IntelEngine({ dataFetcher: fetcher, cache: new InMemoryCache() });

    await engine.getSswStats({ industry: "農業" });
    await engine.getSswStats({ industry: "漁業" });

    expect(fetchSswStats).toHaveBeenCalledTimes(2);
  });
});

describe("IntelEngine.findUnderservedRegions", () => {
  it("DataFetcher 3 メソッドを並行呼び出しして地域分析を返す / calls 3 fetcher methods in parallel", async () => {
    const fetcher = createFakeDataFetcher();
    const engine = new IntelEngine({ dataFetcher: fetcher, cache: new InMemoryCache() });

    const result = await engine.findUnderservedRegions({ industry: "農業" });
    expect(result.regions).toHaveLength(1);
    expect(result.regions[0]?.prefecture).toBe("鹿児島県");
    expect(result.regions[0]?.gapScore).toBeGreaterThanOrEqual(0);
    expect(result.regions[0]?.gapScore).toBeLessThanOrEqual(100);
    expect(result.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("キャッシュヒット時は DataFetcher を呼ばない / does not call DataFetcher on cache hit", async () => {
    const fetchLaborStats = vi.fn(
      async () =>
        [
          {
            prefecture: "鹿児島県",
            totalWorkers: 30000,
            agriculturalWorkers: 12000,
            ageOver60Rate: 0.5,
          },
        ] satisfies LaborStats[],
    );
    const fetcher = createFakeDataFetcher({ fetchLaborStats });
    const engine = new IntelEngine({ dataFetcher: fetcher, cache: new InMemoryCache() });

    await engine.findUnderservedRegions({ industry: "農業" });
    await engine.findUnderservedRegions({ industry: "農業" });

    expect(fetchLaborStats).toHaveBeenCalledTimes(1);
  });

  it("prefecture 指定で fetcher にパラメータを渡す / passes prefecture to fetcher", async () => {
    const fetchSswStats = vi.fn(
      async (params: { industry: string; prefecture?: string | undefined }) => {
        expect(params.prefecture).toBe("鹿児島県");
        return [] satisfies SswStatsRow[];
      },
    );
    const fetcher = createFakeDataFetcher({ fetchSswStats });
    const engine = new IntelEngine({ dataFetcher: fetcher, cache: new InMemoryCache() });

    await engine.findUnderservedRegions({ industry: "農業", prefecture: "鹿児島県" });
    expect(fetchSswStats).toHaveBeenCalled();
  });

  it("登録支援機関 registry がある場合は legacy 推計ではなく実集計を使う / uses support-org registry when available", async () => {
    const engine = new IntelEngine({
      dataFetcher: createFakeDataFetcher({
        fetchSupportOrgStats: async () => [
          { prefecture: "鹿児島県", registeredOrgCount: 99, populationPerOrg: 1000 },
        ],
      }),
      cache: new InMemoryCache(),
      supportOrgRegistryFetcher: {
        fetch: async () => ({
          metadata: {
            sourceId: "moj-support-org-registry",
            fetchedAt: new Date().toISOString(),
            periodStart: "2026-05-28",
            periodEnd: "2026-05-28",
            snapshotVersion: "test",
            rowCount: 2,
          },
          rows: [
            {
              orgId: "19登-000001",
              orgName: "テスト支援機関A",
              prefecture: "鹿児島県",
              prefCode: "46",
              supportedIndustries: ["全分野"],
              isActive: true,
            },
            {
              orgId: "19登-000002",
              orgName: "テスト支援機関B",
              prefecture: "鹿児島県",
              prefCode: "46",
              supportedIndustries: ["農業"],
              isActive: true,
            },
          ],
        }),
      },
    });

    const result = await engine.getCompetitionDensity({
      industry: "農業",
      prefecture: "鹿児島県",
    });

    expect(result.rows[0]?.supportOrgsCount).toBe(2);
    expect(result.confidence?.perField.supportOrgsCount).toBe("actual");
    expect(result.attribution?.sourceId).toBe("moj-support-org-registry");
  });
});

describe("IntelEngine.getIndustryGrowth", () => {
  it("時系列が 2 年以上あれば実 YoY と CAGR を計算する / computes YoY and CAGR with multi-year series", async () => {
    const fetcher: DataFetcher = {
      ...createFakeDataFetcher(),
      fetchSswStatsTimeSeries: async () => [
        { prefecture: "全国", industry: "介護", count: 16081, asOf: "2022-12-31" },
        { prefecture: "全国", industry: "介護", count: 28440, asOf: "2023-12-31" },
        { prefecture: "全国", industry: "介護", count: 44367, asOf: "2024-12-31" },
      ],
    };
    const engine = new IntelEngine({ dataFetcher: fetcher, cache: new InMemoryCache() });
    const result = await engine.getIndustryGrowth({
      industry: "介護",
      fromYear: 2022,
      toYear: 2024,
    });
    expect(result.rows).toHaveLength(3);
    expect(result.rows[0]).toMatchObject({ year: 2022, sswCount: 16081, yoyGrowthRate: null });
    expect(result.rows[1]?.yoyGrowthRate).toBeCloseTo((28440 - 16081) / 16081, 4);
    expect(result.rows[2]?.yoyGrowthRate).toBeCloseTo((44367 - 28440) / 28440, 4);
    expect(result.cagr).not.toBeNull();
    expect(result.cagr).toBeCloseTo((44367 / 16081) ** (1 / 2) - 1, 3);
  });

  it("時系列 fetcher が無いとスナップショット fallback で CAGR は null / falls back to snapshot when no time-series fetcher", async () => {
    const fetcher = createFakeDataFetcher({
      fetchSswStats: async () => [
        { prefecture: "鹿児島県", industry: "農業", count: 28240, asOf: "2024-12-31" },
      ],
    });
    const engine = new IntelEngine({ dataFetcher: fetcher, cache: new InMemoryCache() });
    const result = await engine.getIndustryGrowth({
      industry: "農業",
      fromYear: 2022,
      toYear: 2025,
    });
    expect(result.cagr).toBeNull();
    expect(result.rows.find((r) => r.year === 2025)?.sswCount).toBe(28240);
  });

  it("要求年範囲外の時系列行は除外する / excludes time-series rows outside fromYear/toYear", async () => {
    const fetcher: DataFetcher = {
      ...createFakeDataFetcher(),
      fetchSswStatsTimeSeries: async () => [
        { prefecture: "全国", industry: "介護", count: 939, asOf: "2020-12-31" },
        { prefecture: "全国", industry: "介護", count: 5155, asOf: "2021-12-31" },
        { prefecture: "全国", industry: "介護", count: 16081, asOf: "2022-12-31" },
        { prefecture: "全国", industry: "介護", count: 28440, asOf: "2023-12-31" },
        { prefecture: "全国", industry: "介護", count: 44367, asOf: "2024-12-31" },
      ],
    };
    const engine = new IntelEngine({ dataFetcher: fetcher, cache: new InMemoryCache() });
    const result = await engine.getIndustryGrowth({
      industry: "介護",
      fromYear: 2022,
      toYear: 2024,
    });
    expect(result.rows.map((r) => r.year)).toEqual([2022, 2023, 2024]);
    expect(result.rows[0]?.sswCount).toBe(16081);
  });

  it("時系列 fetcher が空配列を返したらスナップショットにフォールバック / empty time series falls back to snapshot", async () => {
    const fetcher: DataFetcher = {
      ...createFakeDataFetcher({
        fetchSswStats: async () => [
          { prefecture: "鹿児島県", industry: "農業", count: 100, asOf: "2024-12-31" },
        ],
      }),
      fetchSswStatsTimeSeries: async () => [],
    };
    const engine = new IntelEngine({ dataFetcher: fetcher, cache: new InMemoryCache() });
    const result = await engine.getIndustryGrowth({
      industry: "農業",
      fromYear: 2022,
      toYear: 2024,
    });
    expect(result.cagr).toBeNull();
    expect(result.rows.at(-1)?.sswCount).toBe(100);
  });
});

describe("IntelEngine.getWageByVisaStatus", () => {
  it("年次ごとに YoY と CAGR を算出する / computes YoY and CAGR per visa status", async () => {
    let observedToYear: number | undefined;
    const wageInsightsFetcher = {
      fetchWageByVisaStatus: async (params: { toYear?: number | undefined }) => {
        observedToYear = params.toYear;
        return [
          {
            year: 2020,
            visaStatus: "ssw" as const,
            monthlyWageYen: 174600,
            ageAvgYears: 28.3,
            tenureAvgYears: 2.1,
            yoyGrowthRate: null,
          },
          {
            year: 2021,
            visaStatus: "ssw" as const,
            monthlyWageYen: 194900,
            ageAvgYears: 28.0,
            tenureAvgYears: 2.0,
            yoyGrowthRate: null,
          },
          {
            year: 2022,
            visaStatus: "ssw" as const,
            monthlyWageYen: 205700,
            ageAvgYears: 28.5,
            tenureAvgYears: 2.2,
            yoyGrowthRate: null,
          },
        ];
      },
      fetchWageByIndustry: async () => [],
      fetchWageByIndustryTenure: async () => [],
      latestVisaStatusYear: () => 2023,
      latestIndustryYear: () => 2023,
      latestIndustryTenureYear: () => 2023,
    };
    const engine = new IntelEngine({
      dataFetcher: createFakeDataFetcher(),
      cache: new InMemoryCache(),
      wageInsightsFetcher,
    });
    const result = await engine.getWageByVisaStatus({ visaStatus: "ssw" });
    expect(observedToYear).toBe(2023);
    expect(result.rows).toHaveLength(3);
    expect(result.rows[0]?.yoyGrowthRate).toBeNull();
    expect(result.rows[1]?.yoyGrowthRate).toBeCloseTo((194900 - 174600) / 174600, 3);
    expect(result.rows[2]?.yoyGrowthRate).toBeCloseTo((205700 - 194900) / 194900, 3);
    // CAGR over 2 year span: (205700/174600)^(1/2) - 1 ≈ 0.0852
    expect(result.cagrByVisaStatus.ssw).toBeCloseTo(0.0852, 2);
  });

  it("WageInsightsFetcher 未設定時は明確にエラー / throws when fetcher missing", async () => {
    const engine = new IntelEngine({
      dataFetcher: createFakeDataFetcher(),
      cache: new InMemoryCache(),
    });
    await expect(engine.getWageByVisaStatus({})).rejects.toThrow();
  });
});

describe("IntelEngine.getWageByIndustry / getWageByIndustryTenure", () => {
  it("最新年スナップショットを返却 / returns latest year snapshot", async () => {
    const wageInsightsFetcher = {
      fetchWageByVisaStatus: async () => [],
      fetchWageByIndustry: async () => [
        {
          industry: "建設業",
          monthlyWageYen: 226900,
          estimatedAnnualIncomeYen: 226900 * 12,
          ageAvgYears: 29.3,
          tenureAvgYears: 2.3,
          year: 2023,
        },
      ],
      fetchWageByIndustryTenure: async () => [
        {
          industry: "産業計",
          tenureBand: "0" as const,
          monthlyWageYen: 274500,
          annualBonusYen: null,
          estimatedAnnualIncomeYen: null,
          year: 2023,
        },
      ],
      latestVisaStatusYear: () => 2023,
      latestIndustryYear: () => 2023,
      latestIndustryTenureYear: () => 2023,
    };
    const engine = new IntelEngine({
      dataFetcher: createFakeDataFetcher(),
      cache: new InMemoryCache(),
      wageInsightsFetcher,
    });

    const industry = await engine.getWageByIndustry({});
    expect(industry.year).toBe(2023);
    expect(industry.rows[0]?.industry).toBe("建設業");

    const tenure = await engine.getWageByIndustryTenure({});
    expect(tenure.year).toBe(2023);
    expect(tenure.rows[0]?.tenureBand).toBe("0");
  });
});

describe("InMemoryCache", () => {
  it("TTL 超過でキャッシュが無効になる / cache expires after TTL", async () => {
    const cache = new InMemoryCache();
    await cache.set("key", "value", 1);
    await new Promise((r) => setTimeout(r, 5));
    const result = await cache.get<string>("key");
    expect(result).toBeUndefined();
  });

  it("TTL 内ではキャッシュが有効 / cache is valid within TTL", async () => {
    const cache = new InMemoryCache();
    await cache.set("key", { data: 42 }, 60000);
    const result = await cache.get<{ data: number }>("key");
    expect(result).toEqual({ data: 42 });
  });
});
