/**
 * WageBundledCsvFetcher の契約テスト。
 * Contract tests for WageBundledCsvFetcher.
 * Pengujian kontrak untuk WageBundledCsvFetcher.
 */

import { describe, expect, it } from "vitest";
import { WageBundledCsvFetcher } from "../../src/adapters/wage-bundled-csv-fetcher.js";

describe("WageBundledCsvFetcher (bundled data)", () => {
  it("在留資格別の年次推移を読み込む / Loads visa-status time series", async () => {
    const fetcher = new WageBundledCsvFetcher();
    const rows = await fetcher.fetchWageByVisaStatus({
      visaStatus: "ssw",
      fromYear: 2020,
      toYear: 2023,
    });
    expect(rows.length).toBeGreaterThanOrEqual(4);
    expect(rows.every((r) => r.visaStatus === "ssw")).toBe(true);
    // ascending year order
    for (let i = 1; i < rows.length; i++) {
      const prev = rows[i - 1];
      const cur = rows[i];
      if (prev && cur) {
        expect(cur.year).toBeGreaterThanOrEqual(prev.year);
      }
    }
    // sanity check: SSW 2020 monthly wage should be ≥ 100,000 yen
    const r2020 = rows.find((r) => r.year === 2020);
    expect(r2020).toBeDefined();
    expect(r2020?.monthlyWageYen).toBeGreaterThan(100000);
  });

  it("年範囲を絞り込む / Filters by year range", async () => {
    const fetcher = new WageBundledCsvFetcher();
    const rows = await fetcher.fetchWageByVisaStatus({
      visaStatus: "technical_intern",
      fromYear: 2022,
      toYear: 2023,
    });
    expect(rows.length).toBe(2);
    expect(rows.every((r) => r.year >= 2022 && r.year <= 2023)).toBe(true);
  });

  it("外国人産業別賃金の最新年スナップショットを返す / Foreign industry wage latest", async () => {
    const fetcher = new WageBundledCsvFetcher();
    const rows = await fetcher.fetchWageByIndustry({});
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.year === fetcher.latestIndustryYear())).toBe(true);
    // sorted by monthlyWageYen DESC
    for (let i = 1; i < rows.length; i++) {
      const prev = rows[i - 1];
      const cur = rows[i];
      if (prev && cur) {
        expect(cur.monthlyWageYen).toBeLessThanOrEqual(prev.monthlyWageYen);
      }
    }
  });

  it("業界×勤続年数 CSV から産業計の行を返す / Industry-tenure: returns 産業計 rows", async () => {
    const fetcher = new WageBundledCsvFetcher();
    const rows = await fetcher.fetchWageByIndustryTenure({ industry: "産業計" });
    expect(rows.length).toBeGreaterThanOrEqual(5);
    expect(rows.every((r) => r.industry === "産業計")).toBe(true);
    // tenure bands cover 0 / 1-4 / 5-9 / 10-14 / 15-19
    const bands = new Set(rows.map((r) => r.tenureBand));
    expect(bands.has("0")).toBe(true);
    expect(bands.has("1-4")).toBe(true);
    expect(bands.has("5-9")).toBe(true);
    expect(rows.map((r) => r.tenureBand).slice(0, 3)).toEqual(["0", "1-4", "5-9"]);
  });

  it("未収録産業は産業計ベースラインへフォールバックする / Industry not in CSV falls back to 産業計", async () => {
    const fetcher = new WageBundledCsvFetcher();
    const rows = await fetcher.fetchWageByIndustryTenure({ industry: "存在しない産業ABC" });
    expect(rows.length).toBeGreaterThanOrEqual(5);
    expect(rows.every((r) => r.industry === "産業計")).toBe(true);
  });

  it("外国人産業別賃金は19分野JSICマッピングおよび primary/transport 向け SSW 基準ベンチマークを返す", async () => {
    const fetcher = new WageBundledCsvFetcher();
    const care = await fetcher.fetchWageByIndustry({ industry: "介護" });
    expect(care.length).toBeGreaterThan(0);
    expect(care[0]?.industry).toBe("医療，福祉");

    const agri = await fetcher.fetchWageByIndustry({ industry: "農業" });
    expect(agri.length).toBeGreaterThan(0);
  });

  it("visaYearRange が範囲を返す / visaYearRange returns range", () => {
    const fetcher = new WageBundledCsvFetcher();
    const range = fetcher.visaYearRange();
    expect(range).not.toBeNull();
    expect(range?.min).toBeLessThanOrEqual(2019);
    expect(range?.max).toBeGreaterThanOrEqual(2023);
    expect(fetcher.latestVisaStatusYear()).toBe(range?.max);
  });
});
