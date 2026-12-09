/**
 * 残りツールの正常系・エラー系テスト。
 * Tests for remaining tools (happy path + error handling).
 * Pengujian tool yang tersisa (jalur sukses + penanganan error).
 */

import { describe, expect, it } from "vitest";
import { registerComparePrefectures } from "../../src/tools/compare-prefectures.js";
import { registerFindBranchCandidates } from "../../src/tools/find-branch-candidates.js";
import { registerFindBranchCandidatesV2 } from "../../src/tools/find-branch-candidates-v2.js";
import { registerForecastSswDemand } from "../../src/tools/forecast-ssw-demand.js";
import { registerGenerateInsightArticle } from "../../src/tools/generate-insight-article.js";
import { registerGetCompetitionDensity } from "../../src/tools/get-competition-density.js";
import { registerGetIndustryGrowth } from "../../src/tools/get-industry-growth.js";
import { registerGetQuotaStatus } from "../../src/tools/get-quota-status.js";
import { registerRecommendTargetRegions } from "../../src/tools/recommend-target-regions.js";
import { createFakeEngine, createFakeServer } from "../helpers.js";

describe("intel_compare_prefectures", () => {
  it("正常系: 都道府県比較を返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerComparePrefectures(server, engine);

    const result = (await server.call("intel_compare_prefectures", {
      industry: "農業",
      prefectures: ["鹿児島県", "茨城県"],
    })) as { structuredContent?: unknown };
    expect(result.structuredContent).toBeDefined();
  });

  it("structuredContent が content と一致する", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerComparePrefectures(server, engine);

    const result = (await server.call("intel_compare_prefectures", {
      industry: "農業",
      prefectures: ["鹿児島県", "茨城県"],
    })) as { content: { text: string }[]; structuredContent?: unknown };
    const parsed = JSON.parse(result.content[0].text);
    expect(result.structuredContent).toEqual(parsed);
  });
});

describe("intel_get_industry_growth", () => {
  it("正常系: 成長分析を返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetIndustryGrowth(server, engine);

    const result = (await server.call("intel_get_industry_growth", {
      industry: "農業",
    })) as { structuredContent?: unknown };
    expect(result.structuredContent).toBeDefined();
  });

  it("時系列データありの場合は confidence='actual' を返す / returns confidence='actual' when multi-year series available", async () => {
    const { InMemoryCache, IntelEngine } = await import("../../src/core/index.js");
    const engine = new IntelEngine({
      dataFetcher: {
        fetchSswStats: async () => [
          { prefecture: "全国", industry: "介護", count: 44367, asOf: "2024-12-31" },
        ],
        fetchLaborStats: async () => [],
        fetchSupportOrgStats: async () => [],
        fetchSswStatsTimeSeries: async () => [
          { prefecture: "全国", industry: "介護", count: 16081, asOf: "2022-12-31" },
          { prefecture: "全国", industry: "介護", count: 28440, asOf: "2023-12-31" },
          { prefecture: "全国", industry: "介護", count: 44367, asOf: "2024-12-31" },
        ],
      },
      cache: new InMemoryCache(),
    });
    const server = createFakeServer();
    registerGetIndustryGrowth(server, engine);

    const result = (await server.call("intel_get_industry_growth", {
      industry: "介護",
      fromYear: 2022,
      toYear: 2024,
    })) as {
      structuredContent: {
        cagr: number | null;
        confidence?: { overall: string };
        attribution?: { sourceUrl?: string; note?: string };
      };
    };
    expect(result.structuredContent.cagr).not.toBeNull();
    expect(result.structuredContent.confidence?.overall).toBe("actual");
    expect(result.structuredContent.attribution?.sourceUrl).toContain(
      "moj.go.jp/isa/applications/ssw",
    );
  });
});

describe("intel_recommend_target_regions", () => {
  it("正常系: 推奨地域を返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerRecommendTargetRegions(server, engine);

    const result = (await server.call("intel_recommend_target_regions", {
      industry: "農業",
    })) as { structuredContent?: unknown };
    expect(result.structuredContent).toBeDefined();
  });
});

describe("intel_get_competition_density", () => {
  it("正常系: 競合密度を返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetCompetitionDensity(server, engine);

    const result = (await server.call("intel_get_competition_density", {
      industry: "農業",
    })) as { structuredContent?: unknown };
    expect(result.structuredContent).toBeDefined();
  });

  it("industry 省略時は全分野の SSW 人数を都道府県別に合算して返す", async () => {
    const { InMemoryCache, IntelEngine } = await import("../../src/core/index.js");
    const engine = new IntelEngine({
      dataFetcher: {
        fetchSswStats: async (params) => {
          const all = [
            { prefecture: "鹿児島県", industry: "農業", count: 2400, asOf: "2026-06-30" },
            { prefecture: "鹿児島県", industry: "介護", count: 1000, asOf: "2026-06-30" },
            { prefecture: "茨城県", industry: "農業", count: 1800, asOf: "2026-06-30" },
          ];
          return params.prefecture
            ? all.filter((r) => r.prefecture === params.prefecture)
            : all;
        },
        fetchLaborStats: async () => [],
        fetchSupportOrgStats: async (params) => {
          const all = [
            { prefecture: "鹿児島県", registeredOrgCount: 10, populationPerOrg: 150_000 },
            { prefecture: "茨城県", registeredOrgCount: 20, populationPerOrg: 140_000 },
          ];
          return params.prefecture
            ? all.filter((r) => r.prefecture === params.prefecture)
            : all;
        },
      },
      cache: new InMemoryCache(),
    });
    const server = createFakeServer();
    registerGetCompetitionDensity(server, engine);

    const result = (await server.call("intel_get_competition_density", {})) as {
      isError?: boolean;
      structuredContent?: {
        industry: string;
        rows: Array<{ prefecture: string; supportOrgsCount: number; sswCountPerOrg: number | null }>;
      };
    };
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent?.industry).toBe("全分野");
    const kagoshimaRow = result.structuredContent?.rows.find((r) => r.prefecture === "鹿児島県");
    const ibarakiRow = result.structuredContent?.rows.find((r) => r.prefecture === "茨城県");
    // (2400 + 1000) / 10 = 340 (proves multi-industry counts are summed, not overwritten)
    expect(kagoshimaRow?.supportOrgsCount).toBe(10);
    expect(kagoshimaRow?.sswCountPerOrg).toBe(340);
    expect(ibarakiRow?.supportOrgsCount).toBe(20);
    expect(ibarakiRow?.sswCountPerOrg).toBe(90);

    const prefOnly = (await server.call("intel_get_competition_density", {
      prefecture: "鹿児島県",
    })) as {
      isError?: boolean;
      structuredContent?: {
        industry: string;
        rows: Array<{ prefecture: string; supportOrgsCount: number; sswCountPerOrg: number | null }>;
      };
    };
    expect(prefOnly.isError).toBeUndefined();
    expect(prefOnly.structuredContent?.industry).toBe("全分野");
    expect(prefOnly.structuredContent?.rows).toHaveLength(1);
    expect(prefOnly.structuredContent?.rows[0]?.sswCountPerOrg).toBe(340);
  });
});

describe("intel_get_quota_status", () => {
  it("正常系: 2026年1月23日閣議決定の19分野・総枠805,700・農業73,300を返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGetQuotaStatus(server, engine);

    const agriRes = (await server.call("intel_get_quota_status", {
      industry: "農業",
    })) as { structuredContent?: { rows: Array<{ industry: string; fiveYearQuota: number }> } };
    expect(agriRes.structuredContent).toBeDefined();
    expect(agriRes.structuredContent!.rows).toHaveLength(1);
    expect(agriRes.structuredContent!.rows[0]!.fiveYearQuota).toBe(73_300);

    const allRes = (await server.call("intel_get_quota_status", {
      includeNew2024: true,
    })) as { structuredContent?: { rows: Array<{ industry: string }>; totalQuota: number } };
    expect(allRes.structuredContent!.rows).toHaveLength(19);
    expect(allRes.structuredContent!.totalQuota).toBe(805_700);
  });
});

describe("intel_find_branch_candidates", () => {
  it("正常系: 支部候補を返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerFindBranchCandidates(server, engine);

    const result = (await server.call("intel_find_branch_candidates", {
      industry: "農業",
    })) as { structuredContent?: unknown };
    expect(result.structuredContent).toBeDefined();
  });
});

describe("intel_find_branch_candidates_v2", () => {
  it("正常系: v2 支部候補を返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerFindBranchCandidatesV2(server, engine);

    const result = (await server.call("intel_find_branch_candidates_v2", {
      industry: "農業",
    })) as { structuredContent?: unknown };
    expect(result.structuredContent).toBeDefined();
  });

  it("structuredContent に methodology が含まれる", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerFindBranchCandidatesV2(server, engine);

    const result = (await server.call("intel_find_branch_candidates_v2", {
      industry: "農業",
    })) as { structuredContent?: { methodology?: unknown } };
    expect(result.structuredContent?.methodology).toBeDefined();
  });
});

describe("intel_forecast_ssw_demand", () => {
  it("正常系: 需要予測を返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerForecastSswDemand(server, engine);

    const result = (await server.call("intel_forecast_ssw_demand", {
      industry: "農業",
    })) as { structuredContent?: unknown };
    expect(result.structuredContent).toBeDefined();
  });

  it("不明な分野では isError を返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerForecastSswDemand(server, engine);

    const result = (await server.call("intel_forecast_ssw_demand", {
      industry: "宇宙産業",
    })) as { isError?: boolean };
    expect(result.isError).toBe(true);
  });

  it("structuredContent に attribution が含まれる", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerForecastSswDemand(server, engine);

    const result = (await server.call("intel_forecast_ssw_demand", {
      industry: "農業",
    })) as { structuredContent?: { attribution?: { source: string } } };
    expect(result.structuredContent?.attribution?.source).toContain("Workforce");
  });
});

describe("intel_generate_insight_article", () => {
  it("正常系: 記事草案を返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGenerateInsightArticle(server, engine);

    const result = (await server.call("intel_generate_insight_article", {
      industry: "農業",
    })) as { structuredContent?: unknown };
    expect(result.structuredContent).toBeDefined();
  });

  it("不明な分野では isError を返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGenerateInsightArticle(server, engine);

    const result = (await server.call("intel_generate_insight_article", {
      industry: "宇宙産業",
    })) as { isError?: boolean };
    expect(result.isError).toBe(true);
  });

  it("structuredContent に article が含まれる", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerGenerateInsightArticle(server, engine);

    const result = (await server.call("intel_generate_insight_article", {
      industry: "農業",
    })) as { structuredContent?: { article?: unknown } };
    expect(result.structuredContent?.article).toBeDefined();
  });
});
