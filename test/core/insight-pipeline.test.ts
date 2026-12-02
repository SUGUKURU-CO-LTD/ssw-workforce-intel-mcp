/**
 * Insight パイプライン（quota-damped logistic forecastDemand & detectSignals 基準母数ガード）のテスト。
 * Unit tests for insight-pipeline (quota-damped logistic forecastDemand & previousCount >= 20 guard in detectSignals).
 */

import { describe, expect, it } from "vitest";
import { detectSignals, forecastDemand } from "../../src/core/insight-pipeline.js";

describe("forecastDemand", () => {
  it("枠上限に近づくにつれて増加が減衰し、fiveYearQuota を決して超えない", () => {
    const res = forecastDemand({
      industry: "農業",
      currentCount: 68_000,
      previousCount: 50_000,
      fiveYearQuota: 73_300,
      monthsBetween: 12,
    });

    expect(res.forecasts).toHaveLength(3);
    expect(res.forecasts.map((f) => f.horizon)).toEqual(["6m", "12m", "24m"]);

    const [p6, p12, p24] = res.forecasts;
    expect(p6!.predictedResidents).toBeGreaterThanOrEqual(68_000);
    expect(p12!.predictedResidents).toBeGreaterThanOrEqual(p6!.predictedResidents);
    expect(p24!.predictedResidents).toBeGreaterThanOrEqual(p12!.predictedResidents);

    // Must never overshoot fiveYearQuota (73,300) even under rapid prior growth
    for (const point of res.forecasts) {
      expect(point.predictedResidents).toBeLessThanOrEqual(73_300);
      expect(point.predictedQuotaUtilization).toBeLessThanOrEqual(1);
      expect(point.confidenceInterval.upper).toBeLessThanOrEqual(73_300);
      expect(point.confidenceInterval.lower).toBeLessThanOrEqual(point.predictedResidents);
    }
    expect(res.confidence).toBe("medium");
  });

  it("減少トレンドでも 0 未満にならない", () => {
    const res = forecastDemand({
      industry: "漁業",
      currentCount: 150,
      previousCount: 400,
      fiveYearQuota: 17_000,
      monthsBetween: 24,
    });

    expect(res.confidence).toBe("high");
    for (const point of res.forecasts) {
      expect(point.predictedResidents).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("detectSignals", () => {
  it("previousCount < 20 の小標本急増（1 -> 2 名で +100% 等）では rapid_growth_region を発火しない", () => {
    const signals = detectSignals({
      growthData: [
        {
          industry: "農業",
          prefecture: "鳥取県",
          previousCount: 1,
          currentCount: 2,
          growthRate: 1.0,
        },
        {
          industry: "農業",
          prefecture: "島根県",
          previousCount: 19,
          currentCount: 40,
          growthRate: 1.1,
        },
      ],
    });

    expect(signals.filter((s) => s.type === "rapid_growth_region")).toHaveLength(0);
  });

  it("previousCount >= 20 かつ growthRate > 0.3 の場合は rapid_growth_region を発火する", () => {
    const signals = detectSignals({
      growthData: [
        {
          industry: "農業",
          prefecture: "鹿児島県",
          previousCount: 20,
          currentCount: 31,
          growthRate: 0.55,
        },
      ],
      quotaStatus: [
        {
          industry: "飲食料品製造業",
          currentCount: 145_000,
          fiveYearQuota: 148_500,
          utilizationRate: 0.976,
        },
      ],
      gapData: [
        {
          industry: "農業",
          prefecture: "宮崎県",
          gapScore: 82.4,
          supportOrgCount: 2,
        },
      ],
    });

    expect(signals.some((s) => s.type === "rapid_growth_region" && s.prefecture === "鹿児島県")).toBe(true);
    expect(signals.some((s) => s.type === "quota_approaching_limit")).toBe(true);
    expect(signals.some((s) => s.type === "competition_vacuum" && s.prefecture === "宮崎県")).toBe(true);
    // Sorted by severity: high first
    expect(signals[0]!.severity).toBe("high");
  });
});
