/**
 * 支部候補スコア v2 — 多次元融合スコアリングエンジン。
 * 7 つの指標軸を重み付けし、我々が必要とされる地域を特定する。
 *
 * Branch Candidate Score v2 — Multi-dimensional fusion scoring engine.
 * Weights 7 metric axes to identify regions where support is needed most.
 *
 * Skor Kandidat Cabang v2 — Mesin penilaian fusi multi-dimensi.
 * Memberi bobot 7 sumbu metrik untuk mengidentifikasi wilayah di mana dukungan paling dibutuhkan.
 */

import { z } from "zod";

// ==========================================================================
// スコア設計の根拠（metadata）
// Scoring design rationale (metadata)
// Dasar rasional desain penilaian (metadata)
// ==========================================================================

/**
 * スコア方法論のバージョンと重み定義。
 * Scoring methodology version and weight definitions.
 * Versi metodologi penilaian dan definisi bobot.
 */
export const BRANCH_SCORE_V2_METHODOLOGY = {
  version: "2.0.0",
  updatedAt: "2026-05-11",
  description:
    "支部候補スコア v2: 需要強度・産業規模・供給不足・支援不足・収益性・参入余地・推奨適合度の7軸で採点",
  axes: {
    demandIntensity: {
      weight: 0.2,
      label: "需要強度",
      components: ["有効求人数", "求人倍率", "欠員率"],
    },
    industryScale: {
      weight: 0.15,
      label: "産業規模",
      components: ["生産高", "事業所数", "従業者数"],
    },
    supplyShortage: {
      weight: 0.15,
      label: "供給不足",
      components: ["試験合格者供給", "外国人在留者数", "送出国別パイプライン"],
    },
    supportShortage: {
      weight: 0.2,
      label: "支援不足",
      components: ["登録支援機関数", "対応分野", "人口あたり密度"],
    },
    profitability: {
      weight: 0.1,
      label: "収益性",
      components: ["平均賃金", "市場規模proxy", "想定支援単価"],
    },
    entryRoom: {
      weight: 0.1,
      label: "参入余地",
      components: ["受入枠残余", "競合密度", "成長率"],
    },
    strategicFit: {
      weight: 0.1,
      label: "推奨適合度",
      components: ["農業特化", "地方立地", "インドネシア人材", "既存ネットワーク"],
    },
  },
  totalWeight: 1.0,
} as const;

export type ScoreAxis = keyof typeof BRANCH_SCORE_V2_METHODOLOGY.axes;

// ==========================================================================
// 入力特徴量 / Input features / Fitur input
// ==========================================================================

/**
 * 支部候補スコア v2 で使用する都道府県の特徴量。
 * Prefecture feature vector used by Branch Candidate Score v2.
 * Vektor fitur prefektur yang digunakan oleh Skor Kandidat Cabang v2.
 */
export const PrefectureFeatureSchema = z.object({
  prefecture: z.string().min(1),
  prefCode: z.string().min(2).max(2),

  // 需要強度 / Demand intensity
  activeJobOpenings: z.number().nonnegative().default(0),
  jobToApplicantRatio: z.number().nonnegative().default(0),
  vacancyProxy: z.number().nonnegative().default(0),

  // 産業規模 / Industry scale
  productionValue: z.number().nonnegative().default(0),
  establishments: z.number().int().nonnegative().default(0),
  employees: z.number().int().nonnegative().default(0),

  // 供給不足 / Supply shortage
  examPassers: z.number().int().nonnegative().default(0),
  currentResidents: z.number().int().nonnegative().default(0),
  pipelineEstimate: z.number().int().nonnegative().default(0),

  // 支援不足 / Support shortage
  supportOrgCount: z.number().int().nonnegative().default(0),
  supportOrgCoverage: z.number().nonnegative().default(0),
  populationPerOrg: z.number().nonnegative().default(0),

  // 収益性 / Profitability
  averageWage: z.number().nonnegative().default(0),
  marketSizeProxy: z.number().nonnegative().default(0),

  // 参入余地 / Entry room
  quotaRemaining: z.number().nonnegative().default(0),
  competitorDensity: z.number().nonnegative().default(0),
  yoyGrowthRate: z.number().default(0),

  // 推奨適合度 / Strategic fit
  isAgricultureRegion: z.boolean().default(false),
  isRuralArea: z.boolean().default(false),
  hasIndonesianCommunity: z.boolean().default(false),
  existingPresence: z.boolean().default(false),
});
export type PrefectureFeature = z.infer<typeof PrefectureFeatureSchema>;

// ==========================================================================
// 出力スコア / Output score / Skor output
// ==========================================================================

/**
 * 支部候補スコア v2 の出力。
 * Branch Candidate Score v2 output.
 * Output Skor Kandidat Cabang v2.
 */
export const BranchScoreV2ResultSchema = z.object({
  prefecture: z.string().min(1),
  prefCode: z.string().min(2).max(2),
  totalScore: z.number().min(0).max(100),
  axisScores: z.object({
    demandIntensity: z.number().min(0).max(100),
    industryScale: z.number().min(0).max(100),
    supplyShortage: z.number().min(0).max(100),
    supportShortage: z.number().min(0).max(100),
    profitability: z.number().min(0).max(100),
    entryRoom: z.number().min(0).max(100),
    strategicFit: z.number().min(0).max(100),
  }),
  priority: z.enum(["immediate", "high", "watch", "potential", "low"]),
  insights: z.array(z.string()),
  methodology: z.string(),
});
export type BranchScoreV2Result = z.infer<typeof BranchScoreV2ResultSchema>;

// ==========================================================================
// スコアリングロジック / Scoring logic / Logika penilaian
// ==========================================================================

/**
 * 値を 0-100 に正規化する。maxValue が 0 の場合は 0 を返す。
 * Normalize a value to 0-100 range. Returns 0 when maxValue is 0.
 * Menormalkan nilai ke rentang 0-100. Mengembalikan 0 ketika maxValue adalah 0.
 */
function normalize(value: number, maxValue: number): number {
  if (maxValue <= 0) return 0;
  return Math.min(100, Math.round((value / maxValue) * 100));
}

/**
 * 都道府県の特徴量群から支部候補スコア v2 を計算する。
 * Calculate Branch Candidate Score v2 from prefecture feature vectors.
 * Menghitung Skor Kandidat Cabang v2 dari vektor fitur prefektur.
 */
export function calculateBranchScoresV2(
  features: PrefectureFeature[],
  options?: { priorityIndustries?: string[] },
): BranchScoreV2Result[] {
  if (features.length === 0) return [];

  void options?.priorityIndustries;

  // 各軸の最大値を取得（正規化用）
  const maxJobOpenings = Math.max(...features.map((f) => f.activeJobOpenings), 1);
  const maxRatio = Math.max(...features.map((f) => f.jobToApplicantRatio), 1);
  const maxProduction = Math.max(...features.map((f) => f.productionValue), 1);
  const maxEstablishments = Math.max(...features.map((f) => f.establishments), 1);
  const maxResidents = Math.max(...features.map((f) => f.currentResidents), 1);
  const maxPopPerOrg = Math.max(...features.map((f) => f.populationPerOrg), 1);
  const maxWage = Math.max(...features.map((f) => f.averageWage), 1);
  const maxMarketSize = Math.max(...features.map((f) => f.marketSizeProxy), 1);
  const maxQuotaRemaining = Math.max(...features.map((f) => f.quotaRemaining), 1);

  const weights = BRANCH_SCORE_V2_METHODOLOGY.axes;

  return features
    .map((f) => {
      // 需要強度: 求人が多く倍率が高い地域
      const demandIntensity = Math.round(
        normalize(f.activeJobOpenings, maxJobOpenings) * 0.5 +
          normalize(f.jobToApplicantRatio, maxRatio) * 0.3 +
          normalize(f.vacancyProxy, maxJobOpenings) * 0.2,
      );

      // 産業規模: 生産高と事業所数が大きい地域
      const industryScale = Math.round(
        normalize(f.productionValue, maxProduction) * 0.5 +
          normalize(f.establishments, maxEstablishments) * 0.3 +
          normalize(f.employees, maxEstablishments * 10) * 0.2,
      );

      // 供給不足: 外国人が少なく、試験合格者もパイプラインも不足
      const supplyGap =
        maxResidents > 0 ? Math.max(0, 100 - normalize(f.currentResidents, maxResidents)) : 50;
      const examSupplyGap =
        f.examPassers > 0
          ? Math.max(
              0,
              100 - normalize(f.examPassers, Math.max(...features.map((x) => x.examPassers), 1)),
            )
          : 80;
      const supplyShortage = Math.round(supplyGap * 0.6 + examSupplyGap * 0.4);

      // 支援不足: 人口あたりの支援機関が少ない地域
      const orgGap = f.supportOrgCount === 0 ? 100 : normalize(f.populationPerOrg, maxPopPerOrg);
      const coverageGap =
        f.supportOrgCoverage > 0 ? Math.max(0, 100 - Math.round(f.supportOrgCoverage * 100)) : 80;
      const supportShortage = Math.round(orgGap * 0.6 + coverageGap * 0.4);

      // 収益性: 平均賃金が高く市場規模が大きい → 手数料・支援料の期待値
      const profitability = Math.round(
        normalize(f.averageWage, maxWage) * 0.5 + normalize(f.marketSizeProxy, maxMarketSize) * 0.5,
      );

      // 参入余地: 受入枠に余裕があり競合が少なく成長中
      const quotaScore = normalize(f.quotaRemaining, maxQuotaRemaining);
      const competitorGap =
        f.competitorDensity > 0 ? Math.max(0, 100 - Math.round(f.competitorDensity)) : 80;
      const growthBonus = Math.min(100, Math.max(0, Math.round(50 + f.yoyGrowthRate * 100)));
      const entryRoom = Math.round(quotaScore * 0.4 + competitorGap * 0.3 + growthBonus * 0.3);

      // 推奨適合度: 農業地域、地方、インドネシアコミュニティ、既存拠点
      const fitScore =
        (f.isAgricultureRegion ? 30 : 0) +
        (f.isRuralArea ? 25 : 0) +
        (f.hasIndonesianCommunity ? 25 : 0) +
        (f.existingPresence ? 20 : 0);
      const strategicFit = Math.min(100, fitScore);

      // 総合スコア（重み付け合算）
      const totalScore = Math.round(
        demandIntensity * weights.demandIntensity.weight +
          industryScale * weights.industryScale.weight +
          supplyShortage * weights.supplyShortage.weight +
          supportShortage * weights.supportShortage.weight +
          profitability * weights.profitability.weight +
          entryRoom * weights.entryRoom.weight +
          strategicFit * weights.strategicFit.weight,
      );

      // 優先度判定
      const priority: BranchScoreV2Result["priority"] =
        totalScore >= 80
          ? "immediate"
          : totalScore >= 65
            ? "high"
            : totalScore >= 50
              ? "watch"
              : totalScore >= 35
                ? "potential"
                : "low";

      // インサイト生成
      const insights: string[] = [];
      if (demandIntensity >= 70)
        insights.push(`需要強度が高い（求人 ${f.activeJobOpenings.toLocaleString()} 件）`);
      if (supportShortage >= 70)
        insights.push(
          `支援機関が不足（機関数 ${f.supportOrgCount}、人口比 ${Math.round(f.populationPerOrg).toLocaleString()} 人/機関）`,
        );
      if (supplyShortage >= 70)
        insights.push(`外国人供給が不足（在留 ${f.currentResidents.toLocaleString()} 名）`);
      if (entryRoom >= 70)
        insights.push(`参入余地が大きい（受入枠残余 ${f.quotaRemaining.toLocaleString()} 名）`);
      if (strategicFit >= 60) insights.push("農業・地方・インドネシア特化と高い推奨適合度");
      if (f.supportOrgCount === 0) insights.push("登録支援機関ゼロ — 最優先参入候補");
      if (insights.length === 0) insights.push("総合スコアが閾値を超えた候補地域");

      return {
        prefecture: f.prefecture,
        prefCode: f.prefCode,
        totalScore,
        axisScores: {
          demandIntensity,
          industryScale,
          supplyShortage,
          supportShortage,
          profitability,
          entryRoom,
          strategicFit,
        },
        priority,
        insights,
        methodology: `v${BRANCH_SCORE_V2_METHODOLOGY.version} (${BRANCH_SCORE_V2_METHODOLOGY.updatedAt})`,
      };
    })
    .sort((a, b) => b.totalScore - a.totalScore);
}
