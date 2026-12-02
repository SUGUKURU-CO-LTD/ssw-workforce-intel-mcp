/**
 * NationalityResidentFetcher のテスト。
 * Tests for NationalityResidentFetcher.
 * Pengujian untuk NationalityResidentFetcher.
 */

import { describe, expect, it, vi } from "vitest";
import {
  ESTAT_NATIONALITY_CODE_MAP,
  NationalityResidentFetcher,
} from "../../src/adapters/nationality-resident-fetcher.js";

// e-Stat モックレスポンス
// Mock e-Stat response
// Respons mock e-Stat
function createMockEstatResponse(
  values: Array<{
    area: string;
    cat02: string;
    cat03: string;
    value: string;
    time: string;
  }>,
) {
  return {
    GET_STATS_DATA: {
      RESULT: { STATUS: 0 },
      STATISTICAL_DATA: {
        DATA_INF: {
          VALUE: values.map((v) => ({
            "@area": v.area,
            "@cat02": v.cat02,
            "@cat03": v.cat03,
            $: v.value,
            "@time": v.time,
          })),
        },
      },
    },
  };
}

function createMockFetch(responseData: unknown): typeof fetch {
  return vi.fn(async (input: string | URL | Request) => {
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
      json: async () => responseData,
    };
  }) as unknown as typeof fetch;
}

describe("NationalityResidentFetcher", () => {
  it("正常系: インドネシアの在留者データをパースする / parses Indonesian resident data", async () => {
    const mockResponse = createMockEstatResponse([
      {
        area: "46000",
        cat02: "001",
        cat03: "100",
        value: "1,200",
        time: "2026-03-31",
      },
      {
        area: "08000",
        cat02: "001",
        cat03: "100",
        value: "800",
        time: "2026-03-31",
      },
      {
        area: "46000",
        cat02: "001",
        cat03: "101",
        value: "500",
        time: "2026-03-31",
      },
    ]);

    const fetcher = new NationalityResidentFetcher({
      appId: "test-app-id",
      fetchFn: createMockFetch(mockResponse),
    });

    const result = await fetcher.fetch({ nationality: "インドネシア" });

    expect(result.metadata.sourceId).toBe("moj-ssw-residents-by-nationality");
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0].nationality).toBe("インドネシア");
    expect(result.rows[0].prefecture).toBe("鹿児島県");
    expect(result.rows[0].count).toBe(1200);
    expect(result.rows[1].prefecture).toBe("茨城県");
    expect(result.rows[1].count).toBe(800);
  });

  it("分野フィルタで絞り込める / filters by industry", async () => {
    const mockResponse = createMockEstatResponse([
      {
        area: "46000",
        cat02: "001",
        cat03: "100",
        value: "1,200",
        time: "2026-03-31",
      },
      {
        area: "46000",
        cat02: "003",
        cat03: "100",
        value: "300",
        time: "2026-03-31",
      },
    ]);

    const fetcher = new NationalityResidentFetcher({
      appId: "test-app-id",
      fetchFn: createMockFetch(mockResponse),
    });

    const result = await fetcher.fetch({
      nationality: "インドネシア",
      industry: "農業",
    });

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].industry).toBe("農業");
  });

  it("都道府県フィルタで絞り込める / filters by prefecture", async () => {
    const mockResponse = createMockEstatResponse([
      {
        area: "46000",
        cat02: "001",
        cat03: "100",
        value: "1,200",
        time: "2026-03-31",
      },
      {
        area: "08000",
        cat02: "001",
        cat03: "100",
        value: "800",
        time: "2026-03-31",
      },
    ]);

    const fetcher = new NationalityResidentFetcher({
      appId: "test-app-id",
      fetchFn: createMockFetch(mockResponse),
    });

    const result = await fetcher.fetch({
      nationality: "インドネシア",
      prefecture: "鹿児島県",
    });

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].prefecture).toBe("鹿児島県");
  });

  it("API エラー時は空スナップショットを返す / returns empty snapshot on API error", async () => {
    const failingFetch = vi
      .fn()
      .mockRejectedValue(new Error("Network error")) as unknown as typeof fetch;

    const fetcher = new NationalityResidentFetcher({
      appId: "test-app-id",
      fetchFn: failingFetch,
    });

    const result = await fetcher.fetch({ nationality: "インドネシア" });

    expect(result.rows).toHaveLength(0);
    expect(result.metadata.snapshotVersion).toMatch(/^error-/);
  });

  it("国籍コードマップが主要国を含む / nationality code map includes major countries", () => {
    const expected = ["インドネシア", "ベトナム", "フィリピン", "中国", "ミャンマー"];
    const values = Object.values(ESTAT_NATIONALITY_CODE_MAP);
    for (const country of expected) {
      expect(values).toContain(country);
    }
  });

  it("フィルタなしで全件返す / returns all rows without filter", async () => {
    const mockResponse = createMockEstatResponse([
      {
        area: "46000",
        cat02: "001",
        cat03: "100",
        value: "1,200",
        time: "2026-03-31",
      },
      {
        area: "46000",
        cat02: "001",
        cat03: "101",
        value: "500",
        time: "2026-03-31",
      },
      {
        area: "08000",
        cat02: "003",
        cat03: "102",
        value: "300",
        time: "2026-03-31",
      },
    ]);

    const fetcher = new NationalityResidentFetcher({
      appId: "test-app-id",
      fetchFn: createMockFetch(mockResponse),
    });

    const result = await fetcher.fetch({});

    expect(result.rows).toHaveLength(3);
    expect(result.metadata.rowCount).toBe(3);
  });

  it("prefCode は2桁 / prefCode is 2 digits", async () => {
    const mockResponse = createMockEstatResponse([
      {
        area: "46000",
        cat02: "001",
        cat03: "100",
        value: "100",
        time: "2026-03-31",
      },
    ]);

    const fetcher = new NationalityResidentFetcher({
      appId: "test-app-id",
      fetchFn: createMockFetch(mockResponse),
    });

    const result = await fetcher.fetch({});

    expect(result.rows[0].prefCode).toBe("46");
    expect(result.rows[0].prefCode).toHaveLength(2);
  });
});
