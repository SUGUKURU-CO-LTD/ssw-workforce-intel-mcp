/**
 * 地域ダッシュボード・九州比較ツールのテスト。
 * Tests for regional dashboard and Kyushu comparison tools.
 * Pengujian untuk tool dasbor regional dan perbandingan Kyushu.
 */

import { describe, expect, it } from "vitest";
import { registerCompareKyushuPrefectures } from "../../src/tools/compare-kyushu-prefectures.js";
import { registerGetDecisionBrief } from "../../src/tools/get-decision-brief.js";
import { registerGetRegionalDashboard } from "../../src/tools/get-regional-dashboard.js";
import { createFakeEngine, createFakeServer } from "../helpers.js";

describe("intel_get_regional_dashboard", () => {
  it("正常系: 鹿児島県のダッシュボードを返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetRegionalDashboard(server, engine);

    const result = (await server.call("intel_get_regional_dashboard", {
      prefecture: "鹿児島県",
    })) as { structuredContent?: Record<string, unknown> };

    expect(result.structuredContent).toBeDefined();
    expect(result.structuredContent?.prefecture).toBe("鹿児島県");
  });

  it("ssw セクションに byIndustry と total が含まれる", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetRegionalDashboard(server, engine);

    const result = (await server.call("intel_get_regional_dashboard", {
      prefecture: "鹿児島県",
    })) as {
      structuredContent?: {
        ssw?: { byIndustry?: unknown[]; total?: number };
      };
    };

    expect(result.structuredContent?.ssw).toBeDefined();
    expect(Array.isArray(result.structuredContent?.ssw?.byIndustry)).toBe(true);
    expect(typeof result.structuredContent?.ssw?.total).toBe("number");
  });

  it("confidence セクションに overall と perField が含まれる", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetRegionalDashboard(server, engine);

    const result = (await server.call("intel_get_regional_dashboard", {
      prefecture: "鹿児島県",
    })) as {
      structuredContent?: {
        confidence?: {
          overall?: string;
          perField?: Record<string, string>;
        };
      };
    };

    const confidence = result.structuredContent?.confidence;
    expect(confidence?.overall).toBeDefined();
    expect(["high", "mixed", "low"]).toContain(confidence?.overall);
    expect(confidence?.perField).toBeDefined();
    expect(confidence?.perField?.ssw).toBeDefined();
    expect(confidence?.perField?.labor).toBeDefined();
    expect(confidence?.perField?.wage).toBeDefined();
    expect(confidence?.perField?.jobOpenings).toBeDefined();
    expect(confidence?.perField?.supportOrgs).toBeDefined();
  });

  it("attribution が含まれる", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetRegionalDashboard(server, engine);

    const result = (await server.call("intel_get_regional_dashboard", {
      prefecture: "鹿児島県",
    })) as {
      structuredContent?: {
        attribution?: { source?: string };
      };
    };

    expect(result.structuredContent?.attribution?.source).toContain("Workforce");
  });

  it("wage・jobOpenings は v2 fetcher 未接続時に null を返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetRegionalDashboard(server, engine);

    const result = (await server.call("intel_get_regional_dashboard", {
      prefecture: "鹿児島県",
    })) as {
      structuredContent?: {
        wage?: { agricultureMean: number | null };
        jobOpenings?: { ratio: number | null };
      };
    };

    expect(result.structuredContent?.wage?.agricultureMean).toBeNull();
    expect(result.structuredContent?.jobOpenings?.ratio).toBeNull();
  });

  it("content テキストが structuredContent と一致する", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetRegionalDashboard(server, engine);

    const result = (await server.call("intel_get_regional_dashboard", {
      prefecture: "鹿児島県",
    })) as {
      content: { text: string }[];
      structuredContent?: unknown;
    };

    const parsed = JSON.parse(result.content[0].text);
    expect(result.structuredContent).toEqual(parsed);
  });
});

describe("intel_compare_kyushu_prefectures", () => {
  it("正常系: 7 県のデータを返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerCompareKyushuPrefectures(server, engine);

    const result = (await server.call("intel_compare_kyushu_prefectures", {
      industry: "農業",
    })) as {
      structuredContent?: {
        rows?: unknown[];
        kyushuPrefectures?: number;
      };
    };

    expect(result.structuredContent).toBeDefined();
    expect(result.structuredContent?.rows).toHaveLength(7);
    expect(result.structuredContent?.kyushuPrefectures).toBe(7);
  });

  it("各行に 8 指標と totalRank が含まれる", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerCompareKyushuPrefectures(server, engine);

    const result = (await server.call("intel_compare_kyushu_prefectures", {
      industry: "農業",
    })) as {
      structuredContent?: {
        rows?: {
          prefecture: string;
          sswCount: number;
          growthRate: number;
          totalWorkers: number;
          agingRate: number;
          averageWage: number | null;
          jobToApplicantRatio: number | null;
          supportOrgDensity: number;
          gapScore: number;
          totalRank: number;
        }[];
      };
    };

    const rows = result.structuredContent?.rows ?? [];
    for (const row of rows) {
      expect(typeof row.prefecture).toBe("string");
      expect(typeof row.sswCount).toBe("number");
      expect(typeof row.growthRate).toBe("number");
      expect(typeof row.totalWorkers).toBe("number");
      expect(typeof row.agingRate).toBe("number");
      expect(typeof row.supportOrgDensity).toBe("number");
      expect(typeof row.gapScore).toBe("number");
      expect(typeof row.totalRank).toBe("number");
    }
  });

  it("indicators に 8 つの指標名が含まれる", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerCompareKyushuPrefectures(server, engine);

    const result = (await server.call("intel_compare_kyushu_prefectures", {
      industry: "農業",
    })) as {
      structuredContent?: { indicators?: string[] };
    };

    expect(result.structuredContent?.indicators).toHaveLength(8);
    expect(result.structuredContent?.indicators).toContain("sswCount");
    expect(result.structuredContent?.indicators).toContain("gapScore");
  });

  it("methodology が含まれる", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerCompareKyushuPrefectures(server, engine);

    const result = (await server.call("intel_compare_kyushu_prefectures", {
      industry: "農業",
    })) as {
      structuredContent?: { methodology?: string };
    };

    expect(result.structuredContent?.methodology).toBeDefined();
    expect(typeof result.structuredContent?.methodology).toBe("string");
  });

  it("attribution が含まれる", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerCompareKyushuPrefectures(server, engine);

    const result = (await server.call("intel_compare_kyushu_prefectures", {
      industry: "農業",
    })) as {
      structuredContent?: {
        attribution?: { source?: string };
      };
    };

    expect(result.structuredContent?.attribution?.source).toContain("Workforce");
  });

  it("行が totalRank 昇順でソートされている", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerCompareKyushuPrefectures(server, engine);

    const result = (await server.call("intel_compare_kyushu_prefectures", {
      industry: "農業",
    })) as {
      structuredContent?: {
        rows?: { totalRank: number }[];
      };
    };

    const ranks = result.structuredContent?.rows?.map((r) => r.totalRank) ?? [];
    for (let i = 1; i < ranks.length; i++) {
      expect(ranks[i]).toBeGreaterThanOrEqual(ranks[i - 1]);
    }
  });

  it("industry 省略時はデフォルトで農業として7県比較を返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerCompareKyushuPrefectures(server, engine);

    const result = (await server.call("intel_compare_kyushu_prefectures", {})) as {
      isError?: boolean;
      structuredContent?: {
        industry?: string;
        rows?: unknown[];
        kyushuPrefectures?: number;
      };
    };

    expect(result.isError).toBeUndefined();
    expect(result.structuredContent?.industry).toBe("農業");
    expect(result.structuredContent?.kyushuPrefectures).toBe(7);
    expect(result.structuredContent?.rows).toHaveLength(7);
  });
});

describe("intel_get_decision_brief", () => {
  it("県×産業の意思決定ブリーフを返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetDecisionBrief(
      server,
      engine,
      {
        getByPrefecture: () => [
          { prefecture: "鹿児島県", minimumWageYen: 953, effectiveFrom: "2024-10-05" },
        ],
      } as never,
      {
        fetch: async () => ({
          metadata: {
            sourceId: "maff-agriculture-output",
            fetchedAt: new Date().toISOString(),
            periodStart: "2023-01-01",
            periodEnd: "2023-12-31",
            snapshotVersion: "test",
            rowCount: 1,
          },
          rows: [
            {
              prefecture: "鹿児島県",
              prefCode: "46",
              industry: "農業",
              metricType: "agriculture_output",
              value: 543800,
              unit: "百万円",
              year: 2023,
            },
          ],
        }),
      },
    );

    const result = (await server.call("intel_get_decision_brief", {
      prefecture: "鹿児島県",
      industry: "農業",
    })) as {
      structuredContent?: {
        prefecture?: string;
        recommendation?: { action?: string };
        indicators?: { agriculturalOutputMillionYen?: number | null };
      };
    };

    expect(result.structuredContent?.prefecture).toBe("鹿児島県");
    expect(result.structuredContent?.recommendation?.action).toBeDefined();
    expect(result.structuredContent?.indicators?.agriculturalOutputMillionYen).toBe(543800);
  });
});
