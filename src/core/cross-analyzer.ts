import type { SswStatsRow, UnderservedRegion } from "../types/intel.js";
import type { LaborStats, SupportOrgStats } from "./data-fetcher.js";

/**
 * 労働力 × 外国人依存度 × 支援機関密度のクロス分析を行う純粋関数。
 * Pure function that cross-analyzes labor × foreign dependency × support org density.
 * Fungsi murni yang menganalisis silang tenaga kerja × ketergantungan asing × kepadatan organisasi pendukung.
 */
export function calculateGap(
  laborStats: LaborStats[],
  sswStats: SswStatsRow[],
  supportOrgStats: SupportOrgStats[],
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

    const laborGap =
      labor.totalWorkers > 0
        ? Math.max(0, labor.agriculturalWorkers * labor.ageOver60Rate - sswCount)
        : 0;

    const foreignDependencyRate = labor.totalWorkers > 0 ? sswCount / labor.totalWorkers : 0;

    const supportOrgDensity = support
      ? support.registeredOrgCount / Math.max(1, support.populationPerOrg / 10000)
      : 0;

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
  const lowSupportFactor = Math.max(0, 1 - supportOrgDensity) * 15;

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
  if (supportOrgDensity < 0.5) {
    parts.push("支援機関密度が低い");
  }

  return parts.length > 0 ? parts.join("、") : "特記事項なし";
}
