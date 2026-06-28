/**
 * Intel インサイト生成パイプライン。
 * 統計シグナルから新しい知見を発見し、記事草案・予測・戦略提言を出力する。
 *
 * Intel Insight Generation Pipeline.
 * Discovers insights from statistical signals, outputting article drafts, forecasts, and strategy recommendations.
 *
 * Pipeline Pembuatan Insight Intel.
 * Menemukan insight dari sinyal statistik, menghasilkan draft artikel, perkiraan, dan rekomendasi strategi.
 */

// ==========================================================================
// シグナル検出 / Signal detection / Deteksi sinyal
// ==========================================================================

export type SignalType =
  | "quota_approaching_limit"
  | "rapid_growth_region"
  | "underserved_gap_widening"
  | "new_supply_corridor"
  | "wage_pressure_rising"
  | "competition_vacuum"
  | "seasonal_demand_spike";

export interface DetectedSignal {
  type: SignalType;
  severity: "high" | "medium" | "low";
  title: string;
  description: string;
  industry: string;
  prefecture?: string;
  metric: string;
  currentValue: number;
  previousValue?: number;
  changeRate?: number;
  detectedAt: string;
  actionableInsight: string;
}

/**
 * 閣議決定の枠消化ペースから将来予測を行う。
 * Forecasts future demand based on quota consumption pace.
 * Memperkirakan permintaan masa depan berdasarkan laju konsumsi kuota.
 */
export interface DemandForecast {
  industry: string;
  prefecture: string | undefined;
  forecasts: ForecastPoint[];
  methodology: string;
  confidence: "high" | "medium" | "low";
  assumptions: string[];
}

export interface ForecastPoint {
  targetDate: string;
  horizon: "6m" | "12m" | "24m";
  predictedResidents: number;
  predictedQuotaUtilization: number;
  predictedGap: number;
  confidenceInterval: { lower: number; upper: number };
}

// ==========================================================================
// 記事草案 / Article draft / Draft artikel
// ==========================================================================

export interface InsightArticle {
  title: string;
  subtitle: string;
  tags: string[];
  targetPlatform: "zenn" | "qiita" | "blog" | "internal";
  sections: ArticleSection[];
  attribution: string[];
  generatedAt: string;
  confidence: "high" | "medium" | "low";
  editorialNotes: string[];
}

export interface ArticleSection {
  heading: string;
  body: string;
  dataPoints?: { label: string; value: string; source: string }[];
  isEstimate: boolean;
}

// ==========================================================================
// シグナル検出ロジック / Signal detection logic / Logika deteksi sinyal
// ==========================================================================

export interface QuotaStatusForSignal {
  industry: string;
  currentCount: number;
  fiveYearQuota: number;
  utilizationRate: number;
}

export interface GrowthDataForSignal {
  industry: string;
  prefecture: string;
  currentCount: number;
  previousCount: number;
  growthRate: number;
}

export interface GapDataForSignal {
  industry: string;
  prefecture: string;
  gapScore: number;
  supportOrgCount: number;
}

/**
 * 統計データからシグナルを検出する。
 * Detect signals from statistical data.
 * Mendeteksi sinyal dari data statistik.
 */
export function detectSignals(data: {
  quotaStatus?: QuotaStatusForSignal[];
  growthData?: GrowthDataForSignal[];
  gapData?: GapDataForSignal[];
}): DetectedSignal[] {
  const signals: DetectedSignal[] = [];
  const now = new Date().toISOString();

  if (data.quotaStatus) {
    for (const q of data.quotaStatus) {
      if (q.utilizationRate >= 0.9) {
        signals.push({
          type: "quota_approaching_limit",
          severity: q.utilizationRate >= 0.95 ? "high" : "medium",
          title: `${q.industry}: 受入枠が${Math.round(q.utilizationRate * 100)}%消化`,
          description: `${q.industry}分野は5年間受入見込数${q.fiveYearQuota.toLocaleString()}人に対し、現在${q.currentCount.toLocaleString()}人が在留。枠の${Math.round(q.utilizationRate * 100)}%が消化済み。`,
          industry: q.industry,
          metric: "quota_utilization",
          currentValue: q.utilizationRate,
          detectedAt: now,
          actionableInsight: `${q.industry}分野は枠が逼迫。新規受入は今後制限される可能性が高い。既存の配置最適化と他分野への展開を検討すべき。`,
        });
      }
    }
  }

  if (data.growthData) {
    for (const g of data.growthData) {
      if (g.growthRate > 0.3) {
        signals.push({
          type: "rapid_growth_region",
          severity: g.growthRate > 0.5 ? "high" : "medium",
          title: `${g.prefecture}（${g.industry}）: 前年比+${Math.round(g.growthRate * 100)}%の急成長`,
          description: `${g.prefecture}の${g.industry}分野で特定技能在留者が前年比${Math.round(g.growthRate * 100)}%増加（${g.previousCount}→${g.currentCount}名）。`,
          industry: g.industry,
          prefecture: g.prefecture,
          metric: "yoy_growth",
          currentValue: g.currentCount,
          previousValue: g.previousCount,
          changeRate: g.growthRate,
          detectedAt: now,
          actionableInsight: `急成長地域は支援需要も急増する。先行参入で市場シェアを確保できる。`,
        });
      }
    }
  }

  if (data.gapData) {
    for (const g of data.gapData) {
      if (g.gapScore >= 70 && g.supportOrgCount <= 2) {
        signals.push({
          type: "competition_vacuum",
          severity: "high",
          title: `${g.prefecture}（${g.industry}）: 競合真空地帯（支援機関${g.supportOrgCount}社）`,
          description: `${g.prefecture}の${g.industry}分野はGapスコア${g.gapScore.toFixed(1)}だが登録支援機関が${g.supportOrgCount}社しかない。`,
          industry: g.industry,
          prefecture: g.prefecture,
          metric: "competition_vacuum",
          currentValue: g.gapScore,
          detectedAt: now,
          actionableInsight: `競合がほぼ不在の市場。即時参入で独占的ポジションを確立可能。`,
        });
      }
    }
  }

  return signals.sort((a, b) => {
    const severityOrder = { high: 0, medium: 1, low: 2 };
    return severityOrder[a.severity] - severityOrder[b.severity];
  });
}

// ==========================================================================
// 需要予測 / Demand forecast / Perkiraan permintaan
// ==========================================================================

/**
 * 線形外挿法による簡易需要予測。
 * Simple demand forecast using linear extrapolation.
 * Perkiraan permintaan sederhana menggunakan ekstrapolasi linier.
 */
export function forecastDemand(params: {
  industry: string;
  prefecture?: string | undefined;
  currentCount: number;
  previousCount: number;
  fiveYearQuota: number;
  monthsBetween?: number | undefined;
}): DemandForecast {
  const {
    industry,
    prefecture,
    currentCount,
    previousCount,
    fiveYearQuota,
    monthsBetween = 6,
  } = params;

  const monthlyGrowth = (currentCount - previousCount) / monthsBetween;
  const annualGrowthRate = (monthlyGrowth * 12) / Math.max(previousCount, 1);

  const horizons: Array<{ label: "6m" | "12m" | "24m"; months: number }> = [
    { label: "6m", months: 6 },
    { label: "12m", months: 12 },
    { label: "24m", months: 24 },
  ];

  const forecasts: ForecastPoint[] = horizons.map(({ label, months }) => {
    const predicted = Math.round(currentCount + monthlyGrowth * months);
    const utilization = predicted / fiveYearQuota;
    const uncertainty = 0.15 * (months / 6);
    return {
      targetDate: new Date(Date.now() + months * 30 * 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10),
      horizon: label,
      predictedResidents: Math.max(0, predicted),
      predictedQuotaUtilization: Math.min(1, utilization),
      predictedGap: Math.max(0, fiveYearQuota - predicted),
      confidenceInterval: {
        lower: Math.max(0, Math.round(predicted * (1 - uncertainty))),
        upper: Math.round(predicted * (1 + uncertainty)),
      },
    };
  });

  const confidence: DemandForecast["confidence"] =
    monthsBetween >= 12 ? "medium" : monthsBetween >= 6 ? "low" : "low";

  return {
    industry,
    prefecture,
    forecasts,
    methodology: `線形外挿法（月間増加数 ${monthlyGrowth.toFixed(0)} 人を基に予測）。年率成長 ${(annualGrowthRate * 100).toFixed(1)}%。`,
    confidence,
    assumptions: [
      "現在の月間増加ペースが継続すると仮定",
      "政策変更・経済ショック・送出国事情の変化は考慮していない",
      "季節変動は平滑化されている",
      "推定値であり、実測値ではない",
    ],
  };
}

// ==========================================================================
// 記事生成 / Article generation / Pembuatan artikel
// ==========================================================================

/**
 * 検出されたシグナルから記事草案を生成する。
 * Generate an article draft from detected signals.
 * Menghasilkan draft artikel dari sinyal yang terdeteksi.
 */
export function generateInsightArticle(params: {
  signals: DetectedSignal[];
  forecasts?: DemandForecast[] | undefined;
  targetPlatform: InsightArticle["targetPlatform"];
  industry: string;
}): InsightArticle {
  const { signals, forecasts, targetPlatform, industry } = params;
  const now = new Date().toISOString();

  const topSignals = signals.filter((s) => s.industry === industry || !s.industry).slice(0, 5);
  const relevantForecasts = forecasts?.filter((f) => f.industry === industry) ?? [];

  const sections: ArticleSection[] = [];

  sections.push({
    heading: "概要",
    body: `${industry}分野の特定技能在留者の最新動向を分析しました。${topSignals.length}件の注目シグナルが検出されています。`,
    isEstimate: false,
  });

  if (topSignals.length > 0) {
    sections.push({
      heading: "注目シグナル",
      body: topSignals
        .map((s, i) => `${i + 1}. **${s.title}**\n   ${s.description}\n   → ${s.actionableInsight}`)
        .join("\n\n"),
      dataPoints: topSignals.map((s) => ({
        label: s.title,
        value: `${s.currentValue}${s.changeRate ? ` (変化率 ${(s.changeRate * 100).toFixed(1)}%)` : ""}`,
        source: "Workforce Intel",
      })),
      isEstimate: false,
    });
  }

  if (relevantForecasts.length > 0) {
    const fc = relevantForecasts[0]!;
    sections.push({
      heading: "需要予測",
      body: `${fc.forecasts
        .map(
          (p) =>
            `- ${p.horizon}後（${p.targetDate}）: 在留者 ${p.predictedResidents.toLocaleString()}人（枠消化 ${(p.predictedQuotaUtilization * 100).toFixed(1)}%）`,
        )
        .join("\n")}\n\n※ ${fc.methodology}`,
      dataPoints: fc.forecasts.map((p) => ({
        label: `${p.horizon}後予測`,
        value: `${p.predictedResidents.toLocaleString()}人`,
        source: "独自推計（線形外挿）",
      })),
      isEstimate: true,
    });
  }

  sections.push({
    heading: "戦略的示唆",
    body:
      topSignals
        .filter((s) => s.severity === "high")
        .map((s) => `- ${s.actionableInsight}`)
        .join("\n") || "- 現時点で緊急の戦略変更を示唆するシグナルはありません。",
    isEstimate: false,
  });

  const title = `【${industry}分野】特定技能の最新動向と${topSignals.length > 0 ? "注目シグナル" : "市場概況"}`;

  return {
    title,
    subtitle: `${new Date().toLocaleDateString("ja-JP")} — Workforce Intel が自動検出した統計シグナルに基づく分析`,
    tags: [industry, "特定技能", "統計分析", "需要予測", "支部候補"],
    targetPlatform,
    sections,
    attribution: [
      "出入国在留管理庁 在留外国人統計",
      "令和6年3月29日閣議決定「特定技能の受入れ見込数の再設定」",
      "厚生労働省 職業安定業務統計",
      "Workforce Intel（推計値を含む）",
    ],
    generatedAt: now,
    confidence: topSignals.some((s) => s.severity === "high") ? "high" : "medium",
    editorialNotes: [
      "この記事は AI が統計シグナルに基づいて生成した草案です。公開前に人間のレビューが必要です。",
      "推定値と実測値を明確に区別してください。",
      "数値の最終確認は公式統計の原典に当たってください。",
    ],
  };
}
