/**
 * EStatSswFetcher の契約テスト。
 * Contract tests for EStatSswFetcher.
 * Pengujian kontrak untuk EStatSswFetcher.
 */

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EStatResponse } from "../../src/utils/index.js";
import { describe, expect, it } from "vitest";
import {
  ESTAT_INDUSTRY_CODE_MAP,
  ESTAT_INDUSTRY_CODE_MAP_V2,
  ESTAT_PREF_CODE_MAP,
  EStatSswFetcher,
} from "../../src/adapters/estat-ssw-fetcher.js";
import { HistoricalSswCsvFetcher } from "../../src/adapters/historical-ssw-csv-fetcher.js";

function mockEStatResponse(values: Array<Record<string, string>>): EStatResponse {
  return {
    GET_STATS_DATA: {
      RESULT: { STATUS: 0 },
      STATISTICAL_DATA: {
        DATA_INF: { VALUE: values as EStatResponse["GET_STATS_DATA"]["STATISTICAL_DATA"] extends { DATA_INF?: { VALUE?: infer V } } ? V : never },
      },
    },
  };
}

function createFetcherWithMockResponse(response: EStatResponse): EStatSswFetcher {
  const mockFetch = async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes("getStatsList")) {
      return new Response(
        JSON.stringify({
          GET_STATS_LIST: {
            RESULT: { STATUS: 0 },
            DATALIST_INF: {
              NUMBER: 1,
              TABLE_INF: [{ "@id": "0003448237", TITLE: "在留外国人統計 特定技能" }],
            },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response(JSON.stringify(response), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  return new EStatSswFetcher({
    appId: "test-app-id",
    fetchFn: mockFetch as unknown as typeof fetch,
  });
}

describe("EStatSswFetcher", () => {
  it("e-Stat レスポンスを SswStatsRow[] に正規化する", async () => {
    const response = mockEStatResponse([
      { "@area": "46000", "@cat02": "001", $: "2,400", "@time": "2026-03-31" },
      { "@area": "08000", "@cat02": "001", $: "1,800", "@time": "2026-03-31" },
    ]);
    const fetcher = createFetcherWithMockResponse(response);
    const rows = await fetcher.fetchSswStats({ industry: "農業" });

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      prefecture: "鹿児島県",
      industry: "農業",
      count: 2400,
    });
    expect(rows[1]).toMatchObject({
      prefecture: "茨城県",
      industry: "農業",
      count: 1800,
    });
  });

  it("prefecture フィルタが適用される", async () => {
    const response = mockEStatResponse([
      { "@area": "46000", "@cat02": "001", $: "2400", "@time": "2026-03-31" },
      { "@area": "08000", "@cat02": "001", $: "1800", "@time": "2026-03-31" },
    ]);
    const fetcher = createFetcherWithMockResponse(response);
    const rows = await fetcher.fetchSswStats({ industry: "農業", prefecture: "鹿児島県" });

    expect(rows).toHaveLength(1);
    expect(rows[0].prefecture).toBe("鹿児島県");
  });

  it("カンマ付き数値を正しくパースする", async () => {
    const response = mockEStatResponse([
      { "@area": "13000", "@cat02": "005", $: "12,345", "@time": "2026-03-31" },
    ]);
    const fetcher = createFetcherWithMockResponse(response);
    const rows = await fetcher.fetchSswStats({ industry: "介護" });

    expect(rows[0].count).toBe(12345);
  });

  it("@time から asOf を抽出する", async () => {
    const response = mockEStatResponse([
      { "@area": "01000", "@cat02": "001", $: "100", "@time": "2026-06-30T00:00:00" },
    ]);
    const fetcher = createFetcherWithMockResponse(response);
    const rows = await fetcher.fetchSswStats({ industry: "農業" });

    expect(rows[0].asOf).toBe("2026-06-30");
  });

  it("API エラー時は CSV フォールバックを使用する", async () => {
    const mockFetch = async () => {
      throw new Error("network error");
    };
    const fetcher = new EStatSswFetcher({
      appId: "test-app-id",
      fetchFn: mockFetch as unknown as typeof fetch,
    });
    const rows = await fetcher.fetchSswStats({ industry: "農業" });
    expect(Array.isArray(rows)).toBe(true);
  });

  it("ESTAT_PREF_CODE_MAP は 47 都道府県を網羅する", () => {
    expect(Object.keys(ESTAT_PREF_CODE_MAP)).toHaveLength(47);
    expect(ESTAT_PREF_CODE_MAP["46000"]).toBe("鹿児島県");
    expect(ESTAT_PREF_CODE_MAP["13000"]).toBe("東京都");
  });

  it("ESTAT_INDUSTRY_CODE_MAP は 16 分野、V2 マップは 2026年1月23日閣議決定の 19 分野を網羅する", () => {
    expect(Object.keys(ESTAT_INDUSTRY_CODE_MAP)).toHaveLength(16);
    expect(ESTAT_INDUSTRY_CODE_MAP["001"]).toBe("農業");
    expect(ESTAT_INDUSTRY_CODE_MAP["005"]).toBe("介護");
    expect(Object.keys(ESTAT_INDUSTRY_CODE_MAP_V2)).toHaveLength(19);
    expect(ESTAT_INDUSTRY_CODE_MAP_V2["007"]).toBe("工業製品製造業");
    expect(ESTAT_INDUSTRY_CODE_MAP_V2["017"]).toBe("物流倉庫");
    expect(ESTAT_INDUSTRY_CODE_MAP_V2["019"]).toBe("資源循環");
  });
});

// =============================================================================
// fetchSswStatsTimeSeries — 時系列フォールバックチェーンのテスト
// fetchSswStatsTimeSeries — Time series fallback chain tests
// fetchSswStatsTimeSeries — Pengujian rantai fallback deret waktu
// =============================================================================

function writeHistoricalCsv(content: string): string {
  const dir = mkdtempSync(join(tmpdir(), "estat-ts-"));
  const path = join(dir, "ssw-historical.csv");
  writeFileSync(path, content, "utf-8");
  return path;
}

const HISTORICAL_CSV = `year,industry,count,asOf
2022,介護,16081,2022-12-31
2023,介護,28440,2023-12-31
2024,介護,44367,2024-12-31
`;

describe("EStatSswFetcher.fetchSswStatsTimeSeries", () => {
  it("API が複数年度を返した場合は API データを優先する / Prefer live API data when 2+ distinct years", async () => {
    const response = mockEStatResponse([
      { "@area": "00000", "@cat02": "005", $: "16081", "@time": "2022000000" },
      { "@area": "00000", "@cat02": "005", $: "28440", "@time": "2023000000" },
    ]);
    const mockFetch = async () =>
      new Response(JSON.stringify(response), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    const fetcher = new EStatSswFetcher({
      appId: "test-app-id",
      statsDataId: "0003448237",
      fetchFn: mockFetch as unknown as typeof fetch,
      historicalFallback: new HistoricalSswCsvFetcher({
        csvPath: writeHistoricalCsv(HISTORICAL_CSV),
      }),
    });
    const rows = await fetcher.fetchSswStatsTimeSeries({
      industry: "介護",
      fromYear: 2022,
      toYear: 2023,
    });
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.count).sort((a, b) => a - b)).toEqual([16081, 28440]);
    expect(rows.every((r) => r.industry === "介護")).toBe(true);
  });

  it("API が単一スナップショットしか返さない場合は CSV にフォールバック / Fall back to CSV when API returns < 2 years", async () => {
    const response = mockEStatResponse([
      { "@area": "00000", "@cat02": "005", $: "44367", "@time": "2024000000" },
    ]);
    const mockFetch = async () =>
      new Response(JSON.stringify(response), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    const fetcher = new EStatSswFetcher({
      appId: "test-app-id",
      fetchFn: mockFetch as unknown as typeof fetch,
      historicalFallback: new HistoricalSswCsvFetcher({
        csvPath: writeHistoricalCsv(HISTORICAL_CSV),
      }),
    });
    const rows = await fetcher.fetchSswStatsTimeSeries({
      industry: "介護",
      fromYear: 2022,
      toYear: 2024,
    });
    expect(rows.map((r) => r.count)).toEqual([16081, 28440, 44367]);
  });

  it("API がエラーでも CSV から時系列を返す / Returns CSV series even when API throws", async () => {
    const mockFetch = async () => {
      throw new Error("network error");
    };
    const fetcher = new EStatSswFetcher({
      appId: "test-app-id",
      fetchFn: mockFetch as unknown as typeof fetch,
      historicalFallback: new HistoricalSswCsvFetcher({
        csvPath: writeHistoricalCsv(HISTORICAL_CSV),
      }),
    });
    const rows = await fetcher.fetchSswStatsTimeSeries({
      industry: "介護",
      fromYear: 2022,
      toYear: 2024,
    });
    expect(rows).toHaveLength(3);
  });

  it("prefecture 指定時は CSV にフォールバックしない（全国合計のみのため） / Does not fall back to CSV when prefecture is given", async () => {
    const mockFetch = async () => {
      throw new Error("network error");
    };
    const fetcher = new EStatSswFetcher({
      appId: "test-app-id",
      fetchFn: mockFetch as unknown as typeof fetch,
      historicalFallback: new HistoricalSswCsvFetcher({
        csvPath: writeHistoricalCsv(HISTORICAL_CSV),
      }),
    });
    const rows = await fetcher.fetchSswStatsTimeSeries({
      industry: "介護",
      prefecture: "東京都",
      fromYear: 2022,
      toYear: 2024,
    });
    expect(rows).toEqual([]);
  });
});
