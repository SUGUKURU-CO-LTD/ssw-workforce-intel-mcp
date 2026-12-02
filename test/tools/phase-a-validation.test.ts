/**
 * Phase A 検証テスト: fetcher 接続 + 偽推計排除 + confidence 経路。
 * Phase A validation tests: fetcher connection + dummy estimate removal + confidence paths.
 * Tes validasi Phase A: koneksi fetcher + penghapusan estimasi palsu + jalur confidence.
 */

import type { DataFetcher, IntelDataFetchers } from "../../src/core/index.js";
import { InMemoryCache, IntelEngine } from "../../src/core/index.js";
import type { SswStatsRow } from "../../src/types/intel.js";
import { describe, expect, it } from "vitest";
import { registerFindBranchCandidatesV2 } from "../../src/tools/find-branch-candidates-v2.js";
import { registerForecastSswDemand } from "../../src/tools/forecast-ssw-demand.js";
import { registerGetCompetitionDensity } from "../../src/tools/get-competition-density.js";
import { createFakeEngine, createFakeServer, DEFAULT_ROWS } from "../helpers.js";

/**
 * v2 Fetcher 付きのエンジンを構築する。
 * Build engine with v2 fetchers.
 * Membangun mesin dengan fetcher v2.
 */
function createEngineWithFetchers(rows: SswStatsRow[] = DEFAULT_ROWS): IntelEngine {
  const fetcher: DataFetcher = {
    fetchSswStats: async () => rows,
    fetchLaborStats: async () => [],
    fetchSupportOrgStats: async () => [],
  };

  const dataFetchers: IntelDataFetchers = {
    residents: {
      fetch: async () => ({
        metadata: {
          sourceId: "test-residents",
          fetchedAt: new Date().toISOString(),
          periodStart: "2025-01-01",
          periodEnd: "2025-12-31",
          snapshotVersion: "test",
          rowCount: rows.length,
        },
        rows: rows.map((r) => ({
          prefecture: r.prefecture,
          prefCode: "00",
          industry: r.industry,
          count: Math.round(r.count * 0.85),
          asOf: "2025-03-31",
        })),
      }),
    },
    exams: {
      fetch: async () => ({
        metadata: {
          sourceId: "test-exams",
          fetchedAt: new Date().toISOString(),
          periodStart: "2025-01-01",
          periodEnd: "2025-12-31",
          snapshotVersion: "test",
          rowCount: 1,
        },
        rows: [
          {
            industry: "農業",
            examType: "skills" as const,
            country: "インドネシア",
            period: "2025-Q4",
            applicants: 1000,
            passers: 700,
            passRate: 0.7,
          },
        ],
      }),
    },
    wages: {
      fetch: async () => ({
        metadata: {
          sourceId: "test-wages",
          fetchedAt: new Date().toISOString(),
          periodStart: "2025-01-01",
          periodEnd: "2025-12-31",
          snapshotVersion: "test",
          rowCount: 2,
        },
        rows: [
          {
            prefecture: "鹿児島県",
            prefCode: "46",
            industry: "農業",
            averageMonthlyWage: 198,
            year: 2025,
          },
          {
            prefecture: "茨城県",
            prefCode: "08",
            industry: "農業",
            averageMonthlyWage: 215,
            year: 2025,
          },
        ],
      }),
    },
    jobOpenings: {
      fetch: async () => ({
        metadata: {
          sourceId: "test-job-openings",
          fetchedAt: new Date().toISOString(),
          periodStart: "2026-01-01",
          periodEnd: "2026-05-31",
          snapshotVersion: "test",
          rowCount: 2,
        },
        rows: [
          {
            prefecture: "鹿児島県",
            prefCode: "46",
            industry: "農業",
            activeJobOpenings: 350,
            jobToApplicantRatio: 1.42,
            month: "2026-04",
          },
          {
            prefecture: "茨城県",
            prefCode: "08",
            industry: "農業",
            activeJobOpenings: 280,
            jobToApplicantRatio: 1.15,
            month: "2026-04",
          },
        ],
      }),
    },
    production: {
      fetch: async () => ({
        metadata: {
          sourceId: "test-production",
          fetchedAt: new Date().toISOString(),
          periodStart: "2024-01-01",
          periodEnd: "2024-12-31",
          snapshotVersion: "2024",
          rowCount: 2,
        },
        rows: [
          {
            prefecture: "鹿児島県",
            prefCode: "46",
            industry: "農業",
            metric: "農業産出額",
            value: 525_300,
            unit: "百万円",
            year: 2024,
          },
          {
            prefecture: "茨城県",
            prefCode: "08",
            industry: "農業",
            metric: "農業産出額",
            value: 511_100,
            unit: "百万円",
            year: 2024,
          },
          {
            prefecture: "熊本県",
            prefCode: "43",
            industry: "農業",
            metric: "農業産出額",
            value: 369_200,
            unit: "百万円",
            year: 2024,
          },
        ],
      }),
    },
    supportOrgs: {
      fetch: async () => ({
        metadata: {
          sourceId: "test-support-orgs",
          fetchedAt: new Date().toISOString(),
          periodStart: "2026-01-01",
          periodEnd: "2026-09-30",
          snapshotVersion: "2026-09",
          rowCount: 3,
        },
        rows: [
          {
            regNumber: "19登-000001",
            orgName: "テスト支援機関鹿児島",
            prefecture: "鹿児島県",
            prefCode: "46",
            supportedIndustries: ["農業"],
            supportedLanguages: ["インドネシア語"],
            isActive: true,
          },
          {
            regNumber: "19登-000002",
            orgName: "テスト支援機関茨城",
            prefecture: "茨城県",
            prefCode: "08",
            supportedIndustries: ["農業"],
            supportedLanguages: ["インドネシア語"],
            isActive: true,
          },
          {
            regNumber: "19登-000003",
            orgName: "テスト支援機関熊本",
            prefecture: "熊本県",
            prefCode: "43",
            supportedIndustries: ["農業"],
            supportedLanguages: ["インドネシア語"],
            isActive: true,
          },
        ],
      }),
    },
  };

  return new IntelEngine({
    dataFetcher: fetcher,
    cache: new InMemoryCache(),
    dataFetchers,
  });
}

describe("Phase A: Engine v2 fetcher integration", () => {
  it("engine.dataFetchers は IntelDataFetchers を返す", () => {
    const engine = createEngineWithFetchers();
    expect(engine.dataFetchers).toBeDefined();
    expect(engine.dataFetchers?.residents).toBeDefined();
    expect(engine.dataFetchers?.exams).toBeDefined();
    expect(engine.dataFetchers?.wages).toBeDefined();
    expect(engine.dataFetchers?.jobOpenings).toBeDefined();
  });

  it("engine.dataFetchers は未設定時に null を返す", () => {
    const engine = createFakeEngine();
    expect(engine.dataFetchers).toBeNull();
  });
});

describe("Phase A: dispatchCompaniesEstimate の駆逐", () => {
  it("getCompetitionDensity は dispatchCompaniesActual: null を返す", async () => {
    const engine = createFakeEngine();
    const result = await engine.getCompetitionDensity({ industry: "農業" });
    for (const row of result.rows) {
      expect(row.dispatchCompaniesActual).toBeNull();
      expect(row).not.toHaveProperty("dispatchCompaniesEstimate");
    }
  });
});

describe("Phase A: previousCount * 0.85 の排除", () => {
  it("forecast は v2 fetcher 接続時に実データの前年値を使う", async () => {
    const engine = createEngineWithFetchers();
    const server = createFakeServer();
    registerForecastSswDemand(server as never, engine);

    const result = await server.call("intel_forecast_ssw_demand", {
      industry: "農業",
    });
    const output = JSON.parse((result as { content: { text: string }[] }).content[0].text);
    expect(output.degraded).toBe(false);
    expect(output.degradedReasons).toEqual([]);
  });

  it("forecast は v2 fetcher 未接続時に degraded: true を返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerForecastSswDemand(server as never, engine);

    const result = await server.call("intel_forecast_ssw_demand", {
      industry: "農業",
    });
    const output = JSON.parse((result as { content: { text: string }[] }).content[0].text);
    expect(output.degraded).toBe(true);
    expect(output.degradedReasons.length).toBeGreaterThan(0);
  });
});

describe("Phase A: confidence 経路", () => {
  it("forecast の confidence.perField.previousCount は fetcher 接続時 actual", async () => {
    const engine = createEngineWithFetchers();
    const server = createFakeServer();
    registerForecastSswDemand(server as never, engine);

    const result = await server.call("intel_forecast_ssw_demand", {
      industry: "農業",
    });
    const output = JSON.parse((result as { content: { text: string }[] }).content[0].text);
    expect(output.confidence).toBeDefined();
    expect(output.confidence.perField.previousCount).toBe("actual");
    expect(output.confidence.perField.currentCount).toBe("actual");
  });

  it("forecast の confidence.perField.previousCount は未接続時 missing かつ合成0.85を使わない", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerForecastSswDemand(server as never, engine);

    const result = await server.call("intel_forecast_ssw_demand", {
      industry: "農業",
    });
    const output = JSON.parse((result as { content: { text: string }[] }).content[0].text);
    expect(output.confidence.perField.previousCount).toBe("missing");
    expect(output.forecasts).toEqual([]);
    expect(output.degraded).toBe(true);
  });
});

describe("Phase A: branch-candidates-v2 の偽倍数排除", () => {
  it("v2 fetcher 接続時に実データを使いスコアを計算する", async () => {
    const engine = createEngineWithFetchers();
    const server = createFakeServer();
    registerFindBranchCandidatesV2(server as never, engine);

    const result = await server.call("intel_find_branch_candidates_v2", {
      industry: "農業",
      topN: 5,
      minScore: 0,
    });
    const output = JSON.parse((result as { content: { text: string }[] }).content[0].text);
    expect(output.confidence).toBeDefined();
    expect(output.confidence.perField.activeJobOpenings).toBe("actual");
    expect(output.confidence.perField.averageWage).toBe("actual");
    expect(output.degraded).toBe(false);
  });

  it("v2 fetcher 未接続時に degraded を返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerFindBranchCandidatesV2(server as never, engine);

    const result = await server.call("intel_find_branch_candidates_v2", {
      industry: "農業",
      topN: 5,
      minScore: 0,
    });
    const output = JSON.parse((result as { content: { text: string }[] }).content[0].text);
    expect(output.degraded).toBe(true);
    expect(output.degradedReasons.length).toBeGreaterThan(0);
    expect(output.confidence.perField.activeJobOpenings).toBe("missing");
  });
});
