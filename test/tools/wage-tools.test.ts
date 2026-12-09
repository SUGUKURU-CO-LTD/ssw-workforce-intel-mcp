/**
 * 賃金インサイト系ツールのテスト。
 * Tests for wage-insights tools.
 * Pengujian tool wawasan upah.
 */

import { describe, expect, it } from "vitest";
import { WageBundledCsvFetcher } from "../../src/adapters/wage-bundled-csv-fetcher.js";
import { registerGetWageByIndustry } from "../../src/tools/get-wage-by-industry.js";
import { registerGetWageByIndustryTenure } from "../../src/tools/get-wage-by-industry-tenure.js";
import { registerGetWageByVisaStatus } from "../../src/tools/get-wage-by-visa-status.js";
import { createFakeEngine, createFakeServer } from "../helpers.js";

const fetcher = new WageBundledCsvFetcher();

describe("intel_get_wage_by_visa_status", () => {
  it("正常系: 在留資格別の年次推移と CAGR を返す", async () => {
    const engine = createFakeEngine(undefined, { wageInsightsFetcher: fetcher });
    const server = createFakeServer();
    registerGetWageByVisaStatus(server, engine);

    const result = (await server.call("intel_get_wage_by_visa_status", {
      visaStatus: "ssw",
      fromYear: 2020,
      toYear: 2023,
    })) as {
      structuredContent?: {
        rows: { year: number; visaStatus: string; monthlyWageYen: number }[];
        cagrByVisaStatus: Record<string, number | null>;
        attribution?: { source: string; sourceId?: string };
        confidence?: { overall: string };
      };
    };
    expect(result.structuredContent).toBeDefined();
    const sc = result.structuredContent;
    if (!sc) throw new Error("missing structuredContent");
    expect(sc.rows.length).toBeGreaterThanOrEqual(4);
    expect(sc.rows.every((r) => r.visaStatus === "ssw")).toBe(true);
    expect(sc.cagrByVisaStatus.ssw).not.toBeNull();
    expect(sc.attribution?.source).toContain("賃金構造基本統計調査");
    expect(sc.attribution?.sourceId).toBe("mhlw-wage-by-visa-status");
    expect(sc.confidence?.overall).toBe("actual");
    const registration = server.registered.find((r) => r.name === "intel_get_wage_by_visa_status");
    expect(registration?.config).toMatchObject({
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    });
  });

  it("複数資格を横断的に返す（visaStatus 未指定）/ all visa statuses when omitted", async () => {
    const engine = createFakeEngine(undefined, { wageInsightsFetcher: fetcher });
    const server = createFakeServer();
    registerGetWageByVisaStatus(server, engine);

    const result = (await server.call("intel_get_wage_by_visa_status", {
      fromYear: 2023,
      toYear: 2023,
    })) as {
      structuredContent?: { rows: { visaStatus: string }[] };
    };
    const sc = result.structuredContent;
    if (!sc) throw new Error("missing structuredContent");
    const distinct = new Set(sc.rows.map((r) => r.visaStatus));
    expect(distinct.size).toBeGreaterThanOrEqual(5);
  });
});

describe("intel_get_wage_by_industry", () => {
  it("正常系: 産業別の最新年データを返す", async () => {
    const engine = createFakeEngine(undefined, { wageInsightsFetcher: fetcher });
    const server = createFakeServer();
    registerGetWageByIndustry(server, engine);

    const result = (await server.call("intel_get_wage_by_industry", {})) as {
      structuredContent?: {
        rows: { industry: string; monthlyWageYen: number; estimatedAnnualIncomeYen: number }[];
        year: number;
      };
    };
    const sc = result.structuredContent;
    if (!sc) throw new Error("missing structuredContent");
    expect(sc.rows.length).toBeGreaterThan(0);
    expect(sc.year).toBeGreaterThanOrEqual(2023);
    // 推計年収 = 月給 × 12
    expect(sc.rows[0]?.estimatedAnnualIncomeYen).toBe((sc.rows[0]?.monthlyWageYen ?? 0) * 12);
  });

  it("部分一致でフィルタ / partial-match industry filter", async () => {
    const engine = createFakeEngine(undefined, { wageInsightsFetcher: fetcher });
    const server = createFakeServer();
    registerGetWageByIndustry(server, engine);

    const result = (await server.call("intel_get_wage_by_industry", {
      industry: "建設",
    })) as {
      structuredContent?: { rows: { industry: string }[]; attribution?: { sourceId?: string } };
    };
    const sc = result.structuredContent;
    if (!sc) throw new Error("missing structuredContent");
    expect(sc.rows.every((r) => r.industry.includes("建設"))).toBe(true);
    expect(sc.attribution?.sourceId).toBe("mhlw-wage-by-industry-foreign");
  });
});

describe("intel_get_wage_by_industry_tenure", () => {
  it("正常系: 産業計の勤続年数階級別データを返す", async () => {
    const engine = createFakeEngine(undefined, { wageInsightsFetcher: fetcher });
    const server = createFakeServer();
    registerGetWageByIndustryTenure(server, engine);

    const result = (await server.call("intel_get_wage_by_industry_tenure", {
      industry: "産業計",
    })) as {
      structuredContent?: {
        rows: { tenureBand: string; monthlyWageYen: number }[];
        year: number;
        confidence?: { overall: string };
      };
    };
    const sc = result.structuredContent;
    if (!sc) throw new Error("missing structuredContent");
    expect(sc.rows.length).toBeGreaterThanOrEqual(5);
    expect(sc.confidence?.overall).toBe("actual");
  });

  it("CSV未収録のSSW分野（農業）は産業計フォールバック + matchedIndustry を返し、無効分野名は isError を返す", async () => {
    const engine = createFakeEngine(undefined, { wageInsightsFetcher: fetcher });
    const server = createFakeServer();
    registerGetWageByIndustryTenure(server, engine);

    const agriRes = (await server.call("intel_get_wage_by_industry_tenure", {
      industry: "農業",
    })) as {
      structuredContent?: {
        rows: unknown[];
        matchedIndustry?: string;
        attribution?: { sourceId?: string };
        confidence?: { overall: string };
      };
    };
    const sc = agriRes.structuredContent;
    if (!sc) throw new Error("missing structuredContent");
    expect(sc.rows.length).toBeGreaterThanOrEqual(5);
    expect(sc.matchedIndustry).toBe("産業計");
    expect(sc.attribution?.sourceId).toBe("estat-wage-structure");
    expect(sc.confidence?.overall).toBe("estimated");

    const invalidRes = (await server.call("intel_get_wage_by_industry_tenure", {
      industry: "存在しない産業ABC",
    })) as { isError?: boolean };
    expect(invalidRes.isError).toBe(true);
  });
});
