/**
 * 特定技能 1 号 業界マスタ（19 分野 — 令和 8 年 1 月 23 日閣議決定版）。
 * Special Skilled Worker industry master (19 industries — Cabinet Decision of January 23, 2026).
 * Master industri Pekerja Berkeahlian Khusus (19 industri — Keputusan Kabinet 23 Januari 2026).
 *
 * 出典 / Source / Sumber:
 *   令和 8 年 1 月 23 日 閣議決定「特定技能の在留資格に係る制度の運用に関する方針及び育成就労に係る制度の運用に関する方針」
 *   Cabinet Decision of January 23, 2026 — Operational Policy for SSW & Ikusei-Shuro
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
   * 5 年間受け入れ見込み数（令和 6〜10 年度、令和 8 年 1 月 23 日閣議決定再設定）。
   * 5-year acceptance target (FY2024-2028, reset by Cabinet Decision of 2026-01-23).
   */
  fiveYearQuota: number;
  /** 優先分野（農業支援特化） / Priority industry / Industri prioritas */
  priority: boolean;
  /**
   * 令和 6 年閣議決定で新規追加された分野。
   * Field newly added by the FY2024 Cabinet Decision.
   */
  isNew2024: boolean;
  /**
   * 令和 8 年 1 月 23 日閣議決定で新規追加された分野。
   * Field newly added by the 2026-01-23 Cabinet Decision.
   */
  isNew2026?: boolean;
  /**
   * 特定技能派遣の可否（農業・漁業のみ true）。
   * Whether SSW labor dispatch is permitted (true ONLY for Agriculture & Fishery).
   */
  dispatchPermitted: boolean;
  /**
   * 育成就労制度 施行予定日（令和9年4月1日）。
   * Expected enforcement date of Ikusei-Shuro system.
   */
  ikuseiShuroEffective: string;
  /**
   * 在留資格申請前の協議会事前加入要件（農業は申請前加入が必須）。
   * Whether pre-application council enrollment is required (true for Agriculture).
   */
  preApplicationCouncilRequired: boolean;
  /**
   * 旧名称（名称変更があった場合）。
   * Previous name (if renamed). / Nama sebelumnya (jika diganti).
   */
  previousNameJa?: string;
}

/** 令和 8 年閣議決定基準日 / Cabinet Decision date for SSW quotas */
export const SSW_QUOTA_CABINET_DECISION_DATE = "2026-01-23" as const;

/**
 * 特定技能 1 号の全 19 分野マスタ（令和 8 年 1 月 23 日閣議決定版）。
 * All 19 Special Skilled Worker industries (Cabinet Decision of January 23, 2026).
 *
 * 受け入れ見込み数は令和 6〜10 年度（2024〜2028 年度）の 5 年間上限。
 * 合計 805,700 人。
 */
export const SSW_INDUSTRIES: readonly SswIndustry[] = [
  {
    nameJa: "介護",
    nameEn: "Caregiving",
    nameBahasa: "Perawatan",
    estatCode: "005",
    fiveYearQuota: 126_900,
    priority: false,
    isNew2024: false,
    dispatchPermitted: false,
    ikuseiShuroEffective: "2027-04-01",
    preApplicationCouncilRequired: false,
  },
  {
    nameJa: "ビルクリーニング",
    nameEn: "Building Cleaning Management",
    nameBahasa: "Manajemen Kebersihan Gedung",
    estatCode: "006",
    fiveYearQuota: 32_200,
    priority: false,
    isNew2024: false,
    dispatchPermitted: false,
    ikuseiShuroEffective: "2027-04-01",
    preApplicationCouncilRequired: false,
  },
  {
    nameJa: "工業製品製造業",
    nameEn: "Industrial Products Manufacturing",
    nameBahasa: "Manufaktur Produk Industri",
    estatCode: "007",
    fiveYearQuota: 199_500,
    priority: false,
    isNew2024: false,
    dispatchPermitted: false,
    ikuseiShuroEffective: "2027-04-01",
    preApplicationCouncilRequired: false,
    previousNameJa: "素形材・産業機械・電気電子情報関連製造業",
  },
  {
    nameJa: "建設",
    nameEn: "Construction",
    nameBahasa: "Konstruksi",
    estatCode: "008",
    fiveYearQuota: 76_000,
    priority: false,
    isNew2024: false,
    dispatchPermitted: false,
    ikuseiShuroEffective: "2027-04-01",
    preApplicationCouncilRequired: false,
  },
  {
    nameJa: "造船・舶用工業",
    nameEn: "Shipbuilding and Ship Machinery Industry",
    nameBahasa: "Industri Kapal dan Mesin Kapal",
    estatCode: "009",
    fiveYearQuota: 23_400,
    priority: false,
    isNew2024: false,
    dispatchPermitted: false,
    ikuseiShuroEffective: "2027-04-01",
    preApplicationCouncilRequired: false,
  },
  {
    nameJa: "自動車整備",
    nameEn: "Automobile Maintenance",
    nameBahasa: "Perawatan Otomotif",
    estatCode: "010",
    fiveYearQuota: 9_400,
    priority: false,
    isNew2024: false,
    dispatchPermitted: false,
    ikuseiShuroEffective: "2027-04-01",
    preApplicationCouncilRequired: false,
  },
  {
    nameJa: "航空",
    nameEn: "Aviation",
    nameBahasa: "Penerbangan",
    estatCode: "011",
    fiveYearQuota: 4_900,
    priority: false,
    isNew2024: false,
    dispatchPermitted: false,
    ikuseiShuroEffective: "2027-04-01",
    preApplicationCouncilRequired: false,
  },
  {
    nameJa: "宿泊",
    nameEn: "Accommodation",
    nameBahasa: "Akomodasi",
    estatCode: "012",
    fiveYearQuota: 14_800,
    priority: false,
    isNew2024: false,
    dispatchPermitted: false,
    ikuseiShuroEffective: "2027-04-01",
    preApplicationCouncilRequired: false,
  },
  {
    nameJa: "農業",
    nameEn: "Agriculture",
    nameBahasa: "Pertanian",
    estatCode: "001",
    fiveYearQuota: 73_300,
    priority: true,
    isNew2024: false,
    dispatchPermitted: true,
    ikuseiShuroEffective: "2027-04-01",
    preApplicationCouncilRequired: true,
  },
  {
    nameJa: "漁業",
    nameEn: "Fishery",
    nameBahasa: "Perikanan",
    estatCode: "002",
    fiveYearQuota: 14_800,
    priority: true,
    isNew2024: false,
    dispatchPermitted: true,
    ikuseiShuroEffective: "2027-04-01",
    preApplicationCouncilRequired: false,
  },
  {
    nameJa: "飲食料品製造業",
    nameEn: "Food and Beverage Manufacturing",
    nameBahasa: "Manufaktur Makanan dan Minuman",
    estatCode: "003",
    fiveYearQuota: 133_500,
    priority: true,
    isNew2024: false,
    dispatchPermitted: false,
    ikuseiShuroEffective: "2027-04-01",
    preApplicationCouncilRequired: false,
  },
  {
    nameJa: "外食業",
    nameEn: "Food Service Industry",
    nameBahasa: "Industri Jasa Makanan",
    estatCode: "004",
    fiveYearQuota: 50_000,
    priority: true,
    isNew2024: false,
    dispatchPermitted: false,
    ikuseiShuroEffective: "2027-04-01",
    preApplicationCouncilRequired: false,
  },
  {
    nameJa: "自動車運送業",
    nameEn: "Automobile Transportation",
    nameBahasa: "Transportasi Otomotif",
    estatCode: "013",
    fiveYearQuota: 22_100,
    priority: false,
    isNew2024: true,
    dispatchPermitted: false,
    ikuseiShuroEffective: "2027-04-01",
    preApplicationCouncilRequired: false,
  },
  {
    nameJa: "鉄道",
    nameEn: "Railway",
    nameBahasa: "Perkeretaapian",
    estatCode: "014",
    fiveYearQuota: 2_900,
    priority: false,
    isNew2024: true,
    dispatchPermitted: false,
    ikuseiShuroEffective: "2027-04-01",
    preApplicationCouncilRequired: false,
  },
  {
    nameJa: "林業",
    nameEn: "Forestry",
    nameBahasa: "Kehutanan",
    estatCode: "015",
    fiveYearQuota: 900,
    priority: false,
    isNew2024: true,
    dispatchPermitted: false,
    ikuseiShuroEffective: "2027-04-01",
    preApplicationCouncilRequired: false,
  },
  {
    nameJa: "木材産業",
    nameEn: "Wood Industry",
    nameBahasa: "Industri Kayu",
    estatCode: "016",
    fiveYearQuota: 4_500,
    priority: false,
    isNew2024: true,
    dispatchPermitted: false,
    ikuseiShuroEffective: "2027-04-01",
    preApplicationCouncilRequired: false,
  },
  {
    nameJa: "物流倉庫",
    nameEn: "Logistics and Warehousing",
    nameBahasa: "Logistik dan Pergudangan",
    estatCode: "017",
    fiveYearQuota: 11_400,
    priority: false,
    isNew2024: false,
    isNew2026: true,
    dispatchPermitted: false,
    ikuseiShuroEffective: "2027-04-01",
    preApplicationCouncilRequired: false,
  },
  {
    nameJa: "リネンサプライ",
    nameEn: "Linen Supply",
    nameBahasa: "Pasokan Linen",
    estatCode: "018",
    fiveYearQuota: 4_300,
    priority: false,
    isNew2024: false,
    isNew2026: true,
    dispatchPermitted: false,
    ikuseiShuroEffective: "2027-04-01",
    preApplicationCouncilRequired: false,
  },
  {
    nameJa: "資源循環",
    nameEn: "Resource Circulation",
    nameBahasa: "Sirkulasi Sumber Daya",
    estatCode: "019",
    fiveYearQuota: 900,
    priority: false,
    isNew2024: false,
    isNew2026: true,
    dispatchPermitted: false,
    ikuseiShuroEffective: "2027-04-01",
    preApplicationCouncilRequired: false,
  },
] as const;

/** 全 19 分野名一覧 / List of all 19 SSW industry names */
export const SSW_INDUSTRY_NAMES: readonly string[] = SSW_INDUSTRIES.map((i) => i.nameJa);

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

/** 令和 8 年閣議決定で新設された 3 分野 */
export const SSW_NEW_2026_INDUSTRIES: readonly SswIndustry[] = SSW_INDUSTRIES.filter(
  (i) => i.isNew2026 === true,
);

/** 5 年間受け入れ見込み数の合計（805,700 人） */
export const SSW_TOTAL_FIVE_YEAR_QUOTA: number = SSW_INDUSTRIES.reduce(
  (sum, i) => sum + i.fiveYearQuota,
  0,
);

/**
 * 令和 6〜10 年度の対象期間（令和 8 年 1 月 23 日閣議決定再設定）。
 * FY2024-2028 target period (Cabinet Decision, reset 2026-01-23).
 * Periode target TA2024-2028 (Keputusan Kabinet 23 Januari 2026).
 */
export const SSW_QUOTA_PERIOD = {
  start: "2024-04-01",
  end: "2029-03-31",
  labelJa: "令和 6〜10 年度（2024〜2028 年度）",
  labelEn: "FY2024-2028",
  source: "令和 8 年 1 月 23 日 閣議決定（全 19 分野・合計 805,700 人）",
  sourceUrl: "https://www.moj.go.jp/isa/03_00169.html",
} as const;
