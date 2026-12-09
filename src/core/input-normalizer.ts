import { SSW_INDUSTRIES, SSW_INDUSTRY_NAMES, type SswIndustry } from "./industries.js";

export interface PrefectureMasterEntry {
  code: string;
  nameJa: string;
  shortJa: string;
  romaji: string;
}

export const PREFECTURE_MASTER: readonly PrefectureMasterEntry[] = [
  { code: "01", nameJa: "北海道", shortJa: "北海", romaji: "Hokkaido" },
  { code: "02", nameJa: "青森県", shortJa: "青森", romaji: "Aomori" },
  { code: "03", nameJa: "岩手県", shortJa: "岩手", romaji: "Iwate" },
  { code: "04", nameJa: "宮城県", shortJa: "宮城", romaji: "Miyagi" },
  { code: "05", nameJa: "秋田県", shortJa: "秋田", romaji: "Akita" },
  { code: "06", nameJa: "山形県", shortJa: "山形", romaji: "Yamagata" },
  { code: "07", nameJa: "福島県", shortJa: "福島", romaji: "Fukushima" },
  { code: "08", nameJa: "茨城県", shortJa: "茨城", romaji: "Ibaraki" },
  { code: "09", nameJa: "栃木県", shortJa: "栃木", romaji: "Tochigi" },
  { code: "10", nameJa: "群馬県", shortJa: "群馬", romaji: "Gunma" },
  { code: "11", nameJa: "埼玉県", shortJa: "埼玉", romaji: "Saitama" },
  { code: "12", nameJa: "千葉県", shortJa: "千葉", romaji: "Chiba" },
  { code: "13", nameJa: "東京都", shortJa: "東京", romaji: "Tokyo" },
  { code: "14", nameJa: "神奈川県", shortJa: "神奈川", romaji: "Kanagawa" },
  { code: "15", nameJa: "新潟県", shortJa: "新潟", romaji: "Niigata" },
  { code: "16", nameJa: "富山県", shortJa: "富山", romaji: "Toyama" },
  { code: "17", nameJa: "石川県", shortJa: "石川", romaji: "Ishikawa" },
  { code: "18", nameJa: "福井県", shortJa: "福井", romaji: "Fukui" },
  { code: "19", nameJa: "山梨県", shortJa: "山梨", romaji: "Yamanashi" },
  { code: "20", nameJa: "長野県", shortJa: "長野", romaji: "Nagano" },
  { code: "21", nameJa: "岐阜県", shortJa: "岐阜", romaji: "Gifu" },
  { code: "22", nameJa: "静岡県", shortJa: "静岡", romaji: "Shizuoka" },
  { code: "23", nameJa: "愛知県", shortJa: "愛知", romaji: "Aichi" },
  { code: "24", nameJa: "三重県", shortJa: "三重", romaji: "Mie" },
  { code: "25", nameJa: "滋賀県", shortJa: "滋賀", romaji: "Shiga" },
  { code: "26", nameJa: "京都府", shortJa: "京都", romaji: "Kyoto" },
  { code: "27", nameJa: "大阪府", shortJa: "大阪", romaji: "Osaka" },
  { code: "28", nameJa: "兵庫県", shortJa: "兵庫", romaji: "Hyogo" },
  { code: "29", nameJa: "奈良県", shortJa: "奈良", romaji: "Nara" },
  { code: "30", nameJa: "和歌山県", shortJa: "和歌山", romaji: "Wakayama" },
  { code: "31", nameJa: "鳥取県", shortJa: "鳥取", romaji: "Tottori" },
  { code: "32", nameJa: "島根県", shortJa: "島根", romaji: "Shimane" },
  { code: "33", nameJa: "岡山県", shortJa: "岡山", romaji: "Okayama" },
  { code: "34", nameJa: "広島県", shortJa: "広島", romaji: "Hiroshima" },
  { code: "35", nameJa: "山口県", shortJa: "山口", romaji: "Yamaguchi" },
  { code: "36", nameJa: "徳島県", shortJa: "徳島", romaji: "Tokushima" },
  { code: "37", nameJa: "香川県", shortJa: "香川", romaji: "Kagawa" },
  { code: "38", nameJa: "愛媛県", shortJa: "愛媛", romaji: "Ehime" },
  { code: "39", nameJa: "高知県", shortJa: "高知", romaji: "Kochi" },
  { code: "40", nameJa: "福岡県", shortJa: "福岡", romaji: "Fukuoka" },
  { code: "41", nameJa: "佐賀県", shortJa: "佐賀", romaji: "Saga" },
  { code: "42", nameJa: "長崎県", shortJa: "長崎", romaji: "Nagasaki" },
  { code: "43", nameJa: "熊本県", shortJa: "熊本", romaji: "Kumamoto" },
  { code: "44", nameJa: "大分県", shortJa: "大分", romaji: "Oita" },
  { code: "45", nameJa: "宮崎県", shortJa: "宮崎", romaji: "Miyazaki" },
  { code: "46", nameJa: "鹿児島県", shortJa: "鹿児島", romaji: "Kagoshima" },
  { code: "47", nameJa: "沖縄県", shortJa: "沖縄", romaji: "Okinawa" },
] as const;

export const ALL_PREFECTURE_NAMES: readonly string[] = PREFECTURE_MASTER.map((p) => p.nameJa);

const PREF_BY_KEY = new Map<string, PrefectureMasterEntry>();
for (const entry of PREFECTURE_MASTER) {
  PREF_BY_KEY.set(entry.nameJa, entry);
  PREF_BY_KEY.set(entry.shortJa, entry);
  PREF_BY_KEY.set(entry.code, entry);
  PREF_BY_KEY.set(String(Number.parseInt(entry.code, 10)), entry);
  PREF_BY_KEY.set(entry.romaji.toLowerCase(), entry);
}
// Common alternative romanizations
PREF_BY_KEY.set("gumma", PREFECTURE_MASTER[9]!);
PREF_BY_KEY.set("ooita", PREFECTURE_MASTER[43]!);
PREF_BY_KEY.set("oosaka", PREFECTURE_MASTER[26]!);
PREF_BY_KEY.set("toukyou", PREFECTURE_MASTER[12]!);
PREF_BY_KEY.set("kyouto", PREFECTURE_MASTER[25]!);
PREF_BY_KEY.set("hyougo", PREFECTURE_MASTER[27]!);
PREF_BY_KEY.set("kouchi", PREFECTURE_MASTER[38]!);

function foldMacrons(text: string): string {
  return text
    .replace(/[ōô]/gi, "o")
    .replace(/[ūû]/gi, "u")
    .replace(/[āâ]/gi, "a")
    .replace(/[ēê]/gi, "e")
    .replace(/[īî]/gi, "i");
}

export type PrefectureNormalizeResult =
  | { ok: true; value: string; code: string }
  | { ok: false; error: string; candidates: readonly string[] };

/**
 * 47都道府県名を正規化する（日本語正式名・接尾辞省略・英語名・JISコード対応）。
 * Normalizes a Japanese prefecture input (full name, suffix-omitted, English, or JIS code).
 */
export function normalizePrefecture(input: string): PrefectureNormalizeResult {
  const cleaned = input.normalize("NFKC").trim();
  if (!cleaned) {
    return {
      ok: false,
      error: "都道府県が空です。 / Prefecture input is empty.",
      candidates: ALL_PREFECTURE_NAMES,
    };
  }

  const direct = PREF_BY_KEY.get(cleaned);
  if (direct) {
    return { ok: true, value: direct.nameJa, code: direct.code };
  }

  // Handle "JP-01".."JP-47" or English with suffix ("Ibaraki Prefecture", "Tokyo-to", "Osaka-fu", "Aichi-ken")
  const folded = foldMacrons(cleaned).toLowerCase();
  const jpCodeMatch = /^jp[-_]?(\d{1,2})$/.exec(folded);
  if (jpCodeMatch?.[1]) {
    const padded = jpCodeMatch[1].padStart(2, "0");
    const byJpCode = PREF_BY_KEY.get(padded);
    if (byJpCode) {
      return { ok: true, value: byJpCode.nameJa, code: byJpCode.code };
    }
  }

  const romajiNormalized = folded
    .replace(/\s+(?:prefecture|metropolis)$/i, "")
    .replace(/[-\s]+(ken|to|fu)$/i, "")
    .replace(/(?:ken|to|fu)$/i, (suffix, offset, full) => {
      // Avoid stripping "-to" from "Kyoto" or "-fu" if whole word; only strip if base matches
      const stem = full.slice(0, offset);
      return PREF_BY_KEY.has(stem) ? "" : suffix;
    })
    .trim();

  const byRomaji = PREF_BY_KEY.get(romajiNormalized);
  if (byRomaji) {
    return { ok: true, value: byRomaji.nameJa, code: byRomaji.code };
  }

  return {
    ok: false,
    error: `都道府県「${cleaned}」を特定できません。47都道府県名（例: 茨城県, 東京都, 鹿児島県）、英語名（Ibaraki, Tokyo）、またはJISコード（01〜47）を指定してください。 / Unrecognized prefecture: "${cleaned}".`,
    candidates: ALL_PREFECTURE_NAMES,
  };
}

const INDUSTRY_ALIASES: ReadonlyArray<readonly [string, readonly string[]]> = [
  [
    "介護",
    ["介護福祉", "介護職", "介護業", "nursing care", "care", "caregiving", "kaigo", "elderly care"],
  ],
  [
    "ビルクリーニング",
    ["ビルクリ", "清掃", "ビル清掃", "ビルメンテナンス", "building cleaning", "cleaning"],
  ],
  [
    "工業製品製造業",
    [
      "素形材",
      "産業機械",
      "電気電子",
      "製造",
      "製造業",
      "工業",
      "工業製品製造",
      "manufacturing",
      "industrial manufacturing",
      "industrial products",
    ],
  ],
  ["建設", ["建設業", "建築", "土木", "construction"]],
  ["造船・舶用工業", ["造船", "造船業", "舶用", "船舶", "shipbuilding", "marine"]],
  [
    "自動車整備",
    ["整備", "自動車整備業", "auto maintenance", "automobile maintenance", "car maintenance"],
  ],
  ["航空", ["空港", "航空業", "aviation", "airport"]],
  ["宿泊", ["宿泊業", "ホテル", "旅館", "accommodation", "hotel", "hospitality"]],
  ["農業", ["農林", "agri", "agriculture", "farming"]],
  ["漁業", ["水産", "水産業", "養殖", "fishery", "fisheries", "fishing"]],
  [
    "飲食料品製造業",
    [
      "飲食料品",
      "飲食料品製造",
      "食品",
      "食品製造",
      "食品製造業",
      "food manufacturing",
      "food and beverage",
      "food & beverage",
    ],
  ],
  ["外食業", ["外食", "飲食", "飲食業", "レストラン", "food service", "restaurant", "dining"]],
  [
    "自動車運送業",
    [
      "自動車運送",
      "運送",
      "運送業",
      "運輸",
      "トラック",
      "バス",
      "タクシー",
      "transport",
      "transportation",
      "trucking",
      "automobile transportation",
    ],
  ],
  ["鉄道", ["鉄道業", "railway", "rail"]],
  ["林業", ["森林", "林産業", "forestry"]],
  ["木材産業", ["木材", "製材", "wood", "wood industry", "timber", "lumber"]],
  ["物流倉庫", ["物流", "倉庫", "logistics", "warehousing", "warehouse"]],
  ["リネンサプライ", ["リネン", "linen", "linen supply", "laundry"]],
  [
    "資源循環",
    ["リサイクル", "廃棄物", "resource circulation", "recycling", "waste management"],
  ],
];

const INDUSTRY_BY_EXACT_KEY = new Map<string, SswIndustry>();
for (const ind of SSW_INDUSTRIES) {
  INDUSTRY_BY_EXACT_KEY.set(ind.nameJa, ind);
  INDUSTRY_BY_EXACT_KEY.set(ind.nameJa.toLowerCase(), ind);
  INDUSTRY_BY_EXACT_KEY.set(ind.nameEn.toLowerCase(), ind);
  INDUSTRY_BY_EXACT_KEY.set(ind.nameBahasa.toLowerCase(), ind);
  INDUSTRY_BY_EXACT_KEY.set(ind.estatCode, ind);
  if (ind.previousNameJa) {
    INDUSTRY_BY_EXACT_KEY.set(ind.previousNameJa, ind);
  }
}

const INDUSTRY_BY_ALIAS = new Map<string, SswIndustry>();
for (const [canonicalJa, aliases] of INDUSTRY_ALIASES) {
  const ind = SSW_INDUSTRIES.find((i) => i.nameJa === canonicalJa);
  if (!ind) continue;
  for (const alias of aliases) {
    INDUSTRY_BY_ALIAS.set(alias.toLowerCase(), ind);
  }
}

export type IndustryNormalizeResult =
  | { ok: true; value: string; industry: SswIndustry }
  | { ok: false; error: string; candidates: readonly string[] };

/**
 * 特定技能19分野名を正規化する（日本語・英語・インドネシア語・旧名称・略称対応）。
 * Normalizes an SSW industry input across canonical JA/EN/ID names, previous names, and aliases.
 */
export function normalizeIndustry(input: string): IndustryNormalizeResult {
  const cleaned = input.normalize("NFKC").trim();
  if (!cleaned) {
    return {
      ok: false,
      error: "対象分野が空です。 / Industry input is empty.",
      candidates: SSW_INDUSTRY_NAMES,
    };
  }

  const lower = cleaned.toLowerCase();
  const exact = INDUSTRY_BY_EXACT_KEY.get(cleaned) ?? INDUSTRY_BY_EXACT_KEY.get(lower);
  if (exact) {
    return { ok: true, value: exact.nameJa, industry: exact };
  }

  const aliased = INDUSTRY_BY_ALIAS.get(lower);
  if (aliased) {
    return { ok: true, value: aliased.nameJa, industry: aliased };
  }

  // Strip common Japanese/English wrappers like "特定技能1号 農業", "農業分野", "SSW Agriculture"
  const unwrapped = cleaned
    .replace(/^(?:特定技能\s*(?:1号|2号)?|ssw\s*(?:1|2|i{1,2})?)[\s:：・\-()（）]*/i, "")
    .replace(/^[(（]\s*|\s*[)）]$/g, "")
    .replace(/分野$/u, "")
    .trim();
  if (unwrapped && unwrapped !== cleaned) {
    const unwrappedLower = unwrapped.toLowerCase();
    const byUnwrapped =
      INDUSTRY_BY_EXACT_KEY.get(unwrapped) ??
      INDUSTRY_BY_EXACT_KEY.get(unwrappedLower) ??
      INDUSTRY_BY_ALIAS.get(unwrappedLower);
    if (byUnwrapped) {
      return { ok: true, value: byUnwrapped.nameJa, industry: byUnwrapped };
    }
  }

  return {
    ok: false,
    error: `分野「${cleaned}」を特定できません。特定技能19分野（例: 農業, 介護, 建設, 飲食料品製造業, 外食業）または英語名を指定してください。 / Unrecognized SSW industry: "${cleaned}".`,
    candidates: SSW_INDUSTRY_NAMES,
  };
}

/**
 * 特定技能19分野 → 日本標準産業分類（JSIC）大分類マッピング（data/wage-by-industry-foreign.csv 準拠）。
 */
export const SSW_TO_JSIC_WAGE_CATEGORY: Readonly<Record<string, string>> = {
  介護: "医療，福祉",
  建設: "建設業",
  飲食料品製造業: "製造業",
  工業製品製造業: "製造業",
  "造船・舶用工業": "製造業",
  木材産業: "製造業",
  外食業: "宿泊業，飲食サービス業",
  宿泊: "宿泊業，飲食サービス業",
  ビルクリーニング: "サービス業（他に分類されないもの）",
  自動車整備: "サービス業（他に分類されないもの）",
  リネンサプライ: "サービス業（他に分類されないもの）",
  資源循環: "サービス業（他に分類されないもの）",
};

export const SSW_NATIONAL_BENCHMARK_SECTORS: ReadonlySet<string> = new Set([
  "農業",
  "漁業",
  "林業",
  "航空",
  "自動車運送業",
  "鉄道",
  "物流倉庫",
]);

export const JSIC_FOREIGN_WAGE_CATEGORIES: readonly string[] = [
  "建設業",
  "製造業",
  "学術研究，専門・技術サービス業",
  "宿泊業，飲食サービス業",
  "教育，学習支援業",
  "医療，福祉",
  "生活関連サービス業，娯楽業",
  "複合サービス事業",
  "サービス業（他に分類されないもの）",
];

export type WageIndustryMapping =
  | { type: "jsic"; jsicCategory: string; sswIndustry?: string }
  | { type: "ssw_benchmark"; sswIndustry: string }
  | { type: "all_industries"; jsicCategory: "産業計" }
  | { type: "unknown"; raw: string };

/**
 * 賃金統計ツール向けの産業入力を JSIC 大分類または SSW 全国ベンチマーク区分へ解決する。
 */
export function resolveWageIndustryMapping(input: string): WageIndustryMapping {
  const cleaned = input.normalize("NFKC").trim();
  if (!cleaned) {
    return { type: "unknown", raw: cleaned };
  }

  if (cleaned === "産業計" || cleaned.toLowerCase() === "all" || cleaned.toLowerCase() === "all industries") {
    return { type: "all_industries", jsicCategory: "産業計" };
  }

  // Prefer SSW 19-industry normalization first for specific SSW fields (e.g. 農業, 介護, 外食業, 飲食料品製造業)
  const sswResult = normalizeIndustry(cleaned);
  if (sswResult.ok) {
    const mappedJsic = SSW_TO_JSIC_WAGE_CATEGORY[sswResult.value];
    if (mappedJsic) {
      return { type: "jsic", jsicCategory: mappedJsic, sswIndustry: sswResult.value };
    }
    if (SSW_NATIONAL_BENCHMARK_SECTORS.has(sswResult.value)) {
      return { type: "ssw_benchmark", sswIndustry: sswResult.value };
    }
  }

  // Direct JSIC major category or partial JSIC match (e.g., "医療，福祉", "教育，学習支援業", "生活関連")
  const exactJsic = JSIC_FOREIGN_WAGE_CATEGORIES.find((cat) => cat === cleaned);
  if (exactJsic) {
    return { type: "jsic", jsicCategory: exactJsic };
  }
  const partialJsic =
    JSIC_FOREIGN_WAGE_CATEGORIES.find((cat) => cat.startsWith(cleaned)) ??
    JSIC_FOREIGN_WAGE_CATEGORIES.find((cat) => cat.includes(cleaned));
  if (partialJsic) {
    return { type: "jsic", jsicCategory: partialJsic };
  }

  return { type: "unknown", raw: cleaned };
}
