/**
 * HistoricalSswCsvFetcher の契約テスト。
 * Contract tests for HistoricalSswCsvFetcher.
 * Pengujian kontrak untuk HistoricalSswCsvFetcher.
 */

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HistoricalSswCsvFetcher } from "../../src/adapters/historical-ssw-csv-fetcher.js";

const SAMPLE_CSV = `# sample header (ignored)
year,industry,count,asOf
2020,介護,939,2020-12-31
2021,介護,5155,2021-12-31
2022,介護,16081,2022-12-31
2023,介護,28440,2023-12-31
2024,介護,44367,2024-12-31
2020,農業,2387,2020-12-31
2024,農業,29331,2024-12-31
`;

function writeSampleCsv(): string {
  const dir = mkdtempSync(join(tmpdir(), "historical-csv-"));
  const path = join(dir, "ssw-historical.csv");
  writeFileSync(path, SAMPLE_CSV, "utf-8");
  return path;
}

describe("HistoricalSswCsvFetcher", () => {
  it("CSV のコメント行を無視して年次行を読み込む / Skips comment lines and parses rows", () => {
    const fetcher = new HistoricalSswCsvFetcher({ csvPath: writeSampleCsv() });
    expect(fetcher.listIndustries()).toEqual(["介護", "農業"]);
    expect(fetcher.yearRange()).toEqual({ min: 2020, max: 2024 });
  });

  it("分野・年範囲でフィルタした時系列を返す / Filters by industry and year range", async () => {
    const fetcher = new HistoricalSswCsvFetcher({ csvPath: writeSampleCsv() });
    const rows = await fetcher.fetchSswStatsTimeSeries({
      industry: "介護",
      fromYear: 2021,
      toYear: 2023,
    });
    expect(rows.map((r) => r.count)).toEqual([5155, 16081, 28440]);
    expect(rows.every((r) => r.industry === "介護")).toBe(true);
    expect(rows.every((r) => r.prefecture === "全国")).toBe(true);
  });

  it("prefecture が指定されると空配列を返す（誤合算防止） / Returns empty when prefecture is specified", async () => {
    const fetcher = new HistoricalSswCsvFetcher({ csvPath: writeSampleCsv() });
    const rows = await fetcher.fetchSswStatsTimeSeries({
      industry: "介護",
      prefecture: "鹿児島県",
      fromYear: 2020,
      toYear: 2024,
    });
    expect(rows).toEqual([]);
  });

  it("対象分野のデータが無い場合は空配列を返す / Returns empty when industry not in CSV", async () => {
    const fetcher = new HistoricalSswCsvFetcher({ csvPath: writeSampleCsv() });
    const rows = await fetcher.fetchSswStatsTimeSeries({
      industry: "造船・舶用工業",
      fromYear: 2020,
      toYear: 2024,
    });
    expect(rows).toEqual([]);
  });

  it("バンドル CSV を既定で読み込める / Loads bundled CSV by default", () => {
    const fetcher = new HistoricalSswCsvFetcher();
    const range = fetcher.yearRange();
    expect(range).not.toBeNull();
    expect(range?.min).toBeLessThanOrEqual(2024);
    expect(fetcher.listIndustries()).toContain("農業");
    expect(fetcher.listIndustries()).toContain("介護");
  });
});
