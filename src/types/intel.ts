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
  sourceId: z.string().optional().describe("データソース ID / Data source ID / ID sumber data"),
  source: z.string().min(1).describe("データソース名 / Data source name / Nama sumber data"),
  sourceUrl: z.string().url().optional().describe("ソース URL / Source URL / URL sumber"),
  license: z.string().optional().describe("ライセンス / License / Lisensi"),
  asOf: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe("データ基準日 / Data reference date / Tanggal referensi data"),
  note: z.string().optional().describe("注記 / Note / Catatan"),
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
    industry: z.string().min(1).describe("対象分野 / Target industry / Bidang target"),
    prefecture: z
      .string()
      .optional()
      .describe(
        "都道府県（省略時は全国） / Prefecture (all if omitted) / Prefektur (semua jika dihilangkan)",
      ),
    asOf: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .describe("基準日（省略時は最新） / Reference date / Tanggal referensi"),
  })
  .strict();
export type GetSswStatsInput = z.infer<typeof GetSswStatsInputSchema>;

/**
 * intel_get_ssw_stats の出力スキーマ。
 * Output schema for intel_get_ssw_stats tool.
 * Skema output untuk tool intel_get_ssw_stats.
 */
export const GetSswStatsOutputSchema = z.object({
  rows: z.array(SswStatsRowSchema),
  source: z.string(),
  fetchedAt: z.string(),
  attribution: IntelAttributionSchema.optional().describe(
    "データ帰属情報 / Data attribution / Atribusi data",
  ),
  confidence: ConfidenceSchema.optional().describe(
    "データ信頼度 / Data confidence / Kepercayaan data",
  ),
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
    industry: z.string().min(1).describe("対象分野 / Target industry / Bidang target"),
    prefecture: z
      .string()
      .optional()
      .describe("絞り込み都道府県（省略時は全国） / Filter prefecture / Filter prefektur"),
  })
  .strict();
export type FindUnderservedRegionsInput = z.infer<typeof FindUnderservedRegionsInputSchema>;

/**
 * intel_find_underserved_regions の出力スキーマ。
 * Output schema for intel_find_underserved_regions tool.
 * Skema output untuk tool intel_find_underserved_regions.
 */
export const FindUnderservedRegionsOutputSchema = z.object({
  regions: z.array(UnderservedRegionSchema),
  asOf: z.string(),
  attribution: IntelAttributionSchema.optional().describe(
    "データ帰属情報 / Data attribution / Atribusi data",
  ),
  confidence: ConfidenceSchema.optional().describe(
    "データ信頼度 / Data confidence / Kepercayaan data",
  ),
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
    industry: z.string().min(1).describe("対象分野 / Target industry / Bidang target"),
    prefectures: z
      .array(z.string().min(1))
      .min(2)
      .max(10)
      .describe(
        "比較する都道府県リスト（2〜10） / List of prefectures to compare (2-10) / Daftar prefektur yang dibandingkan (2-10)",
      ),
    metric: z
      .enum(["gapScore", "sswCount", "laborGap", "supportOrgDensity"])
      .default("gapScore")
      .describe("比較指標 / Comparison metric / Metrik perbandingan"),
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
 * Output schema for intel_compare_prefectures tool.
 * Skema output untuk tool intel_compare_prefectures.
 */
export const ComparePrefecturesOutputSchema = z.object({
  industry: z.string(),
  metric: z.string(),
  rows: z.array(PrefectureComparisonRowSchema),
  asOf: z.string(),
  attribution: IntelAttributionSchema.optional(),
  confidence: ConfidenceSchema.optional().describe(
    "データ信頼度 / Data confidence / Kepercayaan data",
  ),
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
    industry: z.string().min(1).describe("対象分野 / Target industry / Bidang target"),
    prefecture: z
      .string()
      .optional()
      .describe("都道府県（省略時は全国） / Prefecture (all if omitted) / Prefektur"),
    fromYear: z
      .number()
      .int()
      .min(2019)
      .max(2030)
      .optional()
      .describe("開始年（省略時は 3 年前） / Start year / Tahun mulai"),
    toYear: z
      .number()
      .int()
      .min(2019)
      .max(2030)
      .optional()
      .describe("終了年（省略時は最新） / End year / Tahun akhir"),
  })
  .strict();
export type GetIndustryGrowthInput = z.infer<typeof GetIndustryGrowthInputSchema>;

/** 年次成長データ行 */
export const IndustryGrowthRowSchema = z.object({
  year: z.number().int(),
  sswCount: z.number().int().nonnegative(),
  yoyGrowthRate: z.number().nullable().describe("前年比成長率（初年度は null）"),
});
export type IndustryGrowthRow = z.infer<typeof IndustryGrowthRowSchema>;

/**
 * intel_get_industry_growth の出力スキーマ。
 * Output schema for intel_get_industry_growth tool.
 * Skema output untuk tool intel_get_industry_growth.
 */
export const GetIndustryGrowthOutputSchema = z.object({
  industry: z.string(),
  prefecture: z.string().nullable(),
  rows: z.array(IndustryGrowthRowSchema),
  cagr: z.number().nullable().describe("期間内 CAGR / CAGR over period / CAGR selama periode"),
  availableYears: z.array(z.number().int()).optional(),
  insufficientHistory: z.boolean().optional(),
  attribution: IntelAttributionSchema.optional(),
  confidence: ConfidenceSchema.optional().describe(
    "データ信頼度 / Data confidence / Kepercayaan data",
  ),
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
    industry: z.string().min(1).describe("対象分野 / Target industry / Bidang target"),
    topN: z
      .number()
      .int()
      .min(1)
      .max(47)
      .default(5)
      .describe(
        "上位 N 件（デフォルト 5） / Top N results (default 5) / N hasil teratas (default 5)",
      ),
    minGapScore: z
      .number()
      .min(0)
      .max(100)
      .default(50)
      .describe("最低ギャップスコア閾値 / Minimum gap score threshold / Ambang skor gap minimum"),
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
 * Output schema for intel_recommend_target_regions tool.
 * Skema output untuk tool intel_recommend_target_regions.
 */
export const RecommendTargetRegionsOutputSchema = z.object({
  industry: z.string(),
  recommendations: z.array(TargetRegionRowSchema),
  generatedAt: z.string(),
  attribution: IntelAttributionSchema.optional(),
  confidence: ConfidenceSchema.optional().describe(
    "データ信頼度 / Data confidence / Kepercayaan data",
  ),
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
    industry: z.string().min(1).describe("対象分野 / Target industry / Bidang target"),
    prefecture: z
      .string()
      .optional()
      .describe("都道府県（省略時は全国） / Prefecture (all if omitted) / Prefektur"),
  })
  .strict();
export type GetCompetitionDensityInput = z.infer<typeof GetCompetitionDensityInputSchema>;

/** 1 都道府県の競合密度行 */
export const CompetitionDensityRowSchema = z.object({
  prefecture: z.string().min(1),
  dispatchCompaniesActual: z
    .number()
    .int()
    .nonnegative()
    .nullable()
    .describe(
      "派遣会社実数（法人番号 API 未接続時は null） / Actual dispatch companies (null if Corporate Number API unavailable)",
    ),
  supportOrgsCount: z.number().int().nonnegative(),
  sswCountPerOrg: z.number().nullable(),
  densityLevel: z.enum(["undersupplied", "low", "medium", "high", "saturated"]),
});
export type CompetitionDensityRow = z.infer<typeof CompetitionDensityRowSchema>;

/**
 * intel_get_competition_density の出力スキーマ。
 * Output schema for intel_get_competition_density tool.
 * Skema output untuk tool intel_get_competition_density.
 */
export const GetCompetitionDensityOutputSchema = z.object({
  industry: z.string(),
  rows: z.array(CompetitionDensityRowSchema),
  asOf: z.string(),
  attribution: IntelAttributionSchema.optional(),
  confidence: ConfidenceSchema.optional().describe(
    "データ信頼度 / Data confidence / Kepercayaan data",
  ),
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
      .describe(
        "分野名（省略時は全 19 分野） / Industry name (all 19 if omitted) / Nama industri (semua 19 jika dihilangkan)",
      ),
    includeNew2024: z
      .boolean()
      .default(true)
      .describe(
        "令和 6 年追加 4 分野を含む / Include 4 new FY2024 industries / Sertakan 4 industri baru TA2024",
      ),
  })
  .strict();
export type GetQuotaStatusInput = z.infer<typeof GetQuotaStatusInputSchema>;

/** 分野別 枠利用状況の 1 行 */
export const QuotaStatusRowSchema = z.object({
  industry: z.string().min(1),
  fiveYearQuota: z.number().int().nonnegative().nullable(),
  currentCount: z.number().int().nonnegative(),
  utilizationRate: z
    .number()
    .min(0)
    .describe("利用率 0.0〜1.0 / Utilization rate / Tingkat pemanfaatan"),
  remaining: z
    .number()
    .int()
    .nullable()
    .describe("残余枠 (quota - current) / Remaining quota / Sisa kuota"),
  remainingRate: z.number().min(0).max(1).nullable(),
  urgencyLevel: z
    .enum(["critical", "high", "medium", "low", "new"])
    .describe(
      "critical=残余 5% 以下 / high=15% 以下 / medium=50% 以下 / low=余裕あり / new=新規分野",
    ),
  isNew2024: z.boolean(),
  periodLabel: z.string(),
});
export type QuotaStatusRow = z.infer<typeof QuotaStatusRowSchema>;

/**
 * intel_get_quota_status の出力スキーマ。
 * Output schema for intel_get_quota_status.
 * Skema output untuk intel_get_quota_status.
 */
export const GetQuotaStatusOutputSchema = z.object({
  rows: z.array(QuotaStatusRowSchema),
  totalQuota: z.number().int(),
  totalCurrent: z.number().int(),
  totalUtilizationRate: z.number(),
  quotaPeriod: z.object({ start: z.string(), end: z.string(), labelJa: z.string() }),
  asOf: z.string(),
  attribution: IntelAttributionSchema.optional(),
  confidence: ConfidenceSchema.optional().describe(
    "データ信頼度 / Data confidence / Kepercayaan data",
  ),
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
    industry: z.string().min(1).describe("対象分野 / Target industry / Bidang target"),
    topN: z
      .number()
      .int()
      .min(1)
      .max(47)
      .default(10)
      .describe("上位件数（デフォルト 10） / Top N results / N hasil teratas"),
    minBranchScore: z
      .number()
      .min(0)
      .max(100)
      .default(40)
      .describe("最低支部候補スコア閾値 / Min branch score / Ambang skor cabang minimum"),
  })
  .strict();
export type FindBranchCandidatesInput = z.infer<typeof FindBranchCandidatesInputSchema>;

/** 支部候補スコアの内訳 */
export const BranchScoreBreakdownSchema = z.object({
  supportOrgGapScore: z.number().describe("支援機関不足スコア（生産高 / 機関数が高いほど高い）"),
  laborGapScore: z.number().describe("労働力ギャップスコア"),
  jobOpeningScore: z.number().describe("有効求人スコア（求人多 × 外国人少 = 高）"),
  quotaHeadroomScore: z.number().describe("受入枠余裕スコア（残余枠が多いほど高い）"),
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
 * Output schema for intel_find_branch_candidates.
 * Skema output untuk intel_find_branch_candidates.
 */
export const FindBranchCandidatesOutputSchema = z.object({
  industry: z.string(),
  candidates: z.array(BranchCandidateRowSchema),
  generatedAt: z.string(),
  methodology: z.string().describe("スコア計算方法 / Scoring methodology / Metodologi penilaian"),
  attribution: IntelAttributionSchema.optional(),
  confidence: ConfidenceSchema.optional().describe(
    "データ信頼度 / Data confidence / Kepercayaan data",
  ),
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
    visaStatus: VisaStatusCategorySchema.optional().describe(
      "在留資格区分（省略時は全区分） / Visa status category (all if omitted) / Kategori status visa",
    ),
    fromYear: z
      .number()
      .int()
      .min(2019)
      .max(2030)
      .optional()
      .describe("開始年（省略時は 2019） / Start year (default 2019) / Tahun mulai"),
    toYear: z
      .number()
      .int()
      .min(2019)
      .max(2030)
      .optional()
      .describe("終了年（省略時は最新） / End year (default latest) / Tahun akhir"),
  })
  .strict();
export type GetWageByVisaStatusInput = z.infer<typeof GetWageByVisaStatusInputSchema>;

/** 1 行の賃金時系列データ。 1 row of wage time series. Satu baris deret waktu upah. */
export const WageByVisaStatusRowSchema = z.object({
  year: z.number().int(),
  visaStatus: VisaStatusCategorySchema,
  monthlyWageYen: z
    .number()
    .nonnegative()
    .describe("所定内給与額（円・月額） / Scheduled monthly wage (JPY)"),
  ageAvgYears: z.number().nonnegative().describe("平均年齢（歳） / Average age (years)"),
  tenureAvgYears: z.number().nonnegative().describe("平均勤続年数（年） / Average tenure (years)"),
  yoyGrowthRate: z
    .number()
    .nullable()
    .describe(
      "前年比成長率（初年度は null） / YoY growth rate (null for first year) / Tingkat pertumbuhan YoY",
    ),
});
export type WageByVisaStatusRow = z.infer<typeof WageByVisaStatusRowSchema>;

/**
 * intel_get_wage_by_visa_status の出力スキーマ。
 * Output schema for intel_get_wage_by_visa_status tool.
 * Skema output untuk tool intel_get_wage_by_visa_status.
 */
export const GetWageByVisaStatusOutputSchema = z.object({
  rows: z.array(WageByVisaStatusRowSchema),
  cagrByVisaStatus: z
    .record(z.string(), z.number().nullable())
    .describe(
      "在留資格別の期間 CAGR / CAGR per visa status across the period / CAGR per status visa",
    ),
  attribution: IntelAttributionSchema.optional(),
  confidence: ConfidenceSchema.optional().describe(
    "データ信頼度 / Data confidence / Kepercayaan data",
  ),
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
      .describe(
        "産業大分類（部分一致、省略時は全産業） / Industry major category (partial match, all if omitted) / Industri",
      ),
    year: z
      .number()
      .int()
      .min(2019)
      .max(2030)
      .optional()
      .describe("対象年（省略時は最新） / Target year (default latest) / Tahun target"),
  })
  .strict();
export type GetWageByIndustryInput = z.infer<typeof GetWageByIndustryInputSchema>;

/** 1 産業の賃金行（外国人労働者）。Wage row for one industry (foreign workers). */
export const WageByIndustryRowSchema = z.object({
  industry: z.string().min(1),
  monthlyWageYen: z
    .number()
    .nonnegative()
    .describe("所定内給与額（円・月額） / Scheduled monthly wage (JPY)"),
  estimatedAnnualIncomeYen: z
    .number()
    .nonnegative()
    .describe("推計年収（月給×12、賞与は別途）/ Est. annual wage (monthly × 12)"),
  ageAvgYears: z.number().nonnegative(),
  tenureAvgYears: z.number().nonnegative(),
  year: z.number().int(),
});
export type WageByIndustryRow = z.infer<typeof WageByIndustryRowSchema>;

/**
 * intel_get_wage_by_industry の出力スキーマ。
 * Output schema for intel_get_wage_by_industry tool.
 * Skema output untuk tool intel_get_wage_by_industry.
 */
export const GetWageByIndustryOutputSchema = z.object({
  rows: z.array(WageByIndustryRowSchema),
  year: z.number().int(),
  attribution: IntelAttributionSchema.optional(),
  confidence: ConfidenceSchema.optional().describe(
    "データ信頼度 / Data confidence / Kepercayaan data",
  ),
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
      .describe(
        "産業（部分一致、省略時は産業計） / Industry (partial match, all-industries if omitted) / Industri",
      ),
    year: z
      .number()
      .int()
      .min(2019)
      .max(2030)
      .optional()
      .describe("対象年（省略時は最新） / Target year (default latest) / Tahun target"),
  })
  .strict();
export type GetWageByIndustryTenureInput = z.infer<typeof GetWageByIndustryTenureInputSchema>;

/** 1 行の業界×勤続年数別 賃金データ。Wage row for one (industry, tenure-band). */
export const WageByIndustryTenureRowSchema = z.object({
  industry: z.string().min(1),
  tenureBand: TenureBandSchema,
  monthlyWageYen: z.number().nonnegative(),
  annualBonusYen: z
    .number()
    .nonnegative()
    .nullable()
    .describe("年間賞与（円、未収録は null） / Annual bonus (JPY, null if missing)"),
  estimatedAnnualIncomeYen: z
    .number()
    .nonnegative()
    .nullable()
    .describe("推計年収（円） / Estimated annual income (JPY)"),
  year: z.number().int(),
});
export type WageByIndustryTenureRow = z.infer<typeof WageByIndustryTenureRowSchema>;

/**
 * intel_get_wage_by_industry_tenure の出力スキーマ。
 * Output schema for intel_get_wage_by_industry_tenure tool.
 * Skema output untuk tool intel_get_wage_by_industry_tenure.
 */
export const GetWageByIndustryTenureOutputSchema = z.object({
  rows: z.array(WageByIndustryTenureRowSchema),
  year: z.number().int(),
  attribution: IntelAttributionSchema.optional(),
  confidence: ConfidenceSchema.optional().describe(
    "データ信頼度 / Data confidence / Kepercayaan data",
  ),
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
    municipality: z.string().optional().describe("市区町村 / Municipality (optional)"),
    cropTypes: z.array(z.string().min(1)).default([]).describe("品目リスト / Crop types"),
    hourlyRateYen: z.number().positive().describe("派遣スタッフ時給（円） / Hourly wage (JPY)"),
    billingRateYen: z
      .number()
      .positive()
      .optional()
      .describe("派遣先請求単価（円/時、省略時は目標マージン率から逆算）"),
    targetNetMarginRate: z
      .number()
      .min(0)
      .max(0.59)
      .default(0.18)
      .describe("目標純限界利益率（billingRateYen 省略時に使用、0〜0.59）"),
    monthlyScheduledHours: z.number().positive().default(168).describe("月間所定労働時間"),
    overtimeHoursMonthly: z.number().nonnegative().default(20).describe("月間残業時間"),
    overtimeBillMultiplier: z.number().min(1).default(1.25).describe("残業請求倍率"),
    employerSocialInsuranceRate: z
      .number()
      .min(0)
      .max(0.5)
      .default(0.155)
      .describe("法定福利費率（社保会社負担）"),
    paidLeaveReserveRate: z
      .number()
      .min(0)
      .max(0.2)
      .default(0.0417)
      .describe("有給引当率"),
    housingSubsidyNetYen: z.number().nonnegative().default(0).describe("社宅会社負担月額（円）"),
    shuttleCostMonthlyYen: z.number().nonnegative().default(0).describe("送迎費月額（円）"),
    registrationSupportAndCouncilMonthlyYen: z
      .number()
      .nonnegative()
      .default(0)
      .describe("登録支援・農業特定技能協議会費月額（円）"),
    initialRecruitmentAndTravelYen: z
      .number()
      .nonnegative()
      .default(0)
      .describe("採用・渡航初期費用（円）"),
    contractMonths: z.number().int().min(1).default(12).describe("契約月数（初期費用償却期間）"),
    expectedAnnualStandbyDays: z
      .number()
      .min(0)
      .max(251)
      .default(0)
      .describe("年間想定待機日数（休業手当対象）"),
    farmerAlternativeCostMonthlyYen: z
      .number()
      .nonnegative()
      .optional()
      .describe("農家側の代替人件費・スポット採用費月額（円）"),
    expectedAvoidedCropLossYenMonthly: z
      .number()
      .nonnegative()
      .optional()
      .describe("人手不足解消による月間作付維持・廃棄回避額（円）"),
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
      .describe("希望稼働開始月 YYYY-MM / Target start month"),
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
  siteKey: z.string().min(1),
  prefecture: z.string().min(1),
  municipality: z.string().optional(),
  cropTypes: z.array(z.string().min(1)).min(1),
  staffCount: z.number().int().min(1),
  contractEndMonth: z.string().regex(/^\d{4}-\d{2}$/),
});
export type ActiveSiteCohort = z.infer<typeof ActiveSiteCohortSchema>;

export const OpenDealDemandSchema = z.object({
  dealKey: z.string().min(1),
  prefecture: z.string().min(1),
  municipality: z.string().optional(),
  cropTypes: z.array(z.string().min(1)).min(1),
  requestedCount: z.number().int().min(1),
  startMonth: z.string().regex(/^\d{4}-\d{2}$/),
  endMonth: z.string().regex(/^\d{4}-\d{2}$/),
});
export type OpenDealDemand = z.infer<typeof OpenDealDemandSchema>;

export const OptimizeDispatchRelayInputSchema = z
  .object({
    standbyHeadcount: z.number().int().nonnegative().default(0),
    activeSiteCohorts: z.array(ActiveSiteCohortSchema).default([]),
    openDealDemands: z.array(OpenDealDemandSchema).default([]),
    avgHourlyRateYen: z.number().positive().default(1150),
    dailyHousingSupportFixedYen: z.number().nonnegative().default(1500),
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
      .describe("希望稼働開始日 YYYY-MM-DD"),
    currentDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .describe("基準日 YYYY-MM-DD（省略時は当日）"),
    prefecture: z.string().min(1).describe("配属先都道府県 / Prefecture"),
    requestedCount: z.number().int().min(1).default(1).describe("必要人数 / Requested count"),
    track: z
      .enum(["all", "lombok_lpk", "domestic_transfer", "internal_relay"])
      .default("all")
      .describe("調達トラック / Recruitment track"),
    entryJapaneseLevel: z
      .enum(["none", "N5", "N4_JFT_passed"])
      .default("none")
      .describe("候補者の日本語水準"),
    asatPassed: z.boolean().default(false).describe("農業技能測定試験合格済みか"),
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
