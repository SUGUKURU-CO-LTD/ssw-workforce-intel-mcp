/**
 * 特定技能 1 号 業界マスタ（16 分野 — 令和 6 年 3 月 29 日閣議決定版）。
 * Special Skilled Worker industry master (16 industries — Cabinet Decision of March 29, 2024).
 * Master industri Pekerja Berkeahlian Khusus (16 industri — Keputusan Kabinet 29 Maret 2024).
 *
 * 出典 / Source / Sumber:
 *   令和 6 年 3 月 29 日 閣議決定「特定技能の受入れ見込数の再設定及び対象分野等の追加」
 *   Cabinet Decision of March 29, 2024 "Resetting of Expected Numbers of Specified Skilled
 *     Workers and Addition of Target Fields"
 *   Keputusan Kabinet 29 Maret 2024 "Penetapan Ulang Perkiraan Jumlah Penerimaan
 *     Pekerja Berkeahlian Khusus dan Penambahan Bidang"
 */

export interface SswIndustry {
  /** 分野名（日本語） / Industry name (Japanese) / Nama industri (Jepang) */
  nameJa: string;
  /** 分野名（英語） / Industry name (English) / Nama industri (Inggris) */
  nameEn: string;
  /** 分野名（インドネシア語） / Industry name (Indonesian) / Nama industri (Indonesia) */
  nameBahasa: string;
  /** e-Stat 分野コード / e-Stat industry code / Kode industri e-Stat */
  estatCode: string;
  /**
   * 5 年間受け入れ見込み数（令和 6〜10 年度 閣議決定）。
   * 5-year acceptance target (FY2024-2028 Cabinet Decision).
   * Target penerimaan 5 tahun (Keputusan Kabinet TA2024-2028).
   */
  fiveYearQuota: number;
  /** 優先分野（農業支援特化） / Priority industry / Industri prioritas */
  priority: boolean;
  /**
   * 令和 6 年閣議決定で新規追加された分野。
   * Field newly added by the FY2024 Cabinet Decision.
   * Bidang yang baru ditambahkan oleh Keputusan Kabinet TA2024.
   */
  isNew2024: boolean;
  /**
   * 旧名称（名称変更があった場合）。
   * Previous name (if renamed). / Nama sebelumnya (jika diganti).
   */
  previousNameJa?: string;
}

/**
 * 特定技能 1 号の全 16 分野マスタ（令和 6 年 3 月 29 日閣議決定版）。
 * All 16 Special Skilled Worker industries (Cabinet Decision of March 29, 2024).
 * Semua 16 industri SSW (Keputusan Kabinet 29 Maret 2024).
 *
 * 受け入れ見込み数は令和 6〜10 年度（2024〜2028 年度）の 5 年間上限。
 * 合計 82 万人。
 */
export const SSW_INDUSTRIES: readonly SswIndustry[] = [
  {
    nameJa: "介護",
    nameEn: "Caregiving",
    nameBahasa: "Perawatan",
    estatCode: "005",
    fiveYearQuota: 135_000,
    priority: false,
    isNew2024: false,
  },
  {
    nameJa: "ビルクリーニング",
    nameEn: "Building Cleaning Management",
    nameBahasa: "Manajemen Kebersihan Gedung",
    estatCode: "006",
    fiveYearQuota: 37_000,
    priority: false,
    isNew2024: false,
  },
  {
    nameJa: "工業製品製造業",
    nameEn: "Industrial Products Manufacturing",
    nameBahasa: "Manufaktur Produk Industri",
    estatCode: "007",
    fiveYearQuota: 173_300,
    priority: false,
    isNew2024: false,
    previousNameJa: "素形材・産業機械・電気電子情報関連製造業",
  },
  {
    nameJa: "建設",
    nameEn: "Construction",
    nameBahasa: "Konstruksi",
    estatCode: "008",
    fiveYearQuota: 80_000,
    priority: false,
    isNew2024: false,
  },
  {
    nameJa: "造船・舶用工業",
    nameEn: "Shipbuilding and Ship Machinery Industry",
    nameBahasa: "Industri Kapal dan Mesin Kapal",
    estatCode: "009",
    fiveYearQuota: 36_000,
    priority: false,
    isNew2024: false,
  },
  {
    nameJa: "自動車整備",
    nameEn: "Automobile Maintenance",
    nameBahasa: "Perawatan Otomotif",
    estatCode: "010",
    fiveYearQuota: 10_000,
    priority: false,
    isNew2024: false,
  },
  {
    nameJa: "航空",
    nameEn: "Aviation",
    nameBahasa: "Penerbangan",
    estatCode: "011",
    fiveYearQuota: 4_400,
    priority: false,
    isNew2024: false,
  },
  {
    nameJa: "宿泊",
    nameEn: "Accommodation",
    nameBahasa: "Akomodasi",
    estatCode: "012",
    fiveYearQuota: 23_000,
    priority: false,
    isNew2024: false,
  },
  {
    nameJa: "農業",
    nameEn: "Agriculture",
    nameBahasa: "Pertanian",
    estatCode: "001",
    fiveYearQuota: 78_000,
    priority: true,
    isNew2024: false,
  },
  {
    nameJa: "漁業",
    nameEn: "Fishery",
    nameBahasa: "Perikanan",
    estatCode: "002",
    fiveYearQuota: 17_000,
    priority: true,
    isNew2024: false,
  },
  {
    nameJa: "飲食料品製造業",
    nameEn: "Food and Beverage Manufacturing",
    nameBahasa: "Manufaktur Makanan dan Minuman",
    estatCode: "003",
    fiveYearQuota: 139_000,
    priority: true,
    isNew2024: false,
  },
  {
    nameJa: "外食業",
    nameEn: "Food Service Industry",
    nameBahasa: "Industri Jasa Makanan",
    estatCode: "004",
    fiveYearQuota: 53_000,
    priority: true,
    isNew2024: false,
  },
  {
    nameJa: "自動車運送業",
    nameEn: "Automobile Transportation",
    nameBahasa: "Transportasi Otomotif",
    estatCode: "013",
    fiveYearQuota: 24_500,
    priority: false,
    isNew2024: true,
  },
  {
    nameJa: "鉄道",
    nameEn: "Railway",
    nameBahasa: "Perkeretaapian",
    estatCode: "014",
    fiveYearQuota: 3_800,
    priority: false,
    isNew2024: true,
  },
  {
    nameJa: "林業",
    nameEn: "Forestry",
    nameBahasa: "Kehutanan",
    estatCode: "015",
    fiveYearQuota: 1_000,
    priority: false,
    isNew2024: true,
  },
  {
    nameJa: "木材産業",
    nameEn: "Wood Industry",
    nameBahasa: "Industri Kayu",
    estatCode: "016",
    fiveYearQuota: 5_000,
    priority: false,
    isNew2024: true,
  },
] as const;

/** 日本語名でインデックス化した業界マップ */
export const SSW_INDUSTRY_BY_NAME_JA: ReadonlyMap<string, SswIndustry> = new Map(
  SSW_INDUSTRIES.map((i) => [i.nameJa, i]),
);

/** e-Stat コードでインデックス化した業界マップ */
export const SSW_INDUSTRY_BY_ESTAT_CODE: ReadonlyMap<string, SswIndustry> = new Map(
  SSW_INDUSTRIES.map((i) => [i.estatCode, i]),
);

/** 優先分野（農業・漁業・飲食料品製造業・外食業） */
export const SSW_PRIORITY_INDUSTRIES: readonly SswIndustry[] = SSW_INDUSTRIES.filter(
  (i) => i.priority,
);

/** 令和 6 年閣議決定で新設された 4 分野 */
export const SSW_NEW_2024_INDUSTRIES: readonly SswIndustry[] = SSW_INDUSTRIES.filter(
  (i) => i.isNew2024,
);

/** 5 年間受け入れ見込み数の合計（82 万人） */
export const SSW_TOTAL_FIVE_YEAR_QUOTA: number = SSW_INDUSTRIES.reduce(
  (sum, i) => sum + i.fiveYearQuota,
  0,
);

/**
 * 令和 6〜10 年度の対象期間（閣議決定）。
 * FY2024-2028 target period (Cabinet Decision).
 * Periode target TA2024-2028 (Keputusan Kabinet).
 */
export const SSW_QUOTA_PERIOD = {
  start: "2024-04-01",
  end: "2029-03-31",
  labelJa: "令和 6〜10 年度（2024〜2028 年度）",
  labelEn: "FY2024-2028",
  source: "令和 6 年 3 月 29 日 閣議決定",
  sourceUrl: "https://www.moj.go.jp/isa/applications/ssw/2024.03.29.kakugikettei.html",
} as const;
