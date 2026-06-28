import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { DataFetcher, LaborStats, SupportOrgStats } from "../core/index.js";
import type { SswStatsRow } from "../types/intel.js";
import { HistoricalSswCsvFetcher } from "./historical-ssw-csv-fetcher.js";

/**
 * バンドル CSV からデータを読み込む DataFetcher 実装（MVP 用）。
 * DataFetcher implementation that reads from bundled CSV files (for MVP).
 * Implementasi DataFetcher yang membaca dari file CSV yang dibundel (untuk MVP).
 */
export class CsvDataFetcher implements DataFetcher {
  private readonly sswRows: SswStatsRow[];
  private readonly historicalFetcher: HistoricalSswCsvFetcher | null;

  constructor(csvPath?: string | undefined) {
    const path = csvPath ?? resolve(import.meta.dirname, "../../data/ssw-stats-2026-03.csv");
    const content = readFileSync(path, "utf-8");
    this.sswRows = parseSswCsv(content);
    // 過年度時系列 CSV をベストエフォートで読み込む（無くても snapshot は動作）。
    // Best-effort load of the multi-year historical CSV (snapshot-only mode still works).
    // Muat CSV historis multi-tahun secara best-effort (mode snapshot tetap bekerja).
    try {
      this.historicalFetcher = new HistoricalSswCsvFetcher();
    } catch {
      this.historicalFetcher = null;
    }
  }

  async fetchSswStats(params: {
    industry: string;
    prefecture?: string | undefined;
  }): Promise<SswStatsRow[]> {
    return this.sswRows.filter((row) => {
      if (row.industry !== params.industry) return false;
      if (params.prefecture && row.prefecture !== params.prefecture) return false;
      return true;
    });
  }

  /**
   * 過年度 SSW 在留者統計の時系列データを返す（バンドル CSV 経由）。
   * Returns multi-year SSW resident time series from the bundled historical CSV.
   * Mengembalikan deret waktu penduduk SSW multi-tahun dari CSV historis bundel.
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
    const prefectures = params.prefecture
      ? this.sswRows.filter((r) => r.prefecture === params.prefecture)
      : this.sswRows;

    const seen = new Set<string>();
    const results: LaborStats[] = [];
    for (const row of prefectures) {
      if (seen.has(row.prefecture)) continue;
      seen.add(row.prefecture);
      // NOTE: これらは固定辞書ベースの推計値。Phase B 以降で実 fetcher に置換予定。
      // NOTE: These are fixed-dictionary estimates. To be replaced by real fetchers in Phase B+.
      // NOTE: Ini adalah estimasi berbasis kamus tetap. Akan diganti oleh fetcher nyata di Phase B+.
      results.push({
        prefecture: row.prefecture,
        totalWorkers: estimateTotalWorkers(row.prefecture),
        agriculturalWorkers: estimateAgricultureWorkers(row.prefecture),
        ageOver60Rate: estimateAgingRate(row.prefecture),
      });
    }
    return results;
  }

  async fetchSupportOrgStats(params: {
    prefecture?: string | undefined;
  }): Promise<SupportOrgStats[]> {
    const prefectures = params.prefecture
      ? this.sswRows.filter((r) => r.prefecture === params.prefecture)
      : this.sswRows;

    const seen = new Set<string>();
    const results: SupportOrgStats[] = [];
    for (const row of prefectures) {
      if (seen.has(row.prefecture)) continue;
      seen.add(row.prefecture);
      const orgCount = estimateSupportOrgs(row.prefecture);
      const population = estimatePopulation(row.prefecture);
      results.push({
        prefecture: row.prefecture,
        registeredOrgCount: orgCount,
        populationPerOrg: orgCount > 0 ? Math.round(population / orgCount) : population,
      });
    }
    return results;
  }
}

function parseSswCsv(content: string): SswStatsRow[] {
  const lines = content.trim().split("\n");
  const rows: SswStatsRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const parts = line.split(",");
    if (parts.length >= 4) {
      rows.push({
        prefecture: parts[0]?.trim() ?? "",
        industry: parts[1]?.trim() ?? "",
        count: Number.parseInt(parts[2]?.trim() ?? "0", 10) || 0,
        asOf: parts[3]?.trim() ?? "",
      });
    }
  }
  return rows;
}

function estimateTotalWorkers(prefecture: string): number {
  const estimates: Record<string, number> = {
    北海道: 250000,
    茨城県: 120000,
    千葉県: 100000,
    群馬県: 80000,
    長野県: 90000,
    熊本県: 95000,
    宮崎県: 60000,
    鹿児島県: 70000,
  };
  return estimates[prefecture] ?? 50000;
}

function estimateAgricultureWorkers(prefecture: string): number {
  const estimates: Record<string, number> = {
    北海道: 80000,
    茨城県: 40000,
    千葉県: 35000,
    群馬県: 25000,
    長野県: 30000,
    熊本県: 35000,
    宮崎県: 25000,
    鹿児島県: 28000,
  };
  return estimates[prefecture] ?? 15000;
}

function estimateAgingRate(prefecture: string): number {
  const highAging = ["秋田県", "高知県", "鹿児島県", "宮崎県", "青森県", "岩手県", "山形県"];
  if (highAging.includes(prefecture)) return 0.55;
  const medAging = ["北海道", "長野県", "熊本県", "大分県", "佐賀県"];
  if (medAging.includes(prefecture)) return 0.45;
  return 0.35;
}

function estimateSupportOrgs(prefecture: string): number {
  const high = ["東京都", "大阪府", "愛知県", "神奈川県"];
  if (high.includes(prefecture)) return 80;
  const med = ["北海道", "千葉県", "茨城県", "福岡県"];
  if (med.includes(prefecture)) return 25;
  return 8;
}

function estimatePopulation(prefecture: string): number {
  const pops: Record<string, number> = {
    東京都: 14000000,
    大阪府: 8800000,
    神奈川県: 9200000,
    愛知県: 7500000,
    北海道: 5200000,
    福岡県: 5100000,
    鹿児島県: 1560000,
    宮崎県: 1050000,
  };
  return pops[prefecture] ?? 2000000;
}
