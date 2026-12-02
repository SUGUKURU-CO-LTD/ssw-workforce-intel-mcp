/**
 * 公式データソース台帳。すべての Intel 数値に出典情報を紐づける。
 * Official data source registry. Links provenance metadata to every Intel data point.
 * Registri sumber data resmi. Menghubungkan metadata asal ke setiap titik data Intel.
 */

/**
 * データソースの信頼度レベル。
 * Confidence level of a data source.
 * Tingkat kepercayaan sumber data.
 */
export type SourceConfidence =
  | "official" // 政府公式統計・閣議決定 / Government official statistics / Statistik resmi pemerintah
  | "semi-official" // 公的機関の二次集計（e-Stat 等） / Secondary aggregation by public agencies
  | "derived" // 独自推計 / Own estimation / Estimasi sendiri
  | "manual" // 手動入力・PDF 抽出 / Manual entry, PDF extraction
  | "experimental"; // 実験的指標 / Experimental metric

/**
 * データソースの更新頻度。
 * Update frequency of a data source.
 * Frekuensi pembaruan sumber data.
 */
export type UpdateFrequency =
  | "realtime"
  | "daily"
  | "monthly"
  | "quarterly"
  | "biannual"
  | "annual"
  | "irregular"
  | "one-time";

/**
 * データソースの登録エントリ。
 * A registered data source entry.
 * Entri sumber data terdaftar.
 */
export interface DataSource {
  /** 一意識別子 / Unique identifier / Pengidentifikasi unik */
  id: string;
  /** 表示名（日本語） / Display name (Japanese) / Nama tampilan (Jepang) */
  nameJa: string;
  /** 表示名（英語） / Display name (English) / Nama tampilan (Inggris) */
  nameEn: string;
  /** 提供機関 / Providing agency / Lembaga penyedia */
  provider: string;
  /** ソース URL / Source URL / URL sumber */
  url: string;
  /** e-Stat statsCode（動的テーブル検索用） / e-Stat statsCode (for getStatsList) */
  estatStatsCode?: string;
  /** e-Stat statsDataId（該当する場合） / e-Stat statsDataId (if applicable) */
  estatStatsDataId?: string;
  /** ライセンス / License / Lisensi */
  license: string;
  /** 信頼度 / Confidence / Kepercayaan */
  confidence: SourceConfidence;
  /** 更新頻度 / Update frequency / Frekuensi pembaruan */
  updateFrequency: UpdateFrequency;
  /** 公式公表日 / Official publication date / Tanggal publikasi resmi */
  publishedAt: string;
  /** 最後に取得した日時 / Last retrieved / Terakhir diambil */
  retrievedAt: string;
  /** 提供データの種類 / Type of data provided / Jenis data yang disediakan */
  dataCategories: string[];
  /** 備考 / Notes / Catatan */
  notes?: string;
}

/**
 * Workforce Intel が参照するすべての公式データソース。
 * All official data sources referenced by Workforce Intel.
 * Semua sumber data resmi yang direferensikan oleh Workforce Intel.
 */
export const DATA_SOURCE_REGISTRY: readonly DataSource[] = [
  {
    id: "moj-ssw-residents",
    nameJa: "特定技能在留外国人数（出入国在留管理庁）",
    nameEn: "Specified Skilled Worker Resident Statistics (Immigration Services Agency)",
    provider: "出入国在留管理庁",
    url: "https://www.moj.go.jp/isa/applications/ssw/nyuukokukanri07_00215.html",
    license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
    confidence: "official",
    updateFrequency: "biannual",
    publishedAt: "2026-09-29",
    retrievedAt: "2026-12-01",
    dataCategories: ["在留者数", "分野別", "都道府県別", "国籍別"],
    notes:
      "令和8年6月末現在（2026-06-30基準、2026-09-29公表）: 特定技能計444,256人（1号425,961人・2号18,295人）、農業1号44,050人。半年ごと公表。Excel形式。",
  },
  {
    id: "cabinet-decision-2026-01-23",
    nameJa: "特定技能・育成就労の受入れ見込数（令和8年1月23日閣議決定）",
    nameEn: "SSW & Ikusei-Shuro Acceptance Targets (Cabinet Decision, January 23, 2026)",
    provider: "内閣（出入国在留管理庁公表）",
    url: "https://www.moj.go.jp/isa/03_00169.html",
    license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
    confidence: "official",
    updateFrequency: "one-time",
    publishedAt: "2026-01-23",
    retrievedAt: "2026-12-01",
    dataCategories: ["受入れ見込数", "分野別上限", "19分野", "育成就労"],
    notes: "特定技能1号 19分野・合計805,700人（農業73,300人、新設: 物流倉庫・リネンサプライ・資源循環）。令和6〜10年度。",
  },
  {
    id: "cabinet-decision-r6-quota",
    nameJa: "特定技能の受入れ見込数の再設定（令和6年3月29日閣議決定・参考）",
    nameEn: "Resetting of SSW Acceptance Targets (Cabinet Decision, March 29, 2024)",
    provider: "内閣（出入国在留管理庁公表）",
    url: "https://www.moj.go.jp/isa/applications/ssw/2024.03.29.kakugikettei.html",
    license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
    confidence: "official",
    updateFrequency: "one-time",
    publishedAt: "2024-03-29",
    retrievedAt: "2026-05-11",
    dataCategories: ["受入れ見込数", "分野別上限", "5年間累計"],
    notes: "旧16分野・合計82万人（令和8年1月23日閣議決定にて19分野・805,700人へ再設定済み）。",
  },
  {
    id: "estat-job-openings",
    nameJa: "一般職業紹介状況（職業安定業務統計）",
    nameEn: "Employment Referral Statistics (MHLW)",
    provider: "厚生労働省",
    url: "https://www.e-stat.go.jp/stat-search/database?statdisp_id=0003152100",
    estatStatsCode: "00450222",
    license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
    confidence: "official",
    updateFrequency: "monthly",
    publishedAt: "2026-10-30",
    retrievedAt: "2026-12-01",
    dataCategories: ["有効求人数", "有効求人倍率", "産業別", "都道府県別"],
    notes: "e-Stat 政府統計コード 00450222（getStatsList で最新テーブルIDを動的取得）。",
  },
  {
    id: "estat-wage-structure",
    nameJa: "賃金構造基本統計調査",
    nameEn: "Basic Survey on Wage Structure (MHLW)",
    provider: "厚生労働省",
    url: "https://www.e-stat.go.jp/stat-search/database?statdisp_id=0004007160",
    estatStatsCode: "00450091",
    license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
    confidence: "official",
    updateFrequency: "annual",
    publishedAt: "2026-03-17",
    retrievedAt: "2026-12-01",
    dataCategories: ["平均賃金", "所定内給与", "年間賞与", "産業別", "都道府県別"],
    notes: "e-Stat 政府統計コード 00450091（getStatsList で最新調査年のテーブルIDを動的取得）。",
  },
  {
    id: "mhlw-wage-by-visa-status",
    nameJa: "賃金構造基本統計調査（外国人労働者・在留資格別）",
    nameEn: "Basic Survey on Wage Structure — Foreign Workers by Visa Status (MHLW)",
    provider: "厚生労働省",
    url: "https://www.mhlw.go.jp/toukei/itiran/roudou/chingin/kouzou/z2023/index.html",
    license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
    confidence: "official",
    updateFrequency: "annual",
    publishedAt: "2024-03-27",
    retrievedAt: "2026-05-12",
    dataCategories: [
      "外国人労働者の賃金",
      "在留資格区分別",
      "産業別",
      "年齢",
      "勤続年数",
      "年次推移",
    ],
    notes:
      "令和元年（2019）調査から外国人労働者の集計を開始。在留資格 6 区分: 全体・専門技術・特定技能・身分・技能実習・その他。",
  },
  {
    id: "mhlw-wage-by-industry-foreign",
    nameJa: "賃金構造基本統計調査（外国人労働者・産業別）",
    nameEn: "Basic Survey on Wage Structure — Foreign Workers by Industry (MHLW)",
    provider: "厚生労働省",
    url: "https://www.mhlw.go.jp/toukei/itiran/roudou/chingin/kouzou/z2023/index.html",
    license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
    confidence: "official",
    updateFrequency: "annual",
    publishedAt: "2024-03-27",
    retrievedAt: "2026-05-12",
    dataCategories: ["外国人労働者の賃金", "産業別", "年齢", "勤続年数"],
    notes:
      "外国人労働者第1表（産業大分類別・男女計）から表章記号 X の産業を除外してキュレーション。",
  },
  {
    id: "estat-ssw-residents",
    nameJa: "在留外国人統計（出入国在留管理庁 / e-Stat）",
    nameEn: "Foreign Resident Statistics (ISA / e-Stat)",
    provider: "出入国在留管理庁（e-Stat経由）",
    url: "https://www.moj.go.jp/isa/policies/statistics/toukei_ichiran_touroku.html",
    license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
    confidence: "semi-official",
    updateFrequency: "biannual",
    publishedAt: "2026-09-29",
    retrievedAt: "2026-12-01",
    dataCategories: ["在留者数", "在留資格別", "国籍別", "都道府県別"],
    notes: "公表回ごとにテーブルIDが更新されるため、e-Stat getStatsList または ISA 公表 Excel を参照。",
  },
  {
    id: "isa-coe-processing-times",
    nameJa: "在留審査処理期間（出入国在留管理庁）",
    nameEn: "Residence Examination Processing Times (ISA)",
    provider: "出入国在留管理庁",
    url: "https://www.moj.go.jp/isa/applications/resources/nyuukokukanri07_00140.html",
    license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
    confidence: "official",
    updateFrequency: "monthly",
    publishedAt: "2026-11-01",
    retrievedAt: "2026-12-01",
    dataCategories: ["COE審査日数", "在留資格変更審査日数", "地方入管局別"],
    notes: "在留資格認定証明書交付・在留資格変更許可の平均処理期間（月次公表）。",
  },
  {
    id: "mhlw-ssw-exam-stats",
    nameJa: "特定技能評価試験実施状況",
    nameEn: "SSW Skills Evaluation Exam Statistics",
    provider: "各分野所管省庁・試験実施機関",
    url: "https://www.moj.go.jp/isa/applications/ssw/nyuukokukanri07_00216.html",
    license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
    confidence: "official",
    updateFrequency: "quarterly",
    publishedAt: "2025-12-31",
    retrievedAt: "2026-05-11",
    dataCategories: ["受験者数", "合格者数", "合格率", "分野別", "国別", "会場別"],
    notes: "出入国在留管理庁が取りまとめ。分野ごとに試験実施機関が異なる。",
  },
  {
    id: "maff-agriculture-output",
    nameJa: "生産農業所得統計（農林水産省）",
    nameEn: "Agricultural Income / Output Statistics (MAFF)",
    provider: "農林水産省",
    url: "https://www.maff.go.jp/j/tokei/kouhyou/nougyou_sansyutu/",
    estatStatsCode: "00500201",
    license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
    confidence: "official",
    updateFrequency: "annual",
    publishedAt: "2026-03-31",
    retrievedAt: "2026-12-01",
    dataCategories: ["農業産出額", "都道府県別", "市町村別", "品目別"],
    notes:
      "e-Stat 政府統計コード 00500201。令和6年（2024）全国農業産出額 10兆7,801億円、市町村別推計を含む。",
  },
  {
    id: "maff-census-2025",
    nameJa: "2025年農林業センサス（農林水産省）",
    nameEn: "2025 Census of Agriculture and Forestry (MAFF)",
    provider: "農林水産省",
    url: "https://www.maff.go.jp/j/tokei/census/afc/",
    estatStatsCode: "00500209",
    license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
    confidence: "official",
    updateFrequency: "irregular",
    publishedAt: "2026-05-29",
    retrievedAt: "2026-12-01",
    dataCategories: ["基幹的農業従事者数", "平均年齢", "農業経営体数", "法人経営体"],
    notes:
      "e-Stat 政府統計コード 00500209。基幹的農業従事者 103.6万人（2020年比 -24.0%）、平均年齢 67.7歳、65歳以上比率 69.6%。",
  },
  {
    id: "mhlw-minimum-wage",
    nameJa: "地域別最低賃金（厚生労働省）",
    nameEn: "Regional Minimum Wages (MHLW)",
    provider: "厚生労働省",
    url: "https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/koyou_roudou/roudoukijun/minimumichiran/",
    license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
    confidence: "official",
    updateFrequency: "annual",
    publishedAt: "2026-10-01",
    retrievedAt: "2026-12-01",
    dataCategories: ["最低賃金", "都道府県別", "時給"],
    notes: "令和8年度（2026年10月〜12月発効）地域別最低賃金。全国加重平均 1,177円（47都道府県）。",
  },
  {
    id: "moj-support-org-registry",
    nameJa: "登録支援機関登録簿",
    nameEn: "Registered Support Organization Registry",
    provider: "出入国在留管理庁",
    url: "https://www.moj.go.jp/isa/applications/ssw/nyuukokukanri07_00205.html",
    license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
    confidence: "official",
    updateFrequency: "irregular",
    publishedAt: "2026-11-26",
    retrievedAt: "2026-12-01",
    dataCategories: ["登録支援機関", "所在地", "対応分野", "登録番号"],
    notes: "Excel形式。全登録支援機関の一覧（全国約11,900機関）。",
  },
  {
    id: "kp2mi-siskop2mi",
    nameJa: "インドネシア移住労働者保護省（KP2MI / SISKOP2MI）",
    nameEn: "Ministry for Protection of Indonesian Migrant Workers (KP2MI / SISKOP2MI)",
    provider: "Kementerian Pelindungan Pekerja Migran Indonesia (KP2MI)",
    url: "https://siskop2mi.bp2mi.go.id/",
    license: "Public Official Portal (Indonesia)",
    confidence: "official",
    updateFrequency: "monthly",
    publishedAt: "2026-11-01",
    retrievedAt: "2026-12-01",
    dataCategories: ["P3MI許可機関", "送出実績", "SISKOP2MI求人"],
    notes:
      "Perpres 165/166 Tahun 2024 により旧 BP2MI から KP2MI へ改組。機関ポータル: https://www.bp2mi.go.id/",
  },
  {
    id: "workforce-internal-ops",
    nameJa: "内部実績データ",
    nameEn: "Internal Operations Data",
    provider: "スグクル株式会社",
    url: "",
    license: "Proprietary",
    confidence: "official",
    updateFrequency: "realtime",
    publishedAt: "2026-05-11",
    retrievedAt: "2026-05-11",
    dataCategories: ["案件数", "候補者数", "申請数", "配置数", "支援負荷", "売上"],
    notes: "データベースから直接取得。社外非公開。",
  },
] as const;

/** sourceId で検索するヘルパー */
export const DATA_SOURCE_BY_ID: ReadonlyMap<string, DataSource> = new Map(
  DATA_SOURCE_REGISTRY.map((s) => [s.id, s]),
);

/**
 * データポイントに付与する出典アノテーション。
 * Provenance annotation attached to each data point.
 * Anotasi asal yang dilampirkan ke setiap titik data.
 */
export interface DataProvenance {
  sourceId: string;
  retrievedAt: string;
  snapshotVersion?: string;
  confidence: SourceConfidence;
  isEstimate: boolean;
  estimateMethodology?: string;
}
