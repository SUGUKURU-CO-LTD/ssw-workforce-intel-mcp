/**
 * 支部候補スコア v2 / v3 の単体テスト。
 * Unit tests for Branch Candidate Score v2 / v3 (zero-weight renormalization, dataCompleteness, v3 Sugukuru axes).
 */

import { describe, expect, it } from "vitest";
import {
  BRANCH_SCORE_V2_METHODOLOGY,
  BRANCH_SCORE_V3_METHODOLOGY,
  type BranchScoreV3Feature,
  calculateBranchScoresV2,
  computeBranchScoreV3,
  type PrefectureFeature,
} from "../../src/core/branch-score-v2.js";

function makeFullFeature(overrides?: Partial<PrefectureFeature>): PrefectureFeature {
  return {
    prefecture: "鹿児島県",
    prefCode: "46",
    industry: "農業",
    activeJobOpenings: 500,
    jobToApplicantRatio: 1.8,
    vacancyProxy: 120,
    productionValue: 525_300,
    establishments: 2500,
    employees: 15000,
    examPassers: 400,
    currentResidents: 2400,
    pipelineEstimate: 300,
    supportOrgCount: 15,
    supportOrgCoverage: 0.4,
    populationPerOrg: 105_000,
    averageWage: 221,
    marketSizeProxy: 525_300,
    quotaRemaining: 29_250,
    competitorDensity: 15,
    yoyGrowthRate: 0.22,
    isAgricultureRegion: true,
    isRuralArea: true,
    hasIndonesianCommunity: true,
    existingPresence: true,
    ...overrides,
  };
}

describe("calculateBranchScoresV2", () => {
  it("空配列に対して空配列を返す", () => {
    expect(calculateBranchScoresV2([])).toEqual([]);
  });

  it("全7軸が揃っている場合は dataCompleteness === 100 で missingAxes が空", () => {
    const results = calculateBranchScoresV2([
      makeFullFeature(),
      makeFullFeature({
        prefecture: "茨城県",
        prefCode: "08",
        activeJobOpenings: 300,
        productionValue: 511_100,
        supportOrgCount: 40,
        populationPerOrg: 70_000,
        yoyGrowthRate: 0.1,
      }),
    ]);

    expect(results).toHaveLength(2);
    for (const r of results) {
      expect(r.dataCompleteness).toBe(100);
      expect(r.missingAxes).toEqual([]);
      expect(r.totalScore).toBeGreaterThanOrEqual(0);
      expect(r.totalScore).toBeLessThanOrEqual(100);
    }
    expect(BRANCH_SCORE_V2_METHODOLOGY.totalWeight).toBe(1.0);
  });

  it("欠損軸に偽の 50〜80 点を付与せず、ゼロ重み再正規化と dataCompleteness を正しく計算する", () => {
    // Only strategicFit (weight 0.10) is non-zero; all 6 quantitative axes are 0 (missing)
    const sparse: PrefectureFeature = {
      prefecture: "宮崎県",
      prefCode: "45",
      industry: "農業",
      activeJobOpenings: 0,
      jobToApplicantRatio: 0,
      vacancyProxy: 0,
      productionValue: 0,
      establishments: 0,
      employees: 0,
      examPassers: 0,
      currentResidents: 0,
      pipelineEstimate: 0,
      supportOrgCount: 0,
      supportOrgCoverage: 0,
      populationPerOrg: 0,
      averageWage: 0,
      marketSizeProxy: 0,
      quotaRemaining: 0,
      competitorDensity: 0,
      yoyGrowthRate: 0,
      isAgricultureRegion: true,
      isRuralArea: true,
      hasIndonesianCommunity: true,
      existingPresence: false,
    };

    const [result] = calculateBranchScoresV2([sparse], { priorityIndustries: ["農業"] });
    expect(result).toBeDefined();
    // strategicFit weight = 0.10 -> dataCompleteness = 10%
    expect(result!.dataCompleteness).toBe(10);
    expect(result!.missingAxes).toEqual([
      "demandIntensity",
      "industryScale",
      "supplyShortage",
      "supportShortage",
      "profitability",
      "entryRoom",
    ]);
    // Missing axes must be 0 (not inflated 50-80)
    expect(result!.axisScores.demandIntensity).toBe(0);
    expect(result!.axisScores.supplyShortage).toBe(0);
    expect(result!.axisScores.supportShortage).toBe(0);
    // strategicFit = 30 + 25 + 25 + 20(priorityBoost) = 100
    expect(result!.axisScores.strategicFit).toBe(100);
    // Renormalized over only strategicFit -> 100
    expect(result!.totalScore).toBe(100);
  });
});

describe("computeBranchScoreV3", () => {
  it("市町村・スグクル投資5軸を統合し v3AxisScores と dataCompleteness を返す", () => {
    const kagoV3: BranchScoreV3Feature = {
      ...makeFullFeature(),
      municipality: "鹿屋市",
      livestockVsUplandMix: 0.72,
      distanceToExistingSitesKm: 25,
      immigrationBureauLeadDays: 42,
      housingAndMinWageHeadroom: 88,
      estimatedMonthlyContributionYen: 92_000,
    };
    const ibarakiV3: BranchScoreV3Feature = {
      ...makeFullFeature({
        prefecture: "茨城県",
        prefCode: "08",
        activeJobOpenings: 320,
        supportOrgCount: 35,
        populationPerOrg: 80_000,
      }),
      municipality: "鉾田市",
      livestockVsUplandMix: 0.15,
      distanceToExistingSitesKm: 150,
      immigrationBureauLeadDays: 78,
      housingAndMinWageHeadroom: 45,
      estimatedMonthlyContributionYen: 40_000,
    };

    const results = computeBranchScoreV3([ibarakiV3, kagoV3], { priorityIndustries: ["農業"] });

    expect(results).toHaveLength(2);
    // Higher livestock/proximity/COE-speed/contribution should rank 鹿児島県 (鹿屋市) first
    expect(results[0]!.prefecture).toBe("鹿児島県");
    expect(results[0]!.municipality).toBe("鹿屋市");
    expect(results[0]!.dataCompleteness).toBe(100);
    expect(results[0]!.v3AxisScores.livestockVsUplandMix).toBe(72);
    expect(results[0]!.v3AxisScores.distanceToExistingSitesKm).toBe(88);
    expect(results[0]!.v3AxisScores.immigrationBureauLeadDays).toBe(87);
    expect(results[0]!.v3AxisScores.housingAndMinWageHeadroom).toBe(88);
    expect(results[0]!.v3AxisScores.estimatedMonthlyContributionYen).toBe(92);
    expect(results[0]!.methodology).toContain(`v${BRANCH_SCORE_V3_METHODOLOGY.version}`);
    expect(results[0]!.insights.some((i) => i.includes("鹿屋市"))).toBe(true);
  });

  it("v3 任意軸が欠損している場合は null と missingAxes を返しゼロ重み再正規化する", () => {
    const partial: BranchScoreV3Feature = {
      ...makeFullFeature(),
      municipality: "都城市",
      livestockVsUplandMix: 0.8,
    };
    const [res] = computeBranchScoreV3([partial]);
    expect(res!.v3AxisScores.livestockVsUplandMix).toBe(80);
    expect(res!.v3AxisScores.distanceToExistingSitesKm).toBeNull();
    expect(res!.v3AxisScores.immigrationBureauLeadDays).toBeNull();
    expect(res!.missingAxes).toContain("distanceToExistingSitesKm");
    expect(res!.missingAxes).toContain("estimatedMonthlyContributionYen");
    expect(res!.dataCompleteness).toBeLessThan(100);
  });
});
