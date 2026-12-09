import { z } from "zod";

// ==========================================================================
// Workforce Intel 共通型定義
// Common type definitions for Workforce Intel layer
// Definisi tipe umum untuk lapisan Workforce Intel
// ==========================================================================

// ==========================================================================
// Attribution（必須化）— 他スキーマより先に定義
// Attribution (mandatory) — defined before other schemas
// Atribusi (wajib) — didefinisikan sebelum skema lain
// ==========================================================================

/**
 * データソースの帰属情報スキーマ。
 * Schema for data source attribution.
 * Skema atribusi sumber data.
 */
export const IntelAttributionSchema = z.object({
  sourceId: z.string().optional(),
  source: z.string().min(1),
  sourceUrl: z.string().url().optional(),
  license: z.string().optional(),
  asOf: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  note: z.string().optional(),
});
export type IntelAttribution = z.infer<typeof IntelAttributionSchema>;

// ==========================================================================
// 信頼度メタデータ
// Confidence metadata for data quality transparency
// Metadata kepercayaan untuk transparansi kualitas data
// ==========================================================================

/**
 * データ信頼度スキーマ。各フィールドが実測値か推計値かを明示する。
 * Data confidence schema. Makes explicit whether each field is actual or estimated.
 * Skema kepercayaan data. Menjelaskan apakah setiap bidang adalah aktual atau estimasi.
 */
export const ConfidenceSchema = z.object({
  overall: z.enum(["actual", "estimated", "missing", "mixed", "degraded"]),
  perField: z.record(z.string(), z.enum(["actual", "estimated", "missing"])),
  methodology: z.string().optional(),
});
export type Confidence = z.infer<typeof ConfidenceSchema>;

// ==========================================================================
// 都道府県別 SSW 統計行
// Per-prefecture SSW statistics row
// Baris statistik SSW per prefektur
// ==========================================================================

/**
 * 都道府県別 SSW 在留者統計の 1 行。
 * A single row of per-prefecture SSW resident statistics.
 * Satu baris statistik penduduk SSW per prefektur.
 */
export const SswStatsRowSchema = z.object({
  prefecture: z.string().min(1),
  industry: z.string().min(1),
  count: z.number().int().nonnegative(),
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
export type SswStatsRow = z.infer<typeof SswStatsRowSchema>;

// ==========================================================================
// intel_get_ssw_stats
// ==========================================================================

/**
 * intel_get_ssw_stats の入力スキーマ。
 * Input schema for intel_get_ssw_stats tool.
 * Skema input untuk tool intel_get_ssw_stats.
 */
export const GetSswStatsInputSchema = z
  .object({
    industry: z
      .string()
      .min(1)
      .optional()
      .describe("対象分野（省略時は全19分野集計） / Target industry (all 19 if omitted)"),
    prefecture: z
      .string()
      .optional()
      .describe("都道府県（省略時は全国） / Prefecture (all if omitted)"),
    asOf: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .describe("基準日 / Reference date (YYYY-MM-DD)"),
  })
  .strict();
export type GetSswStatsInput = z.infer<typeof GetSswStatsInputSchema>;

/**
 * intel_get_ssw_stats の出力スキーマ。
 */
export const GetSswStatsOutputSchema = z.object({
  rows: z.array(SswStatsRowSchema),
  source: z.string(),
  fetchedAt: z.string(),
  attribution: IntelAttributionSchema.optional(),
  confidence: ConfidenceSchema.optional(),
  degraded: z.boolean().optional(),
  degradedReasons: z.array(z.string()).optional(),
});
export type GetSswStatsOutput = z.infer<typeof GetSswStatsOutputSchema>;

// ==========================================================================
// intel_find_underserved_regions
// ==========================================================================

/**
 * 空白地域分析の 1 結果行。
 * A single result row from underserved region analysis.
 * Satu baris hasil analisis wilayah yang kurang terlayani.
 */
export const UnderservedRegionSchema = z.object({
  prefecture: z.string().min(1),
  laborGap: z.number(),
  foreignDependencyRate: z.number(),
  supportOrgDensity: z.number(),
  gapScore: z.number().min(0).max(100),
  rationale: z.string(),
});
export type UnderservedRegion = z.infer<typeof UnderservedRegionSchema>;

/**
 * intel_find_underserved_regions の入力スキーマ。
 * Input schema for intel_find_underserved_regions tool.
 * Skema input untuk tool intel_find_underserved_regions.
 */
export const FindUnderservedRegionsInputSchema = z
  .object({
    industry: z.string().min(1).describe("対象分野 / Target industry"),
    prefecture: z
      .string()
      .optional()
      .describe("都道府県（省略時は全国） / Prefecture (all if omitted)"),
  })
  .strict();
export type FindUnderservedRegionsInput = z.infer<typeof FindUnderservedRegionsInputSchema>;

/**
 * intel_find_underserved_regions の出力スキーマ。
 */
export const FindUnderservedRegionsOutputSchema = z.object({
  regions: z.array(UnderservedRegionSchema),
  asOf: z.string(),
  attribution: IntelAttributionSchema.optional(),
  confidence: ConfidenceSchema.optional(),
  degraded: z.boolean().optional(),
  degradedReasons: z.array(z.string()).optional(),
});
export type FindUnderservedRegionsOutput = z.infer<typeof FindUnderservedRegionsOutputSchema>;

// ==========================================================================
// intel_compare_prefectures
// ==========================================================================

/**
 * intel_compare_prefectures の入力スキーマ。
 * Input schema for intel_compare_prefectures tool.
 * Skema input untuk tool intel_compare_prefectures.
 */
export const ComparePrefecturesInputSchema = z
  .object({
    industry: z.string().min(1).describe("対象分野 / Target industry"),
    prefectures: z
      .array(z.string().min(1))
      .min(2)
      .max(10)
      .describe("比較する都道府県（2〜10） / Prefectures to compare (2-10)"),
    metric: z
      .enum(["gapScore", "sswCount", "laborGap", "supportOrgDensity"])
      .default("gapScore")
      .describe("比較指標 / Comparison metric"),
  })
  .strict();
export type ComparePrefecturesInput = z.infer<typeof ComparePrefecturesInputSchema>;

/** 1 都道府県の比較結果行 */
export const PrefectureComparisonRowSchema = z.object({
  prefecture: z.string().min(1),
  rank: z.number().int().positive(),
  value: z.number(),
  label: z.string(),
});
export type PrefectureComparisonRow = z.infer<typeof PrefectureComparisonRowSchema>;

/**
 * intel_compare_prefectures の出力スキーマ。
 */
export const ComparePrefecturesOutputSchema = z.object({
  industry: z.string(),
  metric: z.string(),
  rows: z.array(PrefectureComparisonRowSchema),
  asOf: z.string(),
  attribution: IntelAttributionSchema.optional(),
  confidence: ConfidenceSchema.optional(),
  degraded: z.boolean().optional(),
  degradedReasons: z.array(z.string()).optional(),
});
export type ComparePrefecturesOutput = z.infer<typeof ComparePrefecturesOutputSchema>;

// ==========================================================================
// intel_get_industry_growth
// ==========================================================================

/**
 * intel_get_industry_growth の入力スキーマ。
 * Input schema for intel_get_industry_growth tool.
 * Skema input untuk tool intel_get_industry_growth.
 */
export const GetIndustryGrowthInputSchema = z
  .object({
    industry: z.string().min(1).describe("対象分野 / Target industry"),
    prefecture: z
      .string()
      .optional()
      .describe("都道府県（省略時は全国） / Prefecture (all if omitted)"),
    fromYear: z.number().int().min(2019).max(2030).optional().describe("開始年 / Start year"),
    toYear: z.number().int().min(2019).max(2030).optional().describe("終了年 / End year"),
  })
  .strict();
export type GetIndustryGrowthInput = z.infer<typeof GetIndustryGrowthInputSchema>;

/** 年次成長データ行 */
export const IndustryGrowthRowSchema = z.object({
  year: z.number().int(),
  sswCount: z.number().int().nonnegative(),
  yoyGrowthRate: z.number().nullable(),
});
export type IndustryGrowthRow = z.infer<typeof IndustryGrowthRowSchema>;

/**
 * intel_get_industry_growth の出力スキーマ。
 */
export const GetIndustryGrowthOutputSchema = z.object({
  industry: z.string(),
  prefecture: z.string().nullable(),
  rows: z.array(IndustryGrowthRowSchema),
  cagr: z.number().nullable(),
  availableYears: z.array(z.number().int()).optional(),
  insufficientHistory: z.boolean().optional(),
  attribution: IntelAttributionSchema.optional(),
  confidence: ConfidenceSchema.optional(),
  degraded: z.boolean().optional(),
  degradedReasons: z.array(z.string()).optional(),
});
export type GetIndustryGrowthOutput = z.infer<typeof GetIndustryGrowthOutputSchema>;

// ==========================================================================
// intel_recommend_target_regions
// ==========================================================================

/**
 * intel_recommend_target_regions の入力スキーマ。
 * Input schema for intel_recommend_target_regions tool.
 * Skema input untuk tool intel_recommend_target_regions.
 */
export const RecommendTargetRegionsInputSchema = z
  .object({
    industry: z.string().min(1).describe("対象分野 / Target industry"),
    topN: z.number().int().min(1).max(47).default(5).describe("上位件数 / Top N"),
    minGapScore: z.number().min(0).max(100).default(50).describe("最低ギャップスコア / Min gap score"),
  })
  .strict();
export type RecommendTargetRegionsInput = z.infer<typeof RecommendTargetRegionsInputSchema>;

/** 推奨地域の 1 行 */
export const TargetRegionRowSchema = z.object({
  prefecture: z.string().min(1),
  gapScore: z.number().min(0).max(100),
  priority: z.enum(["high", "medium", "low"]),
  reasons: z.array(z.string()),
  estimatedDemand: z.number().int().nonnegative(),
});
export type TargetRegionRow = z.infer<typeof TargetRegionRowSchema>;

/**
 * intel_recommend_target_regions の出力スキーマ。
 */
export const RecommendTargetRegionsOutputSchema = z.object({
  industry: z.string(),
  recommendations: z.array(TargetRegionRowSchema),
  generatedAt: z.string(),
  attribution: IntelAttributionSchema.optional(),
  confidence: ConfidenceSchema.optional(),
  degraded: z.boolean().optional(),
  degradedReasons: z.array(z.string()).optional(),
});
export type RecommendTargetRegionsOutput = z.infer<typeof RecommendTargetRegionsOutputSchema>;

// ==========================================================================
// intel_get_competition_density
// ==========================================================================

/**
 * intel_get_competition_density の入力スキーマ。
 * Input schema for intel_get_competition_density tool.
 * Skema input untuk tool intel_get_competition_density.
 */
export const GetCompetitionDensityInputSchema = z
  .object({
    industry: z
      .string()
      .min(1)
      .optional()
      .describe("対象分野（省略時は全分野合計） / Target industry (all industries if omitted)"),
    prefecture: z
      .string()
      .optional()
      .describe("都道府県（省略時は全国） / Prefecture (all if omitted)"),
  })
  .strict();
export type GetCompetitionDensityInput = z.infer<typeof GetCompetitionDensityInputSchema>;

/** 1 都道府県の競合密度行 */
export const CompetitionDensityRowSchema = z.object({
  prefecture: z.string().min(1),
  dispatchCompaniesActual: z.number().int().nonnegative().nullable(),
  supportOrgsCount: z.number().int().nonnegative(),
  sswCountPerOrg: z.number().nullable(),
  densityLevel: z.enum(["undersupplied", "low", "medium", "high", "saturated"]),
});
export type CompetitionDensityRow = z.infer<typeof CompetitionDensityRowSchema>;

/**
 * intel_get_competition_density の出力スキーマ。
 */
export const GetCompetitionDensityOutputSchema = z.object({
  industry: z.string(),
  rows: z.array(CompetitionDensityRowSchema),
  asOf: z.string(),
  attribution: IntelAttributionSchema.optional(),
  confidence: ConfidenceSchema.optional(),
  degraded: z.boolean().optional(),
  degradedReasons: z.array(z.string()).optional(),
});
export type GetCompetitionDensityOutput = z.infer<typeof GetCompetitionDensityOutputSchema>;

// ==========================================================================
// intel_get_quota_status
// 閣議決定 受け入れ見込み数 vs 現在在留者数
// Cabinet Decision quota vs current residents
// Kuota Keputusan Kabinet vs penduduk saat ini
// ==========================================================================

/**
 * intel_get_quota_status の入力スキーマ。
 * Input schema for intel_get_quota_status.
 * Skema input untuk intel_get_quota_status.
 */
export const GetQuotaStatusInputSchema = z
  .object({
    industry: z
      .string()
      .optional()
      .describe("分野名（省略時は全 19 分野） / Industry (all 19 if omitted)"),
    includeNew2024: z
      .boolean()
      .default(true)
      .describe("R6追加4分野を含む / Include 4 FY2024 industries"),
  })
  .strict();
export type GetQuotaStatusInput = z.infer<typeof GetQuotaStatusInputSchema>;

/** 分野別 枠利用状況の 1 行 */
export const QuotaStatusRowSchema = z.object({
  industry: z.string().min(1),
  fiveYearQuota: z.number().int().nonnegative().nullable(),
  currentCount: z.number().int().nonnegative(),
  utilizationRate: z.number().min(0),
  remaining: z.number().int().nullable(),
  remainingRate: z.number().min(0).max(1).nullable(),
  urgencyLevel: z.enum(["critical", "high", "medium", "low", "new"]),
  isNew2024: z.boolean(),
  periodLabel: z.string(),
});
export type QuotaStatusRow = z.infer<typeof QuotaStatusRowSchema>;

/**
 * intel_get_quota_status の出力スキーマ。
 */
export const GetQuotaStatusOutputSchema = z.object({
  rows: z.array(QuotaStatusRowSchema),
  totalQuota: z.number().int(),
  totalCurrent: z.number().int(),
  totalUtilizationRate: z.number(),
  quotaPeriod: z.object({ start: z.string(), end: z.string(), labelJa: z.string() }),
  asOf: z.string(),
  attribution: IntelAttributionSchema.optional(),
  confidence: ConfidenceSchema.optional(),
  degraded: z.boolean().optional(),
  degradedReasons: z.array(z.string()).optional(),
});
export type GetQuotaStatusOutput = z.infer<typeof GetQuotaStatusOutputSchema>;

// ==========================================================================
// intel_find_branch_candidates
// 支部候補地域分析（登録支援機関数 × 生産高 × 労働ギャップ × 有効求人数）
// Branch candidate analysis (support org count × production output × labor gap × job openings)
// Analisis kandidat cabang (jumlah org pendukung × output produksi × gap tenaga kerja × lowongan kerja)
// ==========================================================================

/**
 * intel_find_branch_candidates の入力スキーマ。
 * Input schema for intel_find_branch_candidates.
 * Skema input untuk intel_find_branch_candidates.
 */
export const FindBranchCandidatesInputSchema = z
  .object({
    industry: z.string().min(1).describe("対象分野 / Target industry"),
    topN: z.number().int().min(1).max(47).default(10).describe("上位件数 / Top N"),
    minBranchScore: z.number().min(0).max(100).default(40).describe("最低スコア / Min branch score"),
  })
  .strict();
export type FindBranchCandidatesInput = z.infer<typeof FindBranchCandidatesInputSchema>;

/** 支部候補スコアの内訳 */
export const BranchScoreBreakdownSchema = z.object({
  supportOrgGapScore: z.number(),
  laborGapScore: z.number(),
  jobOpeningScore: z.number(),
  quotaHeadroomScore: z.number(),
});
export type BranchScoreBreakdown = z.infer<typeof BranchScoreBreakdownSchema>;

/** 支部候補地域の 1 行 */
export const BranchCandidateRowSchema = z.object({
  prefecture: z.string().min(1),
  branchScore: z.number().min(0).max(100),
  priority: z.enum(["immediate", "watch", "potential"]),
  breakdown: BranchScoreBreakdownSchema,
  supportOrgCount: z.number().int().nonnegative(),
  foreignWorkerCount: z.number().int().nonnegative(),
  estimatedJobOpenings: z.number().int().nonnegative(),
  laborGap: z.number(),
  reasons: z.array(z.string()),
});
export type BranchCandidateRow = z.infer<typeof BranchCandidateRowSchema>;

/**
 * intel_find_branch_candidates の出力スキーマ。
 */
export const FindBranchCandidatesOutputSchema = z.object({
  industry: z.string(),
  candidates: z.array(BranchCandidateRowSchema),
  generatedAt: z.string(),
  methodology: z.string(),
  attribution: IntelAttributionSchema.optional(),
  confidence: ConfidenceSchema.optional(),
  degraded: z.boolean().optional(),
  degradedReasons: z.array(z.string()).optional(),
});
export type FindBranchCandidatesOutput = z.infer<typeof FindBranchCandidatesOutputSchema>;

// ==========================================================================
// intel_get_wage_by_visa_status
// 外国人労働者の在留資格別賃金（年次推移）
// Foreign workers' wage by visa-status category (annual time series)
// Upah pekerja asing per kategori status visa (deret waktu tahunan)
// ==========================================================================

/**
 * 在留資格区分コード。賃金構造基本統計調査の集約区分に準拠。
 * Visa-status category code aligned with the Basic Survey on Wage Structure.
 * Kode kategori status visa selaras dengan Survei Dasar Struktur Upah.
 */
export const VisaStatusCategorySchema = z.enum([
  "total",
  "professional_technical",
  "ssw",
  "status_based",
  "technical_intern",
  "other",
]);
export type VisaStatusCategory = z.infer<typeof VisaStatusCategorySchema>;

/**
 * intel_get_wage_by_visa_status の入力スキーマ。
 * Input schema for intel_get_wage_by_visa_status tool.
 * Skema input untuk tool intel_get_wage_by_visa_status.
 */
export const GetWageByVisaStatusInputSchema = z
  .object({
    visaStatus: VisaStatusCategorySchema.optional().describe("在留資格区分 / Visa status category"),
    fromYear: z.number().int().min(2019).max(2030).optional().describe("開始年 / Start year"),
    toYear: z.number().int().min(2019).max(2030).optional().describe("終了年 / End year"),
  })
  .strict();
export type GetWageByVisaStatusInput = z.infer<typeof GetWageByVisaStatusInputSchema>;

/** 1 行の賃金時系列データ。 */
export const WageByVisaStatusRowSchema = z.object({
  year: z.number().int(),
  visaStatus: VisaStatusCategorySchema,
  monthlyWageYen: z.number().nonnegative(),
  ageAvgYears: z.number().nonnegative(),
  tenureAvgYears: z.number().nonnegative(),
  yoyGrowthRate: z.number().nullable(),
});
export type WageByVisaStatusRow = z.infer<typeof WageByVisaStatusRowSchema>;

/**
 * intel_get_wage_by_visa_status の出力スキーマ。
 */
export const GetWageByVisaStatusOutputSchema = z.object({
  rows: z.array(WageByVisaStatusRowSchema),
  cagrByVisaStatus: z.record(z.string(), z.number().nullable()),
  attribution: IntelAttributionSchema.optional(),
  confidence: ConfidenceSchema.optional(),
  degraded: z.boolean().optional(),
  degradedReasons: z.array(z.string()).optional(),
});
export type GetWageByVisaStatusOutput = z.infer<typeof GetWageByVisaStatusOutputSchema>;

// ==========================================================================
// intel_get_wage_by_industry
// 外国人労働者の産業別賃金（最新年スナップショット）
// Foreign workers' wage by industry (latest year snapshot)
// Upah pekerja asing per industri (snapshot tahun terbaru)
// ==========================================================================

/**
 * intel_get_wage_by_industry の入力スキーマ。
 * Input schema for intel_get_wage_by_industry tool.
 * Skema input untuk tool intel_get_wage_by_industry.
 */
export const GetWageByIndustryInputSchema = z
  .object({
    industry: z
      .string()
      .optional()
      .describe("産業・特定技能分野（省略時は全産業） / Industry or SSW field (all if omitted)"),
    year: z.number().int().min(2019).max(2030).optional().describe("対象年 / Target year"),
  })
  .strict();
export type GetWageByIndustryInput = z.infer<typeof GetWageByIndustryInputSchema>;

/** 1 産業の賃金行（外国人労働者）。 */
export const WageByIndustryRowSchema = z.object({
  industry: z.string().min(1),
  monthlyWageYen: z.number().nonnegative(),
  estimatedAnnualIncomeYen: z.number().nonnegative(),
  ageAvgYears: z.number().nonnegative(),
  tenureAvgYears: z.number().nonnegative(),
  year: z.number().int(),
});
export type WageByIndustryRow = z.infer<typeof WageByIndustryRowSchema>;

/**
 * intel_get_wage_by_industry の出力スキーマ。
 */
export const GetWageByIndustryOutputSchema = z.object({
  rows: z.array(WageByIndustryRowSchema),
  year: z.number().int(),
  matchedCategory: z.string().optional(),
  attribution: IntelAttributionSchema.optional(),
  confidence: ConfidenceSchema.optional(),
  degraded: z.boolean().optional(),
  degradedReasons: z.array(z.string()).optional(),
});
export type GetWageByIndustryOutput = z.infer<typeof GetWageByIndustryOutputSchema>;

// ==========================================================================
// intel_get_wage_by_industry_tenure
// 一般労働者の業界×勤続年数別 平均賃金（CSV bundled）
// General workers' wage by industry × tenure-year bracket
// Upah pekerja umum per industri × kelas masa kerja
// ==========================================================================

/**
 * 勤続年数階級コード。賃金構造基本統計調査の標準ブラケット。
 * Tenure-year bracket code aligned with the Basic Survey on Wage Structure.
 * Kode kelas masa kerja selaras dengan Survei Dasar Struktur Upah.
 */
export const TenureBandSchema = z.enum([
  "0",
  "1-4",
  "5-9",
  "10-14",
  "15-19",
  "20-24",
  "25-29",
  "30+",
]);
export type TenureBand = z.infer<typeof TenureBandSchema>;

/**
 * intel_get_wage_by_industry_tenure の入力スキーマ。
 * Input schema for intel_get_wage_by_industry_tenure tool.
 * Skema input untuk tool intel_get_wage_by_industry_tenure.
 */
export const GetWageByIndustryTenureInputSchema = z
  .object({
    industry: z
      .string()
      .optional()
      .describe("産業（省略時は産業計） / Industry (all-industries if omitted)"),
    year: z.number().int().min(2019).max(2030).optional().describe("対象年 / Target year"),
  })
  .strict();
export type GetWageByIndustryTenureInput = z.infer<typeof GetWageByIndustryTenureInputSchema>;

/** 1 行の業界×勤続年数別 賃金データ。 */
export const WageByIndustryTenureRowSchema = z.object({
  industry: z.string().min(1),
  tenureBand: TenureBandSchema,
  monthlyWageYen: z.number().nonnegative(),
  annualBonusYen: z.number().nonnegative().nullable(),
  estimatedAnnualIncomeYen: z.number().nonnegative().nullable(),
  year: z.number().int(),
});
export type WageByIndustryTenureRow = z.infer<typeof WageByIndustryTenureRowSchema>;

/**
 * intel_get_wage_by_industry_tenure の出力スキーマ。
 */
export const GetWageByIndustryTenureOutputSchema = z.object({
  rows: z.array(WageByIndustryTenureRowSchema),
  year: z.number().int(),
  matchedIndustry: z.string().optional(),
  attribution: IntelAttributionSchema.optional(),
  confidence: ConfidenceSchema.optional(),
  degraded: z.boolean().optional(),
  degradedReasons: z.array(z.string()).optional(),
});
export type GetWageByIndustryTenureOutput = z.infer<typeof GetWageByIndustryTenureOutputSchema>;

// ==========================================================================
// Intel 共通型
// Common Intel types
// Tipe Intel umum
// ==========================================================================

/**
 * Intel ツールの対象業界。
 * Target industry for Intel tools.
 * Industri target untuk tool Intel.
 */
export const IntelIndustrySchema = z.enum(["workforce", "realestate", "finance", "agri"]);
export type IntelIndustry = z.infer<typeof IntelIndustrySchema>;

// ==========================================================================
// 4 つの新規スグクル実務ツール用スキーマ（Wave 2 で実装）
// Schemas for the 4 new Sugukuru operational tools (implemented in Wave 2)
// ==========================================================================

// 1. intel_simulate_dispatch_unit_economics
export const SimulateDispatchUnitEconomicsInputSchema = z
  .object({
    prefecture: z.string().min(1).describe("都道府県 / Prefecture"),
    municipality: z.string().optional().describe("市区町村 / Municipality"),
    cropTypes: z.array(z.string().min(1)).default([]).describe("品目リスト / Crop types"),
    hourlyRateYen: z.number().positive().describe("時給（円） / Hourly wage (JPY)"),
    billingRateYen: z.number().positive().optional().describe("請求単価（円/時） / Billing rate (JPY/h)"),
    targetNetMarginRate: z
      .number()
      .min(0)
      .max(0.59)
      .default(0.18)
      .describe("目標純限界利益率 / Target net margin rate (0-0.59)"),
    monthlyScheduledHours: z.number().positive().default(168).describe("月間所定時間 / Scheduled hours"),
    overtimeHoursMonthly: z.number().nonnegative().default(20).describe("月間残業時間 / Overtime hours"),
    overtimeBillMultiplier: z.number().min(1).default(1.25).describe("残業請求倍率 / Overtime multiplier"),
    employerSocialInsuranceRate: z
      .number()
      .min(0)
      .max(0.5)
      .default(0.155)
      .describe("法定福利費率 / Social insurance rate"),
    paidLeaveReserveRate: z.number().min(0).max(0.2).default(0.0417).describe("有給引当率 / PTO reserve"),
    housingSubsidyNetYen: z.number().nonnegative().default(0).describe("社宅会社負担月額 / Housing subsidy"),
    shuttleCostMonthlyYen: z.number().nonnegative().default(0).describe("送迎費月額 / Shuttle cost"),
    registrationSupportAndCouncilMonthlyYen: z
      .number()
      .nonnegative()
      .default(0)
      .describe("支援・協議会費月額 / Support & council fee"),
    initialRecruitmentAndTravelYen: z.number().nonnegative().default(0).describe("初期費用 / Initial cost"),
    contractMonths: z.number().int().min(1).default(12).describe("契約月数 / Contract months"),
    expectedAnnualStandbyDays: z
      .number()
      .min(0)
      .max(251)
      .default(0)
      .describe("年間想定待機日数 / Annual standby days"),
    farmerAlternativeCostMonthlyYen: z
      .number()
      .nonnegative()
      .optional()
      .describe("代替人件費月額 / Alternative labor cost"),
    expectedAvoidedCropLossYenMonthly: z
      .number()
      .nonnegative()
      .optional()
      .describe("廃棄回避額月額 / Avoided crop loss"),
  })
  .strict();
export type SimulateDispatchUnitEconomicsInput = z.infer<
  typeof SimulateDispatchUnitEconomicsInputSchema
>;

export const SimulateDispatchUnitEconomicsOutputSchema = z.object({
  prefecture: z.string(),
  municipality: z.string().nullable(),
  cropTypes: z.array(z.string()),
  utilizationFactor: z.number().min(0).max(1),
  appliedBillingRateYen: z.number(),
  recommendedBillingRateYen: z.number(),
  activeRevenueMonthlyYen: z.number(),
  activeGrossWageMonthlyYen: z.number(),
  kyugyoTeateMonthlyYen: z.number(),
  totalMonthlyCostYen: z.number(),
  netContributionMonthlyYen: z.number(),
  netContributionMarginRate: z.number(),
  disclosedMarginRate: z.number().describe("労働者派遣法第23条第5項に基づくマージン率"),
  minWage2026Yen: z.number().nullable(),
  minWageEffectiveFrom: z.string().nullable(),
  minWageViolation: z.boolean(),
  roshiKyoteiNotice: z.string(),
  farmerRoi: z.object({
    netMonthlyCostToClientYen: z.number(),
    costPerEffectiveWorkHourYen: z.number(),
    savingsVsAlternativeOrLossYen: z.number().nullable(),
    paybackAssessment: z.string(),
  }),
  attribution: IntelAttributionSchema.optional(),
  confidence: ConfidenceSchema.optional(),
  degraded: z.boolean().optional(),
  degradedReasons: z.array(z.string()).optional(),
});
export type SimulateDispatchUnitEconomicsOutput = z.infer<
  typeof SimulateDispatchUnitEconomicsOutputSchema
>;

// 2. intel_generate_sales_pitch_pack
export const GenerateSalesPitchPackInputSchema = z
  .object({
    prefecture: z.string().min(1).describe("都道府県 / Prefecture"),
    municipality: z.string().optional().describe("市区町村 / Municipality (optional)"),
    cropTypes: z.array(z.string().min(1)).min(1).describe("品目リスト / Crop types"),
    requestedCount: z.number().int().min(1).default(3).describe("提案人数 / Requested headcount"),
    targetStartMonth: z
      .string()
      .regex(/^\d{4}-\d{2}$/)
      .optional()
      .describe(
        "希望稼働開始月 YYYY-MM（省略時は4か月後） / Target start month YYYY-MM (defaults to 4 months ahead)",
      ),
    audience: z
      .enum(["farm_owner", "agri_corp", "ja_union"])
      .default("agri_corp")
      .describe("提案先区分 / Target audience"),
  })
  .strict();
export type GenerateSalesPitchPackInput = z.infer<typeof GenerateSalesPitchPackInputSchema>;

export const SalesPitchEvidenceBlockSchema = z.object({
  id: z.string(),
  heading: z.string(),
  summary: z.string(),
  metrics: z.array(
    z.object({
      label: z.string(),
      value: z.string(),
      source: z.string(),
      asOf: z.string(),
    }),
  ),
  source: z.string(),
  asOf: z.string(),
});
export type SalesPitchEvidenceBlock = z.infer<typeof SalesPitchEvidenceBlockSchema>;

export const GenerateSalesPitchPackOutputSchema = z.object({
  prefecture: z.string(),
  municipality: z.string().nullable(),
  cropTypes: z.array(z.string()),
  requestedCount: z.number().int(),
  targetStartMonth: z.string(),
  audience: z.enum(["farm_owner", "agri_corp", "ja_union"]),
  title: z.string(),
  executiveSummary: z.string(),
  evidenceBlocks: z.array(SalesPitchEvidenceBlockSchema),
  recommendedTrack: z.enum(["lombok_lpk", "domestic_transfer", "internal_relay"]),
  markdownDeck: z.string(),
  attribution: IntelAttributionSchema.optional(),
  confidence: ConfidenceSchema.optional(),
  degraded: z.boolean().optional(),
  degradedReasons: z.array(z.string()).optional(),
});
export type GenerateSalesPitchPackOutput = z.infer<typeof GenerateSalesPitchPackOutputSchema>;

// 3. intel_optimize_dispatch_relay
export const ActiveSiteCohortSchema = z.object({
  siteKey: z.string().min(1).describe("現場識別子 / Site key"),
  prefecture: z.string().min(1).describe("都道府県 / Prefecture"),
  municipality: z.string().optional().describe("市区町村 / Municipality"),
  cropTypes: z.array(z.string().min(1)).min(1).describe("品目リスト / Crop types"),
  staffCount: z.number().int().min(1).describe("在籍人数 / Staff headcount"),
  contractEndMonth: z
    .string()
    .regex(/^\d{4}-\d{2}$/)
    .describe("契約満了月 (YYYY-MM) / Contract end month"),
});
export type ActiveSiteCohort = z.infer<typeof ActiveSiteCohortSchema>;

export const OpenDealDemandSchema = z.object({
  dealKey: z.string().min(1).describe("案件識別子 / Deal key"),
  prefecture: z.string().min(1).describe("都道府県 / Prefecture"),
  municipality: z.string().optional().describe("市区町村 / Municipality"),
  cropTypes: z.array(z.string().min(1)).min(1).describe("品目リスト / Crop types"),
  requestedCount: z.number().int().min(1).describe("必要人数 / Requested headcount"),
  startMonth: z
    .string()
    .regex(/^\d{4}-\d{2}$/)
    .describe("稼働開始月 (YYYY-MM) / Start month"),
  endMonth: z
    .string()
    .regex(/^\d{4}-\d{2}$/)
    .describe("稼働終了月 (YYYY-MM) / End month"),
});
export type OpenDealDemand = z.infer<typeof OpenDealDemandSchema>;

export const OptimizeDispatchRelayInputSchema = z
  .object({
    standbyHeadcount: z
      .number()
      .int()
      .nonnegative()
      .default(0)
      .describe("即時待機人数 / Immediate standby headcount"),
    activeSiteCohorts: z
      .array(ActiveSiteCohortSchema)
      .default([])
      .describe("稼働中・満了予定コホート一覧 / Active or expiring site cohorts"),
    openDealDemands: z
      .array(OpenDealDemandSchema)
      .default([])
      .describe("新規受入案件需要一覧 / Open deal demands"),
    avgHourlyRateYen: z
      .number()
      .positive()
      .default(1150)
      .describe("平均時給（円） / Average hourly wage (JPY)"),
    dailyHousingSupportFixedYen: z
      .number()
      .nonnegative()
      .default(1500)
      .describe("日額固定社宅・支援費（円） / Daily fixed housing & support cost (JPY)"),
  })
  .strict();
export type OptimizeDispatchRelayInput = z.infer<typeof OptimizeDispatchRelayInputSchema>;

export const RelayPairSchema = z.object({
  fromSiteKey: z.string(),
  fromPrefecture: z.string(),
  toDealKey: z.string(),
  toPrefecture: z.string(),
  headcount: z.number().int().positive(),
  transferMonth: z.string(),
  estimatedStandbyDaysSaved: z.number().nonnegative(),
  savedKyugyoTeateYen: z.number().nonnegative(),
  rationale: z.string(),
});
export type RelayPair = z.infer<typeof RelayPairSchema>;

export const MonthlyUtilizationPointSchema = z.object({
  month: z.number().int().min(1).max(12),
  utilizationBefore: z.number().min(0).max(1),
  utilizationAfter: z.number().min(0).max(1),
  standbyBefore: z.number().int().nonnegative(),
  standbyAfter: z.number().int().nonnegative(),
});
export type MonthlyUtilizationPoint = z.infer<typeof MonthlyUtilizationPointSchema>;

export const OptimizeDispatchRelayOutputSchema = z.object({
  relayPairs: z.array(RelayPairSchema),
  monthlyUtilizationForecast: z.array(MonthlyUtilizationPointSchema),
  totalEstimatedStandbyDaysSaved: z.number().nonnegative(),
  totalSavedKyugyoTeateYen: z.number().nonnegative(),
  complianceActions: z.array(
    z.object({
      caseType: z.literal("dispatch_change"),
      headcount: z.number().int().positive(),
      transferMonth: z.string(),
      filingRule: z.string(),
    }),
  ),
  portfolioMixRecommendation: z.string(),
  attribution: IntelAttributionSchema.optional(),
  confidence: ConfidenceSchema.optional(),
  degraded: z.boolean().optional(),
  degradedReasons: z.array(z.string()).optional(),
});
export type OptimizeDispatchRelayOutput = z.infer<typeof OptimizeDispatchRelayOutputSchema>;

// 4. intel_plan_recruitment_leadtime
export const PlanRecruitmentLeadtimeInputSchema = z
  .object({
    targetStartDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .describe("希望稼働開始日 (YYYY-MM-DD) / Target start date (YYYY-MM-DD)"),
    currentDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .describe("基準日 (YYYY-MM-DD・省略時は当日) / Reference date (YYYY-MM-DD, today if omitted)"),
    prefecture: z.string().min(1).describe("配属先都道府県 / Prefecture"),
    requestedCount: z.number().int().min(1).default(1).describe("必要人数 / Requested count"),
    track: z
      .enum(["all", "lombok_lpk", "domestic_transfer", "internal_relay"])
      .default("all")
      .describe("調達トラック / Recruitment track"),
    entryJapaneseLevel: z
      .enum(["none", "N5", "N4_JFT_passed"])
      .default("none")
      .describe("候補者の日本語水準 / Entry Japanese proficiency level"),
    asatPassed: z
      .boolean()
      .default(false)
      .describe("農業技能測定試験合格済みか / Whether agriculture skills exam (ASAT) is passed"),
  })
  .strict();
export type PlanRecruitmentLeadtimeInput = z.infer<typeof PlanRecruitmentLeadtimeInputSchema>;

export const LeadtimeMilestoneSchema = z.object({
  step: z.string(),
  startDate: z.string(),
  endDate: z.string(),
  durationDays: z.number().int().nonnegative(),
});
export type LeadtimeMilestone = z.infer<typeof LeadtimeMilestoneSchema>;

export const TrackLeadtimePlanSchema = z.object({
  track: z.enum(["lombok_lpk", "domestic_transfer", "internal_relay"]),
  feasible: z.boolean(),
  totalLeadDays: z.number().int().nonnegative(),
  availableDaysUntilTarget: z.number().int(),
  latestStartBy: z.string(),
  projectedReadyDate: z.string(),
  bureauJurisdiction: z.string(),
  isaReviewDays: z.number().int().nonnegative(),
  milestones: z.array(LeadtimeMilestoneSchema),
  notes: z.array(z.string()),
});
export type TrackLeadtimePlan = z.infer<typeof TrackLeadtimePlanSchema>;

export const PlanRecruitmentLeadtimeOutputSchema = z.object({
  targetStartDate: z.string(),
  currentDate: z.string(),
  prefecture: z.string(),
  requestedCount: z.number().int(),
  tracks: z.array(TrackLeadtimePlanSchema),
  recommendedTrack: z.enum(["lombok_lpk", "domestic_transfer", "internal_relay"]).nullable(),
  lpkCapacityStatus: z.object({
    availableAnnualCapacity: z.number().int().nonnegative(),
    sufficientForRequest: z.boolean(),
    note: z.string(),
  }),
  attribution: IntelAttributionSchema.optional(),
  confidence: ConfidenceSchema.optional(),
  degraded: z.boolean().optional(),
  degradedReasons: z.array(z.string()).optional(),
});
export type PlanRecruitmentLeadtimeOutput = z.infer<typeof PlanRecruitmentLeadtimeOutputSchema>;
