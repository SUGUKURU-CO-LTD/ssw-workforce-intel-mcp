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
  version: "2.1.0",
  updatedAt: "2026-12-01",
  description:
    "支部候補スコア v2: 需要強度・産業規模・供給不足・支援不足・収益性・参入余地・推奨適合度の7軸で採点（欠損軸はゼロ重み再正規化）",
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
  industry: z.string().optional(),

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
  dataCompleteness: z
    .number()
    .min(0)
    .max(100)
    .describe("データ充足率（0-100%） / Data completeness percentage (0-100)"),
  missingAxes: z.array(z.string()).describe("欠損扱い（ゼロ重み）となった軸"),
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
 * 値を 0-100 に正規化する。maxValue が 0 以下の場合は 0 を返す。
 * Normalize a value to 0-100 range. Returns 0 when maxValue <= 0.
 */
function normalize(value: number, maxValue: number): number {
  if (maxValue <= 0 || value <= 0) return 0;
  return Math.min(100, Math.round((value / maxValue) * 100));
}

function weightedAverage(parts: Array<{ score: number; weight: number }>): number {
  const totalWeight = parts.reduce((sum, p) => sum + p.weight, 0);
  if (totalWeight <= 0) return 0;
  const total = parts.reduce((sum, p) => sum + p.score * p.weight, 0);
  return Math.round(total / totalWeight);
}

/**
 * 都道府県の特徴量群から支部候補スコア v2 を計算する。
 * 欠損データのある軸には固定値（50〜80点）を与えず、利用可能軸のみで重みを再正規化する。
 *
 * Calculate Branch Candidate Score v2 from prefecture feature vectors.
 * Missing axes are excluded with zero weight (no 50-80 pt inflation); weights are renormalized over available axes.
 */
export function calculateBranchScoresV2(
  features: PrefectureFeature[],
  options?: { priorityIndustries?: string[] },
): BranchScoreV2Result[] {
  return calculateBranchScoresV2Unsorted(features, options).sort(
    (a, b) => b.totalScore - a.totalScore,
  );
}

function calculateBranchScoresV2Unsorted(
  features: PrefectureFeature[],
  options?: { priorityIndustries?: string[] },
): BranchScoreV2Result[] {
  if (features.length === 0) return [];

  const priorityIndustries = options?.priorityIndustries ?? [];

  // コホート全体で各データソースが存在するか判定（欠損軸の偽インフレ防止）
  const maxJobOpenings = Math.max(...features.map((f) => f.activeJobOpenings), 0);
  const maxRatio = Math.max(...features.map((f) => f.jobToApplicantRatio), 0);
  const maxVacancy = Math.max(...features.map((f) => f.vacancyProxy), 0);
  const maxProduction = Math.max(...features.map((f) => f.productionValue), 0);
  const maxEstablishments = Math.max(...features.map((f) => f.establishments), 0);
  const maxEmployees = Math.max(...features.map((f) => f.employees), 0);
  const maxResidents = Math.max(...features.map((f) => f.currentResidents), 0);
  const maxExamPassers = Math.max(...features.map((f) => f.examPassers), 0);
  const maxSupportOrgs = Math.max(...features.map((f) => f.supportOrgCount), 0);
  const maxPopPerOrg = Math.max(...features.map((f) => f.populationPerOrg), 0);
  const maxCoverage = Math.max(...features.map((f) => f.supportOrgCoverage), 0);
  const maxWage = Math.max(...features.map((f) => f.averageWage), 0);
  const maxMarketSize = Math.max(...features.map((f) => f.marketSizeProxy), 0);
  const maxQuotaRemaining = Math.max(...features.map((f) => f.quotaRemaining), 0);
  const maxCompetitorDensity = Math.max(...features.map((f) => f.competitorDensity), 0);
  const hasGrowthData = features.some((f) => f.yoyGrowthRate !== 0);

  const weights = BRANCH_SCORE_V2_METHODOLOGY.axes;

  return features
    .map((f) => {
      const missingAxes: string[] = [];
      const activeAxes: Array<{ axis: ScoreAxis; score: number; weight: number }> = [];

      // 1. 需要強度
      const demandParts: Array<{ score: number; weight: number }> = [];
      if (maxJobOpenings > 0)
        demandParts.push({ score: normalize(f.activeJobOpenings, maxJobOpenings), weight: 0.5 });
      if (maxRatio > 0)
        demandParts.push({ score: normalize(f.jobToApplicantRatio, maxRatio), weight: 0.3 });
      if (maxVacancy > 0)
        demandParts.push({ score: normalize(f.vacancyProxy, maxVacancy), weight: 0.2 });
      const demandIntensity = demandParts.length > 0 ? weightedAverage(demandParts) : 0;
      if (demandParts.length > 0) {
        activeAxes.push({
          axis: "demandIntensity",
          score: demandIntensity,
          weight: weights.demandIntensity.weight,
        });
      } else {
        missingAxes.push("demandIntensity");
      }

      // 2. 産業規模
      const scaleParts: Array<{ score: number; weight: number }> = [];
      if (maxProduction > 0)
        scaleParts.push({ score: normalize(f.productionValue, maxProduction), weight: 0.5 });
      if (maxEstablishments > 0)
        scaleParts.push({ score: normalize(f.establishments, maxEstablishments), weight: 0.3 });
      if (maxEmployees > 0)
        scaleParts.push({ score: normalize(f.employees, maxEmployees), weight: 0.2 });
      const industryScale = scaleParts.length > 0 ? weightedAverage(scaleParts) : 0;
      if (scaleParts.length > 0) {
        activeAxes.push({
          axis: "industryScale",
          score: industryScale,
          weight: weights.industryScale.weight,
        });
      } else {
        missingAxes.push("industryScale");
      }

      // 3. 供給不足（未接続時は 80 点固定を付与しない）
      const supplyParts: Array<{ score: number; weight: number }> = [];
      if (maxResidents > 0) {
        supplyParts.push({
          score: Math.max(0, 100 - normalize(f.currentResidents, maxResidents)),
          weight: 0.6,
        });
      }
      if (maxExamPassers > 0) {
        supplyParts.push({
          score: Math.max(0, 100 - normalize(f.examPassers, maxExamPassers)),
          weight: 0.4,
        });
      }
      const supplyShortage = supplyParts.length > 0 ? weightedAverage(supplyParts) : 0;
      if (supplyParts.length > 0) {
        activeAxes.push({
          axis: "supplyShortage",
          score: supplyShortage,
          weight: weights.supplyShortage.weight,
        });
      } else {
        missingAxes.push("supplyShortage");
      }

      // 4. 支援不足（未接続時は 80 点固定を付与しない）
      const supportParts: Array<{ score: number; weight: number }> = [];
      if (maxSupportOrgs > 0 || maxPopPerOrg > 0) {
        const orgGap = f.supportOrgCount === 0 ? 100 : normalize(f.populationPerOrg, maxPopPerOrg);
        supportParts.push({ score: orgGap, weight: 0.6 });
      }
      if (maxCoverage > 0) {
        const coverageGap = Math.max(0, 100 - Math.round(f.supportOrgCoverage * 100));
        supportParts.push({ score: coverageGap, weight: 0.4 });
      }
      const supportShortage = supportParts.length > 0 ? weightedAverage(supportParts) : 0;
      if (supportParts.length > 0) {
        activeAxes.push({
          axis: "supportShortage",
          score: supportShortage,
          weight: weights.supportShortage.weight,
        });
      } else {
        missingAxes.push("supportShortage");
      }

      // 5. 収益性
      const profitParts: Array<{ score: number; weight: number }> = [];
      if (maxWage > 0)
        profitParts.push({ score: normalize(f.averageWage, maxWage), weight: 0.5 });
      if (maxMarketSize > 0)
        profitParts.push({ score: normalize(f.marketSizeProxy, maxMarketSize), weight: 0.5 });
      const profitability = profitParts.length > 0 ? weightedAverage(profitParts) : 0;
      if (profitParts.length > 0) {
        activeAxes.push({
          axis: "profitability",
          score: profitability,
          weight: weights.profitability.weight,
        });
      } else {
        missingAxes.push("profitability");
      }

      // 6. 参入余地（未接続の競合密度・成長率に 80/50 点を付与しない）
      const entryParts: Array<{ score: number; weight: number }> = [];
      if (maxQuotaRemaining > 0) {
        entryParts.push({ score: normalize(f.quotaRemaining, maxQuotaRemaining), weight: 0.4 });
      }
      if (maxCompetitorDensity > 0) {
        entryParts.push({
          score: Math.max(0, 100 - normalize(f.competitorDensity, maxCompetitorDensity)),
          weight: 0.3,
        });
      }
      if (hasGrowthData) {
        const growthBonus = Math.min(100, Math.max(0, Math.round(50 + f.yoyGrowthRate * 100)));
        entryParts.push({ score: growthBonus, weight: 0.3 });
      }
      const entryRoom = entryParts.length > 0 ? weightedAverage(entryParts) : 0;
      if (entryParts.length > 0) {
        activeAxes.push({
          axis: "entryRoom",
          score: entryRoom,
          weight: weights.entryRoom.weight,
        });
      } else {
        missingAxes.push("entryRoom");
      }

      // 7. 推奨適合度（priorityIndustries オプションを実反映）
      const matchesPriorityIndustry =
        priorityIndustries.length > 0 &&
        ((f.industry !== undefined && priorityIndustries.includes(f.industry)) ||
          (f.industry === undefined && f.isAgricultureRegion && priorityIndustries.includes("農業")));
      const priorityBoost = matchesPriorityIndustry ? 20 : 0;
      const fitScore =
        (f.isAgricultureRegion ? 30 : 0) +
        (f.isRuralArea ? 25 : 0) +
        (f.hasIndonesianCommunity ? 25 : 0) +
        (f.existingPresence ? 20 : 0) +
        priorityBoost;
      const strategicFit = Math.min(100, fitScore);
      activeAxes.push({
        axis: "strategicFit",
        score: strategicFit,
        weight: weights.strategicFit.weight,
      });

      // 利用可能軸のみでの重み再正規化
      const activeWeightSum = activeAxes.reduce((sum, a) => sum + a.weight, 0);
      const totalScore =
        activeWeightSum > 0
          ? Math.round(
              activeAxes.reduce((sum, a) => sum + a.score * a.weight, 0) / activeWeightSum,
            )
          : 0;
      const dataCompleteness = Math.min(100, Math.round(activeWeightSum * 100));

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
      if (matchesPriorityIndustry)
        insights.push(`指定優先分野（${priorityIndustries.join("・")}）に適合`);
      if (f.supportOrgCount === 0 && (maxSupportOrgs > 0 || maxPopPerOrg > 0))
        insights.push("登録支援機関ゼロ — 最優先参入候補");
      if (missingAxes.length > 0)
        insights.push(`欠損軸 ${missingAxes.length} 件（データ充足率 ${dataCompleteness}%）`);
      if (insights.length === 0) insights.push("総合スコアが閾値を超えた候補地域");

      return {
        prefecture: f.prefecture,
        prefCode: f.prefCode,
        totalScore,
        dataCompleteness,
        missingAxes,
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
    });
}

// ==========================================================================
// 支部候補スコア v3（市町村・スグクル投資判断軸対応）
// Branch Candidate Score v3 (Municipality & Sugukuru Investment Axes)
// ==========================================================================

export const BRANCH_SCORE_V3_METHODOLOGY = {
  version: "3.0.0",
  updatedAt: "2026-12-01",
  description:
    "支部候補スコア v3: v2 7軸基盤に加え、畜産/畑作ミックス・既存拠点距離・入管審査リード日数・最低賃金/社宅余力・月次限界利益見込の投資判断軸を統合（欠損軸はゼロ重み再正規化）",
  v2BaseWeight: 0.65,
  v3Axes: {
    livestockVsUplandMix: { weight: 0.07, label: "通年稼働安定性（畜産/畑作比率）" },
    distanceToExistingSitesKm: { weight: 0.07, label: "既存拠点シナジー（距離近接度）" },
    immigrationBureauLeadDays: { weight: 0.07, label: "入管COE審査スピード" },
    housingAndMinWageHeadroom: { weight: 0.07, label: "最賃・社宅採算余力" },
    estimatedMonthlyContributionYen: { weight: 0.07, label: "想定月次限界利益" },
  },
} as const;

export const BranchScoreV3FeatureSchema = PrefectureFeatureSchema.extend({
  municipality: z.string().optional(),
  /** 通年型（畜産・養鶏・通年ハウス）の比率 0.0〜1.0 */
  livestockVsUplandMix: z.number().min(0).max(1).optional(),
  /** 既存スグクル派遣先拠点までの最短距離 (km) */
  distanceToExistingSitesKm: z.number().nonnegative().optional(),
  /** 管轄地方出入国在留管理局の平均 COE/変更審査日数 */
  immigrationBureauLeadDays: z.number().positive().optional(),
  /** 2026年最低賃金・社宅家賃を控除した採算余力指標（0〜100） */
  housingAndMinWageHeadroom: z.number().min(0).max(100).optional(),
  /** 1名あたり想定月次限界利益（円） */
  estimatedMonthlyContributionYen: z.number().optional(),
});
export type BranchScoreV3Feature = z.infer<typeof BranchScoreV3FeatureSchema>;

export const BranchScoreV3ResultSchema = BranchScoreV2ResultSchema.extend({
  municipality: z.string().optional(),
  v3AxisScores: z.object({
    livestockVsUplandMix: z.number().min(0).max(100).nullable(),
    distanceToExistingSitesKm: z.number().min(0).max(100).nullable(),
    immigrationBureauLeadDays: z.number().min(0).max(100).nullable(),
    housingAndMinWageHeadroom: z.number().min(0).max(100).nullable(),
    estimatedMonthlyContributionYen: z.number().min(0).max(100).nullable(),
  }),
});
export type BranchScoreV3Result = z.infer<typeof BranchScoreV3ResultSchema>;

/**
 * 市町村・スグクル投資軸に対応した支部候補スコア v3 を算出する。
 * Computes Branch Score v3 with optional municipality and Sugukuru investment axes.
 */
export function computeBranchScoreV3(
  features: BranchScoreV3Feature[],
  options?: { priorityIndustries?: string[] },
): BranchScoreV3Result[] {
  if (features.length === 0) return [];

  const v2Results = calculateBranchScoresV2Unsorted(features, options);
  const maxContribution = Math.max(
    ...features.map((f) => f.estimatedMonthlyContributionYen ?? 0),
    100_000,
  );

  return features
    .map((f, idx) => {
      const base = v2Results[idx]!;
      const parts: Array<{ score: number; weight: number }> = [];
      if (base.dataCompleteness > 0) {
        parts.push({
          score: base.totalScore,
          weight: BRANCH_SCORE_V3_METHODOLOGY.v2BaseWeight * (base.dataCompleteness / 100),
        });
      }

      const v3Missing = [...base.missingAxes];
      const livestockScore =
        f.livestockVsUplandMix !== undefined
          ? Math.round(Math.min(1, Math.max(0, f.livestockVsUplandMix)) * 100)
          : null;
      if (livestockScore !== null) {
        parts.push({
          score: livestockScore,
          weight: BRANCH_SCORE_V3_METHODOLOGY.v3Axes.livestockVsUplandMix.weight,
        });
      } else {
        v3Missing.push("livestockVsUplandMix");
      }

      const distanceScore =
        f.distanceToExistingSitesKm !== undefined
          ? Math.round(Math.max(0, Math.min(100, (1 - f.distanceToExistingSitesKm / 200) * 100)))
          : null;
      if (distanceScore !== null) {
        parts.push({
          score: distanceScore,
          weight: BRANCH_SCORE_V3_METHODOLOGY.v3Axes.distanceToExistingSitesKm.weight,
        });
      } else {
        v3Missing.push("distanceToExistingSitesKm");
      }

      const leadDaysScore =
        f.immigrationBureauLeadDays !== undefined
          ? Math.round(
              Math.max(0, Math.min(100, ((120 - f.immigrationBureauLeadDays) / 90) * 100)),
            )
          : null;
      if (leadDaysScore !== null) {
        parts.push({
          score: leadDaysScore,
          weight: BRANCH_SCORE_V3_METHODOLOGY.v3Axes.immigrationBureauLeadDays.weight,
        });
      } else {
        v3Missing.push("immigrationBureauLeadDays");
      }

      const headroomScore =
        f.housingAndMinWageHeadroom !== undefined
          ? Math.round(Math.max(0, Math.min(100, f.housingAndMinWageHeadroom)))
          : null;
      if (headroomScore !== null) {
        parts.push({
          score: headroomScore,
          weight: BRANCH_SCORE_V3_METHODOLOGY.v3Axes.housingAndMinWageHeadroom.weight,
        });
      } else {
        v3Missing.push("housingAndMinWageHeadroom");
      }

      const contributionScore =
        f.estimatedMonthlyContributionYen !== undefined
          ? f.estimatedMonthlyContributionYen <= 0
            ? 0
            : Math.round(
                Math.min(100, (f.estimatedMonthlyContributionYen / maxContribution) * 100),
              )
          : null;
      if (contributionScore !== null) {
        parts.push({
          score: contributionScore,
          weight: BRANCH_SCORE_V3_METHODOLOGY.v3Axes.estimatedMonthlyContributionYen.weight,
        });
      } else {
        v3Missing.push("estimatedMonthlyContributionYen");
      }

      const totalScore = parts.length > 0 ? weightedAverage(parts) : 0;
      const totalPossibleWeight =
        BRANCH_SCORE_V3_METHODOLOGY.v2BaseWeight +
        BRANCH_SCORE_V3_METHODOLOGY.v3Axes.livestockVsUplandMix.weight +
        BRANCH_SCORE_V3_METHODOLOGY.v3Axes.distanceToExistingSitesKm.weight +
        BRANCH_SCORE_V3_METHODOLOGY.v3Axes.immigrationBureauLeadDays.weight +
        BRANCH_SCORE_V3_METHODOLOGY.v3Axes.housingAndMinWageHeadroom.weight +
        BRANCH_SCORE_V3_METHODOLOGY.v3Axes.estimatedMonthlyContributionYen.weight;
      const actualWeight = parts.reduce((sum, p) => sum + p.weight, 0);
      const dataCompleteness = Math.min(
        100,
        Math.round((actualWeight / totalPossibleWeight) * 100),
      );

      const priority: BranchScoreV3Result["priority"] =
        totalScore >= 80
          ? "immediate"
          : totalScore >= 65
            ? "high"
            : totalScore >= 50
              ? "watch"
              : totalScore >= 35
                ? "potential"
                : "low";

      const insights = [...base.insights];
      if (f.municipality) insights.unshift(`対象自治体: ${f.municipality}`);
      if (livestockScore !== null && livestockScore >= 65) {
        insights.push("通年稼働（畜産/養鶏/ハウス）比率が高く待機リスクが低い");
      }
      if (distanceScore !== null && distanceScore >= 70) {
        insights.push(`既存拠点から ${f.distanceToExistingSitesKm}km — 送迎・巡回訪問の共有が可能`);
      }

      return {
        ...base,
        ...(f.municipality ? { municipality: f.municipality } : {}),
        totalScore,
        dataCompleteness,
        missingAxes: v3Missing,
        priority,
        insights,
        methodology: `v${BRANCH_SCORE_V3_METHODOLOGY.version} (${BRANCH_SCORE_V3_METHODOLOGY.updatedAt})`,
        v3AxisScores: {
          livestockVsUplandMix: livestockScore,
          distanceToExistingSitesKm: distanceScore,
          immigrationBureauLeadDays: leadDaysScore,
          housingAndMinWageHeadroom: headroomScore,
          estimatedMonthlyContributionYen: contributionScore,
        },
      };
    })
    .sort((a, b) => b.totalScore - a.totalScore);
}
