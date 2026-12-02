import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export interface AgriCensusPrefectureRecord {
  prefecture: string;
  prefCode: string;
  coreAgriWorkers2025: number;
  coreAgriWorkers2020: number;
  coreAgriWorkersChangePct: number;
  averageAgeCoreAgri: number;
  averageAgeAllAgri?: number;
  age65PlusRate: number;
  age60PlusRate: number;
  managementEntities2025: number;
  corporateEntities2025?: number;
  hiredAgriWorkers2025: number;
}

export interface AgriCensusData {
  year: number;
  source: { name: string; url: string; publishedAt?: string };
  national: AgriCensusPrefectureRecord;
  byPrefecture: Map<string, AgriCensusPrefectureRecord>;
}

export interface PrefecturePopulationRecord {
  prefecture: string;
  prefCode: string;
  population: number;
}

export interface OfficialSubsidyCatalogItem {
  id: string;
  title: string;
  ministry: string;
  fiscalYear: string;
  status: string;
  maxAmount: string;
  eligibilitySummary: string;
  requirementsAndNotes: string;
  officialUrl: string;
  industries: string[];
}

const DATA_ROOT = resolve(import.meta.dirname ?? ".", "../../data");
let cachedCensus: AgriCensusData | null = null;
let cachedPopulations: Map<string, PrefecturePopulationRecord> | null = null;

/**
 * Loads MAFF 2025 Census of Agriculture & Forestry dataset (cached in-process).
 */
export function loadAgriCensus2025(): AgriCensusData | null {
  if (cachedCensus) return cachedCensus;
  try {
    const raw = readFileSync(resolve(DATA_ROOT, "agri-census-2025.json"), "utf-8");
    const parsed = JSON.parse(raw) as {
      year: number;
      source: { name: string; url: string; publishedAt?: string };
      national: AgriCensusPrefectureRecord;
      prefectures: AgriCensusPrefectureRecord[];
    };
    const byPrefecture = new Map<string, AgriCensusPrefectureRecord>();
    for (const p of parsed.prefectures ?? []) {
      byPrefecture.set(p.prefecture, p);
    }
    cachedCensus = {
      year: parsed.year ?? 2025,
      source: parsed.source,
      national: parsed.national,
      byPrefecture,
    };
    return cachedCensus;
  } catch {
    return null;
  }
}

/**
 * Loads 2025 Census 47-prefecture populations and JIS prefCodes (cached in-process).
 */
export function loadPrefecturePopulationMap(): Map<string, PrefecturePopulationRecord> {
  if (cachedPopulations) return cachedPopulations;
  const map = new Map<string, PrefecturePopulationRecord>();
  try {
    const raw = readFileSync(resolve(DATA_ROOT, "prefecture-populations.json"), "utf-8");
    const parsed = JSON.parse(raw) as { prefectures?: PrefecturePopulationRecord[] };
    for (const entry of parsed.prefectures ?? []) {
      map.set(entry.prefecture, entry);
    }
  } catch {
    // Graceful fallback
  }
  cachedPopulations = map;
  return map;
}

export const FY2026_SUBSIDY_DISCLAIMER =
  "【重要・法令遵守注記】補助金・助成金の個別申請代行は社会保険労務士法（厚労省雇用関係助成金）または行政書士法上の専管業務に該当する場合があります。本出力は令和8年度（FY2026）公募要領の概要参照情報であり、実際の申請前には必ず管轄労働局・農政局・各自治体の最新公募要領および社会保険労務士等の専門家にご確認ください。";

/**
 * Curated FY2026 (令和8年度) MHLW & MAFF official subsidy reference catalog.
 */
export const FY2026_OFFICIAL_SUBSIDY_CATALOG: readonly OfficialSubsidyCatalogItem[] = [
  {
    id: "maff-koyou-shunou-2026",
    title: "雇用就農資金（農林水産省）",
    ministry: "農林水産省（MAFF）",
    fiscalYear: "令和8年度（FY2026）",
    status: "公募スケジュール確認要（年複数回募集）",
    maxAmount: "年額60万円（最大4年間・通算240万円）",
    eligibilitySummary:
      "50歳未満の新規雇用就農者を雇用し、一定期間以上の研修・雇用継続を行う農業法人・農業者等",
    requirementsAndNotes:
      "採用時の年齢要件（原則50歳未満）および正社員雇用要件あり。特定技能外国人への適用可否は年度公募要領・都道府県農業会議の要件確認必須。",
    officialUrl: "https://www.maff.go.jp/j/new_farmer/n_syunou/roudou.html",
    industries: ["農業"],
  },
  {
    id: "mhlw-jinzai-kakuho-2026",
    title: "人材確保等支援助成金（厚生労働省）",
    ministry: "厚生労働省（MHLW）",
    fiscalYear: "令和8年度（FY2026）",
    status: "通年受付（計画届事前提出必須）",
    maxAmount: "コースにより57万円〜（外国人労働者就労環境整備助成コース等）",
    eligibilitySummary:
      "雇用管理改善・離職率低下、または外国人労働者特有の就労環境整備（母国語マニュアル・生活オリエンテーション等）を実施する事業主",
    requirementsAndNotes:
      "雇用管理整備計画の事前認定が必要。特定技能派遣元・派遣先のいずれが申請主体となるかは契約形態・要件要領を確認。",
    officialUrl: "https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/koyou_roudou/koyou/kyufukin/",
    industries: ["農業", "漁業", "飲食料品製造業", "外食業", "介護", "建設", "宿泊", "物流倉庫"],
  },
  {
    id: "mhlw-career-up-2026",
    title: "キャリアアップ助成金（正社員化コース・賃金規定等改定コース）",
    ministry: "厚生労働省（MHLW）",
    fiscalYear: "令和8年度（FY2026）",
    status: "通年受付（キャリアアップ計画事前届出必須）",
    maxAmount: "正社員化コース 1人あたり最大80万円（中小企業・要件加算時）/ 賃金規定改定等",
    eligibilitySummary:
      "有期雇用労働者等を正社員化、または基本給の賃金規定を3%以上増額改定した事業主",
    requirementsAndNotes:
      "キャリアアップ計画書の事前提出と就業規則整備が必須。派遣労働者の派遣先直接雇用化・無期雇用転換等にも活用余地あり。",
    officialUrl:
      "https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/koyou_roudou/part_haken/jigyounushi/career.html",
    industries: ["農業", "漁業", "飲食料品製造業", "外食業", "介護", "建設", "宿泊", "工業製品製造業"],
  },
  {
    id: "mhlw-tokukyu-2026",
    title: "特定求職者雇用開発助成金（令和8年4月〜要件改定反映）",
    ministry: "厚生労働省（MHLW）",
    fiscalYear: "令和8年度（FY2026）",
    status: "通年受付（令和8年4月改定適用）",
    maxAmount: "対象労働者区分により30万〜240万円（分割支給）",
    eligibilitySummary:
      "ハローワーク等の紹介により高年齢者・障害者等の就職困難者を継続雇用する事業主",
    requirementsAndNotes:
      "【令和8年4月〜改正注記】支給申請時の賃金台帳・出勤簿等の確認要件が厳格化。また「成長分野等人材確保・育成コース」はFY2025（令和7年度末）をもって新規受付終了のため、FY2026は代替コースまたは他助成金を確認のこと。",
    officialUrl: "https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/koyou_roudou/koyou/kyufukin/tokutei_konnan.html",
    industries: ["農業", "漁業", "飲食料品製造業", "外食業", "介護", "建設"],
  },
] as const;
