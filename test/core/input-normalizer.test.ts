import { describe, expect, it } from "vitest";
import { MinimumWageBundledCsvFetcher } from "../../src/adapters/minimum-wage-bundled-csv-fetcher.js";
import {
  normalizeIndustry,
  normalizePrefecture,
  resolveWageIndustryMapping,
} from "../../src/core/input-normalizer.js";
import { registerGetDecisionBrief } from "../../src/tools/get-decision-brief.js";
import { registerGetMinimumWagePremium } from "../../src/tools/get-minimum-wage-premium.js";
import { registerGetSswStats } from "../../src/tools/get-ssw-stats.js";
import { registerSimulateDispatchUnitEconomics } from "../../src/tools/simulate-dispatch-unit-economics.js";
import { createFakeEngine, createFakeServer } from "../helpers.js";

describe("input-normalizer: 都道府県・特定技能19分野・賃金カテゴリ正規化", () => {
  it("都道府県名を日本語正式名・接尾辞省略・英語表記・JISコードから正規化する", () => {
    expect(normalizePrefecture("茨城県")).toEqual({
      ok: true,
      value: "茨城県",
      code: "08",
    });
    expect(normalizePrefecture("茨城")).toEqual({
      ok: true,
      value: "茨城県",
      code: "08",
    });
    expect(normalizePrefecture("東京")).toEqual({
      ok: true,
      value: "東京都",
      code: "13",
    });
    expect(normalizePrefecture("京都")).toEqual({
      ok: true,
      value: "京都府",
      code: "26",
    });
    expect(normalizePrefecture("大阪")).toEqual({
      ok: true,
      value: "大阪府",
      code: "27",
    });
    expect(normalizePrefecture("北海")).toEqual({
      ok: true,
      value: "北海道",
      code: "01",
    });
    expect(normalizePrefecture("Ibaraki Prefecture")).toEqual({
      ok: true,
      value: "茨城県",
      code: "08",
    });
    expect(normalizePrefecture("tokyo")).toEqual({
      ok: true,
      value: "東京都",
      code: "13",
    });
    expect(normalizePrefecture("8")).toEqual({
      ok: true,
      value: "茨城県",
      code: "08",
    });
    expect(normalizePrefecture("46")).toEqual({
      ok: true,
      value: "鹿児島県",
      code: "46",
    });

    const bad = normalizePrefecture("存在しない県");
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.candidates.length).toBe(47);
    }
  });

  it("特定技能19分野名を日本語・英語・インドネシア語・旧名称・略称から正規化する", () => {
    expect(normalizeIndustry("外食")).toMatchObject({ ok: true, value: "外食業" });
    expect(normalizeIndustry("飲食")).toMatchObject({ ok: true, value: "外食業" });
    expect(normalizeIndustry("食品")).toMatchObject({ ok: true, value: "飲食料品製造業" });
    expect(normalizeIndustry("製造業")).toMatchObject({ ok: true, value: "工業製品製造業" });
    expect(normalizeIndustry("素形材・産業機械・電気電子情報関連製造業")).toMatchObject({
      ok: true,
      value: "工業製品製造業",
    });
    expect(normalizeIndustry("agri")).toMatchObject({ ok: true, value: "農業" });
    expect(normalizeIndustry("nursing care")).toMatchObject({ ok: true, value: "介護" });
    expect(normalizeIndustry("kaigo")).toMatchObject({ ok: true, value: "介護" });
    expect(normalizeIndustry("Pertanian")).toMatchObject({ ok: true, value: "農業" });
    expect(normalizeIndustry("物流")).toMatchObject({ ok: true, value: "物流倉庫" });
    expect(normalizeIndustry("農業分野")).toMatchObject({ ok: true, value: "農業" });
    expect(normalizeIndustry("特定技能1号 介護")).toMatchObject({ ok: true, value: "介護" });
    expect(normalizeIndustry("SSW Agriculture")).toMatchObject({ ok: true, value: "農業" });
    expect(normalizeIndustry("水産業")).toMatchObject({ ok: true, value: "漁業" });
    expect(normalizeIndustry("造船業")).toMatchObject({ ok: true, value: "造船・舶用工業" });
    expect(normalizePrefecture("Tokyo Metropolis")).toEqual({
      ok: true,
      value: "東京都",
      code: "13",
    });

    const bad = normalizeIndustry("宇宙開発");
    expect(bad.ok).toBe(false);
  });

  it("resolveWageIndustryMapping が19分野をJSIC大分類またはSSW全国ベンチマークへマッピングする", () => {
    expect(resolveWageIndustryMapping("介護")).toEqual({
      type: "jsic",
      jsicCategory: "医療，福祉",
      sswIndustry: "介護",
    });
    expect(resolveWageIndustryMapping("外食")).toEqual({
      type: "jsic",
      jsicCategory: "宿泊業，飲食サービス業",
      sswIndustry: "外食業",
    });
    expect(resolveWageIndustryMapping("農業")).toEqual({
      type: "ssw_benchmark",
      sswIndustry: "農業",
    });
  });

  it("未解決の都道府県に対して最賃チェック系ツールが silently minWageViolation: false を返さず isError: true を返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    const minWageFetcher = new MinimumWageBundledCsvFetcher();
    registerGetMinimumWagePremium(server, engine, minWageFetcher);
    registerSimulateDispatchUnitEconomics(server, engine, minWageFetcher);
    registerGetDecisionBrief(server, engine, minWageFetcher);

    const mwBad = (await server.call("intel_get_minimum_wage_premium", {
      prefecture: "架空県",
    })) as { isError?: boolean };
    expect(mwBad.isError).toBe(true);

    const simBad = (await server.call("intel_simulate_dispatch_unit_economics", {
      prefecture: "架空県",
      cropTypes: ["露地野菜"],
      hourlyRateYen: 1200,
    })) as { isError?: boolean };
    expect(simBad.isError).toBe(true);

    const briefBad = (await server.call("intel_get_decision_brief", {
      prefecture: "架空県",
      industry: "農業",
    })) as { isError?: boolean };
    expect(briefBad.isError).toBe(true);

    // Valid alias works end-to-end
    const mwOk = (await server.call("intel_get_minimum_wage_premium", {
      prefecture: "ibaraki",
    })) as { isError?: boolean; structuredContent?: { rows: Array<{ prefecture: string }> } };
    expect(mwOk.isError).toBeUndefined();
    expect(mwOk.structuredContent?.rows[0]?.prefecture).toBe("茨城県");
  });

  it("intel_get_ssw_stats が industry 省略時に全19分野を集計返却する", async () => {
    const engine = createFakeEngine([
      { prefecture: "茨城県", industry: "農業", count: 1800, asOf: "2026-06-30" },
      { prefecture: "東京都", industry: "外食業", count: 3200, asOf: "2026-06-30" },
    ]);
    const server = createFakeServer();
    registerGetSswStats(server, engine);

    const res = (await server.call("intel_get_ssw_stats", {})) as {
      isError?: boolean;
      structuredContent?: {
        rows: Array<{ prefecture: string; industry: string; count: number }>;
      };
    };
    expect(res.isError).toBeUndefined();
    expect(res.structuredContent?.rows).toHaveLength(2);
    expect(res.structuredContent?.rows[0]).toMatchObject({
      prefecture: "全国",
      industry: "外食業",
      count: 3200,
    });
    expect(res.structuredContent?.rows[1]).toMatchObject({
      prefecture: "全国",
      industry: "農業",
      count: 1800,
    });
  });
});
