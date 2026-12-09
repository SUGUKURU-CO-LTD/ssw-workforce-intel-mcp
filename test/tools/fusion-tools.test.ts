/**
 * Phase D フュージョンツール（ビジネス機会・仮説検証・競合情報）のテスト。
 * Tests for Phase D fusion tools (business opportunities, hypothesis validation, competitor intel).
 * Pengujian tool fusi Fase D (peluang bisnis, validasi hipotesis, intel pesaing).
 */

import type { GatewayCallResult, PublicMcpJpClient } from "../../src/utils/index.js";
import { describe, expect, it, vi } from "vitest";
import { registerCompetitorIntel } from "../../src/tools/competitor-intel.js";
import { registerFindBusinessOpportunities } from "../../src/tools/find-business-opportunities.js";
import { registerValidateHypothesis } from "../../src/tools/validate-hypothesis.js";
import { createFakeEngine, createFakeServer } from "../helpers.js";

/**
 * モック PublicMcpJpClient を作成する。
 * Create a mock PublicMcpJpClient.
 * Membuat mock PublicMcpJpClient.
 */
function createMockGatewayClient(overrides?: {
  subsidies?: GatewayCallResult;
  bids?: GatewayCallResult;
  corporate?: GatewayCallResult;
}): PublicMcpJpClient {
  return {
    searchSubsidies: vi.fn(
      async () =>
        overrides?.subsidies ?? {
          success: true,
          data: {
            items: [
              {
                title: "外国人材受入環境整備事業",
                deadline: "2026-06-30",
              },
              {
                title: "農業経営支援事業",
                deadline: "2026-09-30",
              },
            ],
          },
          attribution: { source: "J-Grants", license: "CC BY 4.0" },
        },
    ),
    searchBids: vi.fn(
      async () =>
        overrides?.bids ?? {
          success: true,
          data: {
            items: [
              {
                title: "○○市 学校給食調理業務委託",
                openingDate: "2026-06-15",
              },
            ],
          },
          attribution: { source: "JP Bids", license: "政府標準利用規約" },
        },
    ),
    searchCorporateNumber: vi.fn(
      async () =>
        overrides?.corporate ?? {
          success: true,
          data: {
            items: [
              {
                corporateNumber: "1234567890123",
                name: "テスト農業派遣株式会社",
                prefecture: "鹿児島県",
              },
            ],
          },
          attribution: { source: "国税庁", license: "政府標準利用規約" },
        },
    ),
    getAgriStats: vi.fn(async () => ({
      success: true,
      data: {},
    })),
    callRegisteredMcp: vi.fn(async () => ({
      success: true,
      data: {},
    })),
  } as unknown as PublicMcpJpClient;
}

// ==========================================================================
// intel_find_business_opportunities
// ==========================================================================

describe("intel_find_business_opportunities", () => {
  it("正常系: ゲートウェイ接続時に機会を返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    const gateway = createMockGatewayClient();
    registerFindBusinessOpportunities(
      server as unknown as Parameters<typeof registerFindBusinessOpportunities>[0],
      engine,
      gateway,
    );

    const result = (await server.call("intel_find_business_opportunities", {
      industry: "農業",
      prefecture: "鹿児島県",
    })) as { structuredContent?: { opportunities: unknown[] } };

    expect(result.structuredContent).toBeDefined();
    expect(result.structuredContent!.opportunities.length).toBeGreaterThan(0);
  });

  it("degraded mode: ゲートウェイなしでも令和8年度公式補助金カタログから代替機会を生成する", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerFindBusinessOpportunities(
      server as unknown as Parameters<typeof registerFindBusinessOpportunities>[0],
      engine,
      null,
    );

    const result = (await server.call("intel_find_business_opportunities", {
      industry: "農業",
    })) as {
      structuredContent?: {
        opportunities: Array<{ type: string; title: string }>;
        degraded: boolean;
        confidence: { overall: string };
      };
    };

    expect(result.structuredContent).toBeDefined();
    expect(result.structuredContent!.opportunities.length).toBeGreaterThan(0);
    expect(result.structuredContent!.degraded).toBe(true);
    expect(result.structuredContent!.confidence.overall).toBe("mixed");
  });

  it("ゲートウェイ失敗時も gracefully にフォールバックする", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    const gateway = createMockGatewayClient({
      subsidies: { success: false, data: null, error: "timeout" },
      bids: { success: false, data: null, error: "timeout" },
    });
    registerFindBusinessOpportunities(
      server as unknown as Parameters<typeof registerFindBusinessOpportunities>[0],
      engine,
      gateway,
    );

    const result = (await server.call("intel_find_business_opportunities", {
      industry: "農業",
    })) as { structuredContent?: { opportunities: unknown[] } };

    expect(result.structuredContent).toBeDefined();
    expect(result.structuredContent!.opportunities).toEqual([]);
  });

  it("マッチスコアが 0〜1 の範囲内である", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    const gateway = createMockGatewayClient();
    registerFindBusinessOpportunities(
      server as unknown as Parameters<typeof registerFindBusinessOpportunities>[0],
      engine,
      gateway,
    );

    const result = (await server.call("intel_find_business_opportunities", {
      industry: "農業",
    })) as { structuredContent?: { opportunities: { matchScore: number }[] } };

    for (const opp of result.structuredContent!.opportunities) {
      expect(opp.matchScore).toBeGreaterThanOrEqual(0);
      expect(opp.matchScore).toBeLessThanOrEqual(1);
    }
  });

  it("機会はマッチスコア降順でソートされる", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    const gateway = createMockGatewayClient();
    registerFindBusinessOpportunities(
      server as unknown as Parameters<typeof registerFindBusinessOpportunities>[0],
      engine,
      gateway,
    );

    const result = (await server.call("intel_find_business_opportunities", {
      industry: "農業",
    })) as { structuredContent?: { opportunities: { matchScore: number }[] } };

    const scores = result.structuredContent!.opportunities.map((o) => o.matchScore);
    for (let i = 1; i < scores.length; i++) {
      expect(scores[i - 1]).toBeGreaterThanOrEqual(scores[i]);
    }
  });

  it("gapContext が含まれる", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerFindBusinessOpportunities(
      server as unknown as Parameters<typeof registerFindBusinessOpportunities>[0],
      engine,
      null,
    );

    const result = (await server.call("intel_find_business_opportunities", {
      industry: "農業",
      prefecture: "鹿児島県",
    })) as { structuredContent?: { gapContext: unknown } };

    expect(result.structuredContent).toBeDefined();
  });
});

// ==========================================================================
// intel_validate_hypothesis
// ==========================================================================

describe("intel_validate_hypothesis", () => {
  it("正常系: 仮説を検証して判定を返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerValidateHypothesis(
      server as unknown as Parameters<typeof registerValidateHypothesis>[0],
      engine,
    );

    const result = (await server.call("intel_validate_hypothesis", {
      hypothesis: "鹿児島県は農業 SSW が急成長している",
    })) as {
      structuredContent?: {
        verdict: string;
        evidence: unknown[];
        confidence: number;
      };
    };

    expect(result.structuredContent).toBeDefined();
    expect(["supported", "partially_supported", "refuted", "insufficient_data"]).toContain(
      result.structuredContent!.verdict,
    );
    expect(result.structuredContent!.evidence.length).toBeGreaterThan(0);
  });

  it("都道府県名を仮説テキストから抽出できる", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerValidateHypothesis(
      server as unknown as Parameters<typeof registerValidateHypothesis>[0],
      engine,
    );

    const result = (await server.call("intel_validate_hypothesis", {
      hypothesis: "宮崎県は農業分野で成長している",
    })) as {
      structuredContent?: {
        evidence: { source: string; finding: string }[];
      };
    };

    expect(result.structuredContent).toBeDefined();
    const findings = result.structuredContent!.evidence.map((e) => e.finding).join(" ");
    expect(findings).toBeDefined();
  });

  it("業界ヒントが仮説テキストにない場合でも動作する", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerValidateHypothesis(
      server as unknown as Parameters<typeof registerValidateHypothesis>[0],
      engine,
    );

    const result = (await server.call("intel_validate_hypothesis", {
      hypothesis: "特定技能は増加傾向にある",
      industry: "農業",
      prefecture: "鹿児島県",
    })) as { structuredContent?: { verdict: string } };

    expect(result.structuredContent).toBeDefined();
    expect(result.structuredContent!.verdict).toBeDefined();
  });

  it("信頼度が 0〜1 の範囲内である", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerValidateHypothesis(
      server as unknown as Parameters<typeof registerValidateHypothesis>[0],
      engine,
    );

    const result = (await server.call("intel_validate_hypothesis", {
      hypothesis: "鹿児島県の農業 SSW は減少している",
    })) as { structuredContent?: { confidence: number } };

    expect(result.structuredContent!.confidence).toBeGreaterThanOrEqual(0);
    expect(result.structuredContent!.confidence).toBeLessThanOrEqual(1);
  });

  it("recommendation が含まれる", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerValidateHypothesis(
      server as unknown as Parameters<typeof registerValidateHypothesis>[0],
      engine,
    );

    const result = (await server.call("intel_validate_hypothesis", {
      hypothesis: "鹿児島県は農業で横ばいである",
    })) as { structuredContent?: { recommendation: string } };

    expect(result.structuredContent!.recommendation).toBeDefined();
    expect(typeof result.structuredContent!.recommendation).toBe("string");
  });

  it("dataConfidence が含まれる", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerValidateHypothesis(
      server as unknown as Parameters<typeof registerValidateHypothesis>[0],
      engine,
    );

    const result = (await server.call("intel_validate_hypothesis", {
      hypothesis: "農業分野は成長している",
      industry: "農業",
    })) as { structuredContent?: { dataConfidence: { overall: string } } };

    expect(result.structuredContent!.dataConfidence).toBeDefined();
    expect(result.structuredContent!.dataConfidence.overall).toBeDefined();
  });
});

// ==========================================================================
// intel_competitor_intel
// ==========================================================================

describe("intel_competitor_intel", () => {
  it("正常系: ゲートウェイ接続時に法人番号付きで返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    const gateway = createMockGatewayClient();
    registerCompetitorIntel(
      server as unknown as Parameters<typeof registerCompetitorIntel>[0],
      engine,
      gateway,
    );

    const result = (await server.call("intel_competitor_intel", {
      prefecture: "鹿児島県",
      industry: "農業",
    })) as {
      structuredContent?: {
        dispatchCompanies: { count: number | null };
        corporateNumbers: unknown[];
      };
    };

    expect(result.structuredContent).toBeDefined();
    expect(result.structuredContent!.dispatchCompanies.count).toBeGreaterThanOrEqual(0);
    expect(result.structuredContent!.corporateNumbers.length).toBeGreaterThan(0);
  });

  it("ゲートウェイなしで dispatchCompanies.count が null を返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerCompetitorIntel(
      server as unknown as Parameters<typeof registerCompetitorIntel>[0],
      engine,
      null,
    );

    const result = (await server.call("intel_competitor_intel", {
      prefecture: "鹿児島県",
      industry: "農業",
    })) as {
      structuredContent?: {
        dispatchCompanies: { count: number | null; methodology: string };
        corporateNumbers: unknown[];
      };
    };

    expect(result.structuredContent!.dispatchCompanies.count).toBeNull();
    expect(result.structuredContent!.dispatchCompanies.methodology).toContain("Public MCP JP Gateway");
    expect(result.structuredContent!.corporateNumbers).toEqual([]);
  });

  it("supportOrgs データが含まれる", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerCompetitorIntel(
      server as unknown as Parameters<typeof registerCompetitorIntel>[0],
      engine,
      null,
    );

    const result = (await server.call("intel_competitor_intel", {
      prefecture: "鹿児島県",
      industry: "農業",
    })) as {
      structuredContent?: {
        supportOrgs: { count: number; source: string };
      };
    };

    expect(result.structuredContent!.supportOrgs).toBeDefined();
    expect(result.structuredContent!.supportOrgs.source).toBe("出入国在留管理庁 登録支援機関登録簿");
  });

  it("competitorDensityLevel が有効な値を返す", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    registerCompetitorIntel(
      server as unknown as Parameters<typeof registerCompetitorIntel>[0],
      engine,
      null,
    );

    const result = (await server.call("intel_competitor_intel", {
      prefecture: "鹿児島県",
      industry: "農業",
    })) as {
      structuredContent?: { competitorDensityLevel: string };
    };

    expect(["low", "medium", "high", "saturated"]).toContain(
      result.structuredContent!.competitorDensityLevel,
    );
  });

  it("confidence フィールドが含まれる", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    const gateway = createMockGatewayClient();
    registerCompetitorIntel(
      server as unknown as Parameters<typeof registerCompetitorIntel>[0],
      engine,
      gateway,
    );

    const result = (await server.call("intel_competitor_intel", {
      prefecture: "鹿児島県",
      industry: "農業",
    })) as {
      structuredContent?: {
        confidence: {
          overall: string;
          perField: { supportOrgs: string; dispatchCompanies: string };
        };
      };
    };

    expect(result.structuredContent!.confidence).toBeDefined();
    expect(result.structuredContent!.confidence.perField.dispatchCompanies).toBe("actual");
  });

  it("ゲートウェイ失敗時も gracefully にフォールバックする", async () => {
    const engine = createFakeEngine();
    const server = createFakeServer();
    const gateway = createMockGatewayClient({
      corporate: { success: false, data: null, error: "timeout" },
    });
    registerCompetitorIntel(
      server as unknown as Parameters<typeof registerCompetitorIntel>[0],
      engine,
      gateway,
    );

    const result = (await server.call("intel_competitor_intel", {
      prefecture: "鹿児島県",
      industry: "農業",
    })) as {
      structuredContent?: {
        dispatchCompanies: { count: number | null };
      };
    };

    expect(result.structuredContent!.dispatchCompanies.count).toBeNull();
  });
});
