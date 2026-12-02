/**
 * Intel データセットスナップショット型定義。
 * 各公式統計の取得結果を型安全に保持するスキーマ群。
 *
 * Intel dataset snapshot type definitions.
 * Schema set for type-safe storage of official statistics fetch results.
 *
 * Definisi tipe snapshot dataset Intel.
 * Set skema untuk penyimpanan hasil pengambilan statistik resmi yang type-safe.
 */

import { z } from "zod";

// ==========================================================================
// 共通メタデータ / Common metadata / Metadata umum
// ==========================================================================

/**
 * データセットスナップショットの共通メタデータ。
 * Common metadata for all dataset snapshots.
 * Metadata umum untuk semua snapshot dataset.
 */
export const DatasetMetadataSchema = z.object({
  sourceId: z
    .string()
    .min(1)
    .describe("DataSourceRegistry の id / Source registry id / ID registri sumber"),
  fetchedAt: z
    .string()
    .datetime()
    .describe("取得日時 ISO8601 / Fetch timestamp / Timestamp pengambilan"),
  periodStart: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .describe("対象期間開始 / Period start / Mulai periode"),
  periodEnd: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .describe("対象期間終了 / Period end / Akhir periode"),
  snapshotVersion: z
    .string()
    .describe("スナップショットバージョン（ISO日付 or ハッシュ） / Snapshot version"),
  rowCount: z.number().int().nonnegative().describe("行数 / Row count / Jumlah baris"),
});
export type DatasetMetadata = z.infer<typeof DatasetMetadataSchema>;

// ==========================================================================
// 在留者統計 / Resident statistics / Statistik penduduk
// ==========================================================================

/**
 * 特定技能在留外国人数の行スキーマ。
 * SSW resident count row schema.
 * Skema baris jumlah penduduk SSW.
 */
export const ResidentStatsRowSchema = z.object({
  prefecture: z.string().min(1),
  prefCode: z.string().min(2).max(2).describe("都道府県コード 01-47 / Prefecture code"),
  industry: z.string().min(1),
  nationality: z.string().optional().describe("国籍 / Nationality / Kewarganegaraan"),
  count: z.number().int().nonnegative(),
  maleCount: z.number().int().nonnegative().optional(),
  femaleCount: z.number().int().nonnegative().optional(),
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
export type ResidentStatsRow = z.infer<typeof ResidentStatsRowSchema>;

export const ResidentStatsSnapshotSchema = z.object({
  metadata: DatasetMetadataSchema,
  rows: z.array(ResidentStatsRowSchema),
});
export type ResidentStatsSnapshot = z.infer<typeof ResidentStatsSnapshotSchema>;

// ==========================================================================
// 試験統計 / Exam statistics / Statistik ujian
// ==========================================================================

/**
 * 特定技能評価試験の行スキーマ。
 * SSW skills exam statistics row schema.
 * Skema baris statistik ujian keterampilan SSW.
 */
export const ExamStatsRowSchema = z.object({
  industry: z.string().min(1),
  examType: z
    .enum(["skills", "japanese_jft", "japanese_nat"])
    .describe("試験種類 / Exam type / Jenis ujian"),
  country: z.string().min(1).describe("受験国 / Exam country / Negara ujian"),
  venue: z.string().optional().describe("会場 / Venue / Tempat"),
  period: z.string().describe("実施期間 / Exam period / Periode ujian"),
  applicants: z.number().int().nonnegative().describe("受験者数 / Applicants / Jumlah peserta"),
  passers: z.number().int().nonnegative().describe("合格者数 / Passers / Jumlah lulus"),
  passRate: z.number().min(0).max(1).describe("合格率 / Pass rate / Tingkat kelulusan"),
});
export type ExamStatsRow = z.infer<typeof ExamStatsRowSchema>;

export const ExamStatsSnapshotSchema = z.object({
  metadata: DatasetMetadataSchema,
  rows: z.array(ExamStatsRowSchema),
});
export type ExamStatsSnapshot = z.infer<typeof ExamStatsSnapshotSchema>;

// ==========================================================================
// 賃金統計 / Wage statistics / Statistik upah
// ==========================================================================

/**
 * 賃金構造基本統計調査の行スキーマ。
 * Wage structure survey row schema.
 * Skema baris survei struktur upah.
 */
export const WageStatsRowSchema = z.object({
  prefecture: z.string().min(1),
  prefCode: z.string().min(2).max(2),
  industry: z.string().min(1).describe("産業分類 / Industry classification / Klasifikasi industri"),
  averageMonthlyWage: z
    .number()
    .nonnegative()
    .describe("平均月額賃金（千円） / Avg monthly wage (1000 JPY)"),
  scheduledHours: z.number().nonnegative().optional().describe("所定内労働時間 / Scheduled hours"),
  bonusAnnual: z
    .number()
    .nonnegative()
    .optional()
    .describe("年間賞与（千円） / Annual bonus (1000 JPY)"),
  totalAnnualIncome: z
    .number()
    .nonnegative()
    .optional()
    .describe("年収推計（千円） / Est. annual income (1000 JPY)"),
  sampleSize: z.number().int().nonnegative().optional().describe("サンプル数 / Sample size"),
  year: z.number().int().describe("調査年 / Survey year / Tahun survei"),
});
export type WageStatsRow = z.infer<typeof WageStatsRowSchema>;

export const WageStatsSnapshotSchema = z.object({
  metadata: DatasetMetadataSchema,
  rows: z.array(WageStatsRowSchema),
});
export type WageStatsSnapshot = z.infer<typeof WageStatsSnapshotSchema>;

// ==========================================================================
// 有効求人統計 / Job opening statistics / Statistik lowongan kerja
// ==========================================================================

/**
 * 職業安定業務統計の行スキーマ。
 * Job opening statistics row schema.
 * Skema baris statistik lowongan kerja.
 */
export const JobOpeningStatsRowSchema = z.object({
  prefecture: z.string().min(1),
  prefCode: z.string().min(2).max(2),
  industry: z.string().min(1).describe("産業分類 / Industry classification"),
  activeJobOpenings: z.number().int().nonnegative().describe("有効求人数 / Active job openings"),
  activeJobSeekers: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe("有効求職者数 / Active job seekers"),
  jobToApplicantRatio: z
    .number()
    .nonnegative()
    .optional()
    .describe("有効求人倍率 / Job-to-applicant ratio"),
  newJobOpenings: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe("新規求人数 / New job openings"),
  placements: z.number().int().nonnegative().optional().describe("就職件数 / Placements"),
  month: z
    .string()
    .regex(/^\d{4}-\d{2}$/)
    .describe("対象月 YYYY-MM / Target month"),
});
export type JobOpeningStatsRow = z.infer<typeof JobOpeningStatsRowSchema>;

export const JobOpeningStatsSnapshotSchema = z.object({
  metadata: DatasetMetadataSchema,
  rows: z.array(JobOpeningStatsRowSchema),
});
export type JobOpeningStatsSnapshot = z.infer<typeof JobOpeningStatsSnapshotSchema>;

// ==========================================================================
// 生産高・産業規模統計 / Production output statistics / Statistik output produksi
// ==========================================================================

/**
 * 産業別生産高・規模指標の行スキーマ。
 * Industry production/scale metric row schema.
 * Skema baris metrik produksi/skala industri.
 */
export const ProductionStatsRowSchema = z.object({
  prefecture: z.string().min(1),
  prefCode: z.string().min(2).max(2),
  industry: z.string().min(1),
  metricType: z
    .enum([
      "agriculture_output",
      "manufacturing_shipment",
      "construction_investment",
      "accommodation_guests",
      "food_service_sales",
      "fishery_output",
      "forestry_output",
    ])
    .describe("指標種別 / Metric type / Jenis metrik"),
  value: z
    .number()
    .nonnegative()
    .describe("値（百万円 or 人泊） / Value (million JPY or guest-nights)"),
  unit: z.string().describe("単位 / Unit / Satuan"),
  establishments: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe("事業所数 / Number of establishments"),
  employees: z.number().int().nonnegative().optional().describe("従業者数 / Number of employees"),
  year: z.number().int().describe("対象年 / Target year / Tahun target"),
});
export type ProductionStatsRow = z.infer<typeof ProductionStatsRowSchema>;

export const ProductionStatsSnapshotSchema = z.object({
  metadata: DatasetMetadataSchema,
  rows: z.array(ProductionStatsRowSchema),
});
export type ProductionStatsSnapshot = z.infer<typeof ProductionStatsSnapshotSchema>;

// ==========================================================================
// 登録支援機関統計 / Support organization statistics / Statistik organisasi pendukung
// ==========================================================================

/**
 * 登録支援機関の所在地・対応分野の行スキーマ。
 * Support organization registry row schema.
 * Skema baris registri organisasi pendukung.
 */
export const SupportOrgRegistryRowSchema = z.object({
  orgId: z.string().describe("登録番号 / Registration number / Nomor registrasi"),
  orgName: z.string().min(1).describe("機関名 / Organization name / Nama organisasi"),
  prefecture: z.string().min(1),
  prefCode: z.string().min(2).max(2),
  city: z.string().optional().describe("市区町村 / City / Kota"),
  supportedIndustries: z
    .array(z.string())
    .describe("対応分野 / Supported industries / Industri yang didukung"),
  isActive: z.boolean().describe("有効フラグ / Active flag / Flag aktif"),
});
export type SupportOrgRegistryRow = z.infer<typeof SupportOrgRegistryRowSchema>;

export const SupportOrgRegistrySnapshotSchema = z.object({
  metadata: DatasetMetadataSchema,
  rows: z.array(SupportOrgRegistryRowSchema),
});
export type SupportOrgRegistrySnapshot = z.infer<typeof SupportOrgRegistrySnapshotSchema>;

// ==========================================================================
// 市町村別農業拠点 / Municipality Agricultural Hubs (MAFF 市町村別農業産出額)
// ==========================================================================

export const MunicipalityAgriHubSchema = z.object({
  prefecture: z.string().min(1),
  prefCode: z.string().min(2).max(2),
  municipality: z.string().min(1),
  municipalityCode: z.string().optional(),
  outputMillionYen: z.number().nonnegative().describe("市町村別農業産出額（百万円）"),
  nationalRank: z.number().int().positive().optional(),
  dominantCrops: z.array(z.string()),
  livestockShare: z.number().min(0).max(1).optional().describe("畜産・養鶏の通年比率 (0-1)"),
  coreFarmersCount: z.number().int().nonnegative().optional(),
  avgFarmerAge: z.number().nonnegative().optional(),
  year: z.number().int(),
});
export type MunicipalityAgriHub = z.infer<typeof MunicipalityAgriHubSchema>;

export const MunicipalityAgriHubSnapshotSchema = z.object({
  metadata: DatasetMetadataSchema,
  rows: z.array(MunicipalityAgriHubSchema),
});
export type MunicipalityAgriHubSnapshot = z.infer<typeof MunicipalityAgriHubSnapshotSchema>;

// ==========================================================================
// 地方出入国在留管理局別 在留審査処理期間 / ISA COE & Change Processing Days
// ==========================================================================

export const IsaCoeProcessingDaysSchema = z.object({
  bureau: z.string().min(1).describe("地方出入国在留管理局名 / Regional ISA Bureau"),
  coveredPrefectures: z.array(z.string().min(1)),
  applicationType: z.enum(["coe_ssw1", "change_ssw1", "renewal_ssw1"]),
  avgProcessingDays: z.number().nonnegative(),
  minProcessingDays: z.number().nonnegative().optional(),
  maxProcessingDays: z.number().nonnegative().optional(),
  period: z.string().regex(/^\d{4}-\d{2}$/),
  sourceUrl: z.string().url().optional(),
});
export type IsaCoeProcessingDays = z.infer<typeof IsaCoeProcessingDaysSchema>;

export const IsaCoeProcessingSnapshotSchema = z.object({
  metadata: DatasetMetadataSchema,
  rows: z.array(IsaCoeProcessingDaysSchema),
});
export type IsaCoeProcessingSnapshot = z.infer<typeof IsaCoeProcessingSnapshotSchema>;

// ==========================================================================
// 統合データセット型 / Unified dataset type / Tipe dataset terpadu
// ==========================================================================

/**
 * すべてのデータセットスナップショットの統合型。
 * Unified type for all dataset snapshots.
 * Tipe terpadu untuk semua snapshot dataset.
 */
export interface IntelDataLake {
  residents?: ResidentStatsSnapshot;
  exams?: ExamStatsSnapshot;
  wages?: WageStatsSnapshot;
  jobOpenings?: JobOpeningStatsSnapshot;
  production?: ProductionStatsSnapshot;
  supportOrgs?: SupportOrgRegistrySnapshot;
  municipalityAgriHubs?: MunicipalityAgriHubSnapshot;
  isaProcessingTimes?: IsaCoeProcessingSnapshot;
}
