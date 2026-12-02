import type { SswStatsRow, UnderservedRegion } from "../types/intel.js";
import type { LaborStats, SupportOrgStats } from "./data-fetcher.js";
import { getPrefecturePopulation } from "./prefectures.js";

/** 非農業分野の総就業者に対する標準産業シェア（industryWorkers 未指定時の推計用） */
const NON_AGRI_WORKFORCE_SHARE: Record<string, number> = {
  介護: 0.08,
  ビルクリーニング: 0.03,
  工業製品製造業: 0.15,
  建設: 0.08,
  "造船・舶用工業": 0.01,
  自動車整備: 0.02,
  航空: 0.01,
  宿泊: 0.03,
  漁業: 0.01,
  飲食料品製造業: 0.05,
  外食業: 0.06,
  自動車運送業: 0.04,
  鉄道: 0.01,
  林業: 0.01,
  木材産業: 0.01,
  物流倉庫: 0.04,
  リネンサプライ: 0.01,
  資源循環: 0.01,
};

function resolveRelevantWorkers(labor: LaborStats, industry?: string): number {
  if (labor.industryWorkers !== undefined) {
    return labor.industryWorkers;
  }
  if (!industry || industry === "農業") {
    return labor.agriculturalWorkers;
  }
  const share = NON_AGRI_WORKFORCE_SHARE[industry] ?? 0.05;
  return Math.round(labor.totalWorkers * share);
}

/**
 * 人口10万人あたりの登録支援機関数（線形密度）を算出する。
 * Computes linear registered support organization density per 100k population.
 */
export function computeSupportOrgDensity(
  support: SupportOrgStats | undefined,
  prefecture: string,
): number {
  if (!support || support.registeredOrgCount <= 0) return 0;
  const derivedPopulation =
    support.population ??
    (support.populationPerOrg > 0
      ? support.registeredOrgCount * support.populationPerOrg
      : getPrefecturePopulation(prefecture));
  if (derivedPopulation <= 0) return 0;
  return support.registeredOrgCount / Math.max(0.1, derivedPopulation / 100_000);
}

/**
 * 労働力 × 外国人依存度 × 支援機関密度のクロス分析を行う純粋関数。
 * Pure function that cross-analyzes labor × foreign dependency × support org density.
 * Fungsi murni yang menganalisis silang tenaga kerja × ketergantungan asing × kepadatan organisasi pendukung.
 */
export function calculateGap(
  laborStats: LaborStats[],
  sswStats: SswStatsRow[],
  supportOrgStats: SupportOrgStats[],
  options?: { industry?: string },
): UnderservedRegion[] {
  const sswByPrefecture = new Map<string, number>();
  for (const row of sswStats) {
    const current = sswByPrefecture.get(row.prefecture) ?? 0;
    sswByPrefecture.set(row.prefecture, current + row.count);
  }

  const supportByPrefecture = new Map<string, SupportOrgStats>();
  for (const org of supportOrgStats) {
    supportByPrefecture.set(org.prefecture, org);
  }

  const regions: UnderservedRegion[] = [];

  for (const labor of laborStats) {
    const sswCount = sswByPrefecture.get(labor.prefecture) ?? 0;
    const support = supportByPrefecture.get(labor.prefecture);

    const relevantWorkers = resolveRelevantWorkers(labor, options?.industry);
    const laborGap =
      labor.totalWorkers > 0
        ? Math.max(0, relevantWorkers * labor.ageOver60Rate - sswCount)
        : 0;

    const foreignDependencyRate = labor.totalWorkers > 0 ? sswCount / labor.totalWorkers : 0;

    const supportOrgDensity = computeSupportOrgDensity(support, labor.prefecture);

    const gapScore = computeGapScore(
      laborGap,
      foreignDependencyRate,
      supportOrgDensity,
      labor.ageOver60Rate,
    );

    const rationale = buildRationale(
      laborGap,
      foreignDependencyRate,
      supportOrgDensity,
      labor.ageOver60Rate,
    );

    regions.push({
      prefecture: labor.prefecture,
      laborGap: Math.round(laborGap),
      foreignDependencyRate: Math.round(foreignDependencyRate * 10000) / 10000,
      supportOrgDensity: Math.round(supportOrgDensity * 100) / 100,
      gapScore: Math.round(gapScore),
      rationale,
    });
  }

  return regions.sort((a, b) => b.gapScore - a.gapScore);
}

function computeGapScore(
  laborGap: number,
  foreignDependencyRate: number,
  supportOrgDensity: number,
  ageOver60Rate: number,
): number {
  const laborGapNorm = Math.min(laborGap / 5000, 1) * 40;
  const agingFactor = Math.min(ageOver60Rate, 1) * 25;
  const lowDependencyFactor = Math.max(0, 1 - foreignDependencyRate * 10) * 20;
  // 人口10万人あたり10機関以上で充足(0点)、0機関で最大不足(15点)
  const lowSupportFactor = Math.max(0, 1 - supportOrgDensity / 10) * 15;

  return Math.min(
    100,
    Math.max(0, laborGapNorm + agingFactor + lowDependencyFactor + lowSupportFactor),
  );
}

function buildRationale(
  laborGap: number,
  foreignDependencyRate: number,
  supportOrgDensity: number,
  ageOver60Rate: number,
): string {
  const parts: string[] = [];

  if (ageOver60Rate > 0.4) {
    parts.push(`高齢化率${Math.round(ageOver60Rate * 100)}%`);
  }
  if (laborGap > 1000) {
    parts.push(`推定労働力不足${Math.round(laborGap)}人`);
  }
  if (foreignDependencyRate < 0.05) {
    parts.push("外国人依存度が低く参入余地あり");
  }
  if (supportOrgDensity < 5) {
    parts.push("支援機関密度が低い");
  }

  return parts.length > 0 ? parts.join("、") : "特記事項なし";
}
