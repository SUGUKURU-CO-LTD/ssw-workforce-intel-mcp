import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { DataFetcher, LaborStats, SupportOrgStats } from "../core/index.js";
import { freshnessTracker } from "../freshness-tracker.js";
import type { SswStatsRow } from "../types/intel.js";
import { HistoricalSswCsvFetcher } from "./historical-ssw-csv-fetcher.js";

interface AgriCensusPrefEntry {
  prefecture: string;
  prefCode: string;
  coreAgriWorkers2025: number;
  coreAgriWorkers2020: number;
  averageAgeCoreAgri: number;
  age65PlusRate: number;
  age60PlusRate: number;
  managementEntities2025: number;
  hiredAgriWorkers2025: number;
}

interface AgriCensusDataset {
  prefectures: AgriCensusPrefEntry[];
}

interface PrefecturePopulationEntry {
  prefecture: string;
  prefCode: string;
  population: number;
}

interface PrefecturePopulationDataset {
  prefectures: PrefecturePopulationEntry[];
}

interface SupportOrgLatestDataset {
  prefectureCounts?: Record<string, number>;
  rows?: Array<{ prefecture: string; isActive?: boolean }>;
}

const LABOR_PARTICIPATION_RATIO = 0.52;

/**
 * バンドル CSV / 公式統計 JSON からデータを読み込む DataFetcher 実装。
 * DataFetcher implementation backed by official 2026 bundled CSV & JSON datasets
 * (ISA 2026-06-30 SSW stats, MAFF 2025 Census of Agriculture, 2025 Census populations, ISA support orgs).
 */
export class CsvDataFetcher implements DataFetcher {
  private readonly sswRows: SswStatsRow[];
  private readonly historicalFetcher: HistoricalSswCsvFetcher | null;
  private readonly agriCensusByPref: Map<string, AgriCensusPrefEntry>;
  private readonly populationByPref: Map<string, number>;
  private readonly supportOrgCountByPref: Map<string, number>;

  constructor(csvPath?: string | undefined) {
    const path = csvPath ?? resolve(import.meta.dirname, "../../data/ssw-stats-2026-06.csv");
    const content = readFileSync(path, "utf-8");
    this.sswRows = parseSswCsv(content);

    try {
      this.historicalFetcher = new HistoricalSswCsvFetcher();
    } catch {
      this.historicalFetcher = null;
    }

    this.agriCensusByPref = loadAgriCensusMap();
    this.populationByPref = loadPopulationMap();
    this.supportOrgCountByPref = loadSupportOrgCountsMap();
  }

  async fetchSswStats(params: {
    industry?: string | undefined;
    prefecture?: string | undefined;
  }): Promise<SswStatsRow[]> {
    freshnessTracker.recordFetch("estatSsw");
    return this.sswRows.filter((row) => {
      if (params.industry && row.industry !== params.industry) return false;
      if (params.prefecture && row.prefecture !== params.prefecture) return false;
      return true;
    });
  }

  /**
   * 過年度 SSW 在留者統計の時系列データを返す（バンドル CSV 経由）。
   * Returns multi-year SSW resident time series from the bundled historical CSV.
   */
  async fetchSswStatsTimeSeries(params: {
    industry: string;
    prefecture?: string | undefined;
    fromYear: number;
    toYear: number;
  }): Promise<SswStatsRow[]> {
    if (!this.historicalFetcher) return [];
    return this.historicalFetcher.fetchSswStatsTimeSeries(params);
  }

  async fetchLaborStats(params: {
    industry: string;
    prefecture?: string | undefined;
  }): Promise<LaborStats[]> {
    freshnessTracker.recordFetch("agriCensus2025");
    const targetPrefs = params.prefecture
      ? [params.prefecture].filter(
          (p) => this.agriCensusByPref.has(p) || this.sswRows.some((r) => r.prefecture === p),
        )
      : Array.from(new Set(this.sswRows.map((r) => r.prefecture)));

    const results: LaborStats[] = [];
    for (const prefecture of targetPrefs) {
      const census = this.agriCensusByPref.get(prefecture);
      const population = this.populationByPref.get(prefecture) ?? 1_500_000;
      const estimatedTotalWorkers = Math.round(population * LABOR_PARTICIPATION_RATIO);

      results.push({
        prefecture,
        totalWorkers: estimatedTotalWorkers,
        agriculturalWorkers: census?.coreAgriWorkers2025 ?? 15_000,
        ageOver60Rate: census?.age60PlusRate ?? 0.69,
      });
    }
    return results;
  }

  async fetchSupportOrgStats(params: {
    prefecture?: string | undefined;
  }): Promise<SupportOrgStats[]> {
    freshnessTracker.recordFetch("supportOrgRegistry");
    const targetPrefs = params.prefecture
      ? [params.prefecture].filter(
          (p) => this.supportOrgCountByPref.has(p) || this.sswRows.some((r) => r.prefecture === p),
        )
      : Array.from(new Set(this.sswRows.map((r) => r.prefecture)));

    const results: SupportOrgStats[] = [];
    for (const prefecture of targetPrefs) {
      const orgCount = this.supportOrgCountByPref.get(prefecture) ?? 0;
      const population = this.populationByPref.get(prefecture) ?? 1_500_000;
      results.push({
        prefecture,
        registeredOrgCount: orgCount,
        populationPerOrg: orgCount > 0 ? Math.round(population / orgCount) : population,
      });
    }
    return results;
  }
}

function parseSswCsv(content: string): SswStatsRow[] {
  const lines = content.split(/\r?\n/);
  const rows: SswStatsRow[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.toLowerCase().startsWith("prefecture,")) continue;
    const parts = line.split(",");
    if (parts.length >= 4) {
      const prefecture = parts[0]?.trim() ?? "";
      const industry = parts[1]?.trim() ?? "";
      const count = Number.parseInt((parts[2]?.trim() ?? "0").replace(/,/g, ""), 10) || 0;
      const asOf = parts[3]?.trim() ?? "";
      if (!prefecture || !industry) continue;
      rows.push({ prefecture, industry, count, asOf });
    }
  }
  return rows;
}

function loadAgriCensusMap(): Map<string, AgriCensusPrefEntry> {
  const map = new Map<string, AgriCensusPrefEntry>();
  try {
    const raw = readFileSync(resolve(import.meta.dirname, "../../data/agri-census-2025.json"), "utf-8");
    const data = JSON.parse(raw) as AgriCensusDataset;
    for (const entry of data.prefectures ?? []) {
      map.set(entry.prefecture, entry);
    }
  } catch {
    // Graceful fallback if census JSON absent
  }
  return map;
}

function loadPopulationMap(): Map<string, number> {
  const map = new Map<string, number>();
  try {
    const raw = readFileSync(
      resolve(import.meta.dirname, "../../data/prefecture-populations.json"),
      "utf-8",
    );
    const data = JSON.parse(raw) as PrefecturePopulationDataset;
    for (const entry of data.prefectures ?? []) {
      map.set(entry.prefecture, entry.population);
    }
  } catch {
    // Graceful fallback if population JSON absent
  }
  return map;
}

function loadSupportOrgCountsMap(): Map<string, number> {
  const map = new Map<string, number>();
  try {
    const raw = readFileSync(
      resolve(import.meta.dirname, "../data/support-orgs/latest.json"),
      "utf-8",
    );
    const data = JSON.parse(raw) as SupportOrgLatestDataset;
    if (data.prefectureCounts) {
      for (const [pref, count] of Object.entries(data.prefectureCounts)) {
        map.set(pref, count);
      }
      return map;
    }
    for (const row of data.rows ?? []) {
      if (row.isActive === false) continue;
      map.set(row.prefecture, (map.get(row.prefecture) ?? 0) + 1);
    }
  } catch {
    // Graceful fallback if support orgs JSON absent
  }
  return map;
}
