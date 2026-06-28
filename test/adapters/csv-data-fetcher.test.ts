/**
 * CsvDataFetcher のテスト。
 * Tests for CsvDataFetcher.
 * Pengujian CsvDataFetcher.
 */

import { describe, expect, it } from "vitest";
import { CsvDataFetcher } from "../../src/adapters/csv-data-fetcher.js";

describe("CsvDataFetcher", () => {
  it("SSW 統計 CSV を正しくパースする", async () => {
    const fetcher = new CsvDataFetcher();
    const rows = await fetcher.fetchSswStats({ industry: "農業" });

    expect(Array.isArray(rows)).toBe(true);
    if (rows.length > 0) {
      expect(rows[0]).toHaveProperty("prefecture");
      expect(rows[0]).toHaveProperty("count");
    }
  });

  it("存在しない分野でも空配列を返す", async () => {
    const fetcher = new CsvDataFetcher();
    const rows = await fetcher.fetchSswStats({ industry: "宇宙産業" });
    expect(rows).toEqual([]);
  });

  it("fetchSswStatsTimeSeries が過年度バンドル CSV から時系列を返す / Returns historical CSV time series", async () => {
    const fetcher = new CsvDataFetcher();
    const rows = await fetcher.fetchSswStatsTimeSeries({
      industry: "介護",
      fromYear: 2022,
      toYear: 2024,
    });
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows.every((r) => r.industry === "介護")).toBe(true);
    expect(rows.every((r) => r.prefecture === "全国")).toBe(true);
  });

  it("fetchSswStatsTimeSeries は prefecture 指定時に空配列を返す / Returns empty when prefecture specified", async () => {
    const fetcher = new CsvDataFetcher();
    const rows = await fetcher.fetchSswStatsTimeSeries({
      industry: "介護",
      prefecture: "東京都",
      fromYear: 2022,
      toYear: 2024,
    });
    expect(rows).toEqual([]);
  });
});
