/**
 * EStatClient / EStatRateLimiter / parseEStatNumericValue の単体テスト。
 * Unit tests for EStatClient, EStatRateLimiter, and parseEStatNumericValue.
 */

import { describe, expect, it, vi } from "vitest";
import {
  EStatClient,
  EStatClientError,
  EStatRateLimiter,
  parseEStatNumericValue,
} from "../../src/utils/estat-client.js";

describe("parseEStatNumericValue", () => {
  it("カンマ付き数値や整数・小数を正しくパースする", () => {
    expect(parseEStatNumericValue("12,345")).toBe(12345);
    expect(parseEStatNumericValue(" 1,234,567 ")).toBe(1234567);
    expect(parseEStatNumericValue("42.5")).toBe(42.5);
    expect(parseEStatNumericValue("0")).toBe(0);
  });

  it("e-Stat 秘匿記号・空文字は null を返す", () => {
    expect(parseEStatNumericValue("-")).toBeNull();
    expect(parseEStatNumericValue("***")).toBeNull();
    expect(parseEStatNumericValue("x")).toBeNull();
    expect(parseEStatNumericValue("X")).toBeNull();
    expect(parseEStatNumericValue("…")).toBeNull();
    expect(parseEStatNumericValue("...")).toBeNull();
    expect(parseEStatNumericValue("")).toBeNull();
    expect(parseEStatNumericValue(undefined)).toBeNull();
  });
});

describe("EStatRateLimiter", () => {
  it("並列呼び出しでも最小間隔（minIntervalMs）を直列化して保証する", async () => {
    const limiter = new EStatRateLimiter(20); // 50ms interval
    const timestamps: number[] = [];

    await Promise.all([
      limiter.waitForSlot().then(() => timestamps.push(Date.now())),
      limiter.waitForSlot().then(() => timestamps.push(Date.now())),
      limiter.waitForSlot().then(() => timestamps.push(Date.now())),
    ]);

    expect(timestamps).toHaveLength(3);
    const totalElapsed = timestamps[2]! - timestamps[0]!;
    // 2 intervals of 50ms -> >= 80ms (allowing minor timer jitter)
    expect(totalElapsed).toBeGreaterThanOrEqual(80);
  });
});

describe("EStatClient", () => {
  it("実 e-Stat REST v3.0 のトップレベル @area/@cat01/@time と $: string をパースする", async () => {
    const payload = {
      GET_STATS_DATA: {
        RESULT: { STATUS: 0 },
        STATISTICAL_DATA: {
          DATA_INF: {
            VALUE: [
              {
                "@area": "46000",
                "@cat01": "001",
                "@cat02": "001",
                "@time": "2026000600",
                "@unit": "人",
                $: "2,400",
              },
              {
                "@area": "08000",
                "@cat01": "001",
                "@cat02": "001",
                "@time": "2026000600",
                $: "1,850",
              },
            ],
          },
        },
      },
    };

    const fetchFn = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(payload), { status: 200 }),
    ) as unknown as typeof fetch;

    const client = new EStatClient({ appId: "app-1", fetchFn, requestsPerSecond: 100 });
    const res = await client.getStatsData("0003448237", { cdArea: "46000,08000" });

    const values = res.GET_STATS_DATA.STATISTICAL_DATA?.DATA_INF?.VALUE ?? [];
    expect(values).toHaveLength(2);
    expect(values[0]!["@area"]).toBe("46000");
    expect(values[0]!["@cat01"]).toBe("001");
    expect(values[0]!["@time"]).toBe("2026000600");
    expect(values[0]!.$).toBe("2,400");
  });

  it("単一オブジェクトとして返された VALUE を配列に正規化する", async () => {
    const payload = {
      GET_STATS_DATA: {
        RESULT: { STATUS: 0 },
        STATISTICAL_DATA: {
          DATA_INF: {
            VALUE: {
              "@area": "43000",
              "@cat02": "001",
              "@time": "2026-06-30",
              $: "1,234",
            },
          },
        },
      },
    };

    const fetchFn = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(payload), { status: 200 }),
    ) as unknown as typeof fetch;

    const client = new EStatClient({ appId: "app-1", fetchFn, requestsPerSecond: 100 });
    const res = await client.getStatsData("0003448237");
    const values = res.GET_STATS_DATA.STATISTICAL_DATA?.DATA_INF?.VALUE;

    expect(Array.isArray(values)).toBe(true);
    expect(values).toHaveLength(1);
    expect(values![0]!["@area"]).toBe("43000");
    expect(parseEStatNumericValue(values![0]!.$)).toBe(1234);
  });

  it("getStatsList が単一 TABLE_INF 正規化と surveyDate 降順ソートを行う", async () => {
    const payload = {
      GET_STATS_LIST: {
        RESULT: { STATUS: 0 },
        DATALIST_INF: {
          NUMBER: 2,
          TABLE_INF: [
            {
              "@id": "0003448200",
              STAT_NAME: { $: "在留外国人統計" },
              TITLE: { $: "特定技能（2025年12月）" },
              SURVEY_DATE: "202512",
              OPEN_DATE: "2026-03-01",
            },
            {
              "@id": "0003448237",
              STAT_NAME: { $: "在留外国人統計" },
              TITLE: { $: "特定技能（2026年6月）" },
              SURVEY_DATE: "202606",
              OPEN_DATE: "2026-09-01",
            },
          ],
        },
      },
    };

    const fetchFn = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(payload), { status: 200 }),
    ) as unknown as typeof fetch;

    const client = new EStatClient({ appId: "app-1", fetchFn, requestsPerSecond: 100 });
    const list = await client.getStatsList({ searchWord: "特定技能", limit: 10 });

    expect(list.totalCount).toBe(2);
    expect(list.tables).toHaveLength(2);
    expect(list.tables[0]!.id).toBe("0003448237");
    expect(list.tables[0]!.title).toBe("特定技能（2026年6月）");

    // STATUS === 1（該当データなし）は空配列を返す
    const emptyFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ GET_STATS_LIST: { RESULT: { STATUS: 1 } } }), { status: 200 }),
    ) as unknown as typeof fetch;
    const emptyClient = new EStatClient({ appId: "app-1", fetchFn: emptyFetch, requestsPerSecond: 100 });
    const emptyRes = await emptyClient.getStatsList({ searchWord: "存在しない統計" });
    expect(emptyRes).toEqual({ totalCount: 0, tables: [] });
  });

  it("getMetaInfo が単一 CLASS_OBJ / CLASS を正規化してメタ情報を返す", async () => {
    const payload = {
      GET_META_INFO: {
        RESULT: { STATUS: 0 },
        METADATA_INF: {
          TABLE_INF: {
            "@id": "0003448237",
            TITLE: { $: "在留外国人統計 特定技能" },
          },
          CLASS_INF: {
            CLASS_OBJ: {
              "@id": "area",
              "@name": "地域",
              CLASS: {
                "@code": "46000",
                "@name": "鹿児島県",
                "@level": "2",
              },
            },
          },
        },
      },
    };

    const fetchFn = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(payload), { status: 200 }),
    ) as unknown as typeof fetch;

    const client = new EStatClient({ appId: "app-1", fetchFn, requestsPerSecond: 100 });
    const meta = await client.getMetaInfo("0003448237");

    expect(meta.statsDataId).toBe("0003448237");
    expect(meta.title).toBe("在留外国人統計 特定技能");
    expect(meta.classObjects).toHaveLength(1);
    expect(meta.classObjects[0]!.id).toBe("area");
    expect(meta.classObjects[0]!.classes).toHaveLength(1);
    expect(meta.classObjects[0]!.classes[0]).toMatchObject({
      code: "46000",
      name: "鹿児島県",
      level: "2",
    });
  });

  it("HTTP エラーや e-Stat 異常ステータス時に EStatClientError を投げる", async () => {
    const httpErrFetch = vi.fn().mockResolvedValue(
      new Response("Internal Server Error", { status: 500 }),
    ) as unknown as typeof fetch;
    const client1 = new EStatClient({ appId: "app-1", fetchFn: httpErrFetch, requestsPerSecond: 100 });
    await expect(client1.getStatsData("0003448237")).rejects.toThrow(EStatClientError);

    const apiErrFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ GET_STATS_DATA: { RESULT: { STATUS: 100, ERROR_MSG: "Invalid appId" } } }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;
    const client2 = new EStatClient({ appId: "app-1", fetchFn: apiErrFetch, requestsPerSecond: 100 });
    await expect(client2.getStatsData("0003448237")).rejects.toThrow("Invalid appId");
  });
});
