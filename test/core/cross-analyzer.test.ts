/**
 * calculateGap 純粋関数のゴールデンテスト。
 * Golden tests for the calculateGap pure function.
 * Pengujian golden untuk fungsi murni calculateGap.
 */

import type { SswStatsRow } from "../../src/types/intel.js";
import { describe, expect, it } from "vitest";
import { calculateGap } from "../../src/core/cross-analyzer.js";
import type { LaborStats, SupportOrgStats } from "../../src/core/data-fetcher.js";

describe("calculateGap", () => {
  const baseLaborStats: LaborStats[] = [
    {
      prefecture: "鹿児島県",
      totalWorkers: 50000,
      agriculturalWorkers: 20000,
      ageOver60Rate: 0.55,
    },
    { prefecture: "東京都", totalWorkers: 500000, agriculturalWorkers: 5000, ageOver60Rate: 0.15 },
  ];

  const baseSswStats: SswStatsRow[] = [
    { prefecture: "鹿児島県", industry: "農業", count: 800, asOf: "2026-03-31" },
    { prefecture: "東京都", industry: "農業", count: 200, asOf: "2026-03-31" },
  ];

  const baseSupportOrgStats: SupportOrgStats[] = [
    { prefecture: "鹿児島県", registeredOrgCount: 5, populationPerOrg: 300000 },
    { prefecture: "東京都", registeredOrgCount: 150, populationPerOrg: 90000 },
  ];

  it("鹿児島が東京よりも gapScore が高い / Kagoshima has higher gapScore than Tokyo", () => {
    const regions = calculateGap(baseLaborStats, baseSswStats, baseSupportOrgStats);
    const kagoshima = regions.find((r) => r.prefecture === "鹿児島県");
    const tokyo = regions.find((r) => r.prefecture === "東京都");
    expect(kagoshima).toBeDefined();
    expect(tokyo).toBeDefined();
    expect(kagoshima?.gapScore).toBeGreaterThan(tokyo?.gapScore);
  });

  it("結果が gapScore 降順でソートされる / results are sorted by gapScore desc", () => {
    const regions = calculateGap(baseLaborStats, baseSswStats, baseSupportOrgStats);
    for (let i = 1; i < regions.length; i++) {
      expect(regions[i - 1]?.gapScore).toBeGreaterThanOrEqual(regions[i]?.gapScore);
    }
  });

  it("gapScore は 0-100 の範囲 / gapScore is within 0-100", () => {
    const regions = calculateGap(baseLaborStats, baseSswStats, baseSupportOrgStats);
    for (const r of regions) {
      expect(r.gapScore).toBeGreaterThanOrEqual(0);
      expect(r.gapScore).toBeLessThanOrEqual(100);
    }
  });

  it("空の入力で空配列を返す / returns empty array for empty input", () => {
    const regions = calculateGap([], [], []);
    expect(regions).toEqual([]);
  });

  it("SSW データがない都道府県は高い gapScore を取得 / prefecture with no SSW data gets high gapScore", () => {
    const labor: LaborStats[] = [
      { prefecture: "宮崎県", totalWorkers: 30000, agriculturalWorkers: 15000, ageOver60Rate: 0.6 },
    ];
    const regions = calculateGap(labor, [], []);
    expect(regions[0]?.gapScore).toBeGreaterThan(50);
  });

  it("foreignDependencyRate は小数4桁で丸められる / foreignDependencyRate is rounded to 4 decimals", () => {
    const regions = calculateGap(baseLaborStats, baseSswStats, baseSupportOrgStats);
    for (const r of regions) {
      const decimals = r.foreignDependencyRate.toString().split(".")[1]?.length ?? 0;
      expect(decimals).toBeLessThanOrEqual(4);
    }
  });

  it("rationale に高齢化率を含む / rationale includes aging rate for high-aging prefecture", () => {
    const regions = calculateGap(baseLaborStats, baseSswStats, baseSupportOrgStats);
    const kagoshima = regions.find((r) => r.prefecture === "鹿児島県");
    expect(kagoshima?.rationale).toContain("高齢化率");
  });

  it("totalWorkers が 0 の場合 gapScore は低い / gapScore is low when totalWorkers is 0", () => {
    const labor: LaborStats[] = [
      { prefecture: "テスト県", totalWorkers: 0, agriculturalWorkers: 0, ageOver60Rate: 0 },
    ];
    const regions = calculateGap(labor, [], []);
    expect(regions[0]?.gapScore).toBeLessThanOrEqual(50);
  });
});
