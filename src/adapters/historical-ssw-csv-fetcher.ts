/**
 * HistoricalSswCsvFetcher — 過年度 SSW 在留者統計をバンドル CSV から提供する fetcher。
 * HistoricalSswCsvFetcher — Provides multi-year SSW resident stats from a bundled CSV.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { freshnessTracker } from "../freshness-tracker.js";
import type { SswStatsRow } from "../types/intel.js";

const DEFAULT_CSV_PATH_FROM_DIRNAME = "../../data/ssw-stats-historical.csv";

export interface HistoricalSswCsvFetcherConfig {
  /** カスタム CSV パス（省略時はバンドル CSV）。/ Custom CSV path (defaults to bundled). */
  csvPath?: string | undefined;
}

interface HistoricalRow {
  year: number;
  industry: string;
  count: number;
  asOf: string;
  ssw2Count?: number | undefined;
}

function parseHistoricalCsv(content: string): HistoricalRow[] {
  const out: HistoricalRow[] = [];
  const lines = content.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.toLowerCase().startsWith("year,")) continue;
    const parts = line.split(",");
    if (parts.length < 4) continue;
    const yearStr = parts[0]?.trim() ?? "";
    const industry = parts[1]?.trim() ?? "";
    const countStr = parts[2]?.trim() ?? "";
    const asOf = parts[3]?.trim() ?? "";
    const ssw2Str = parts[4]?.trim();
    const year = Number.parseInt(yearStr, 10);
    const count = Number.parseInt(countStr.replace(/,/g, ""), 10);
    const ssw2Count = ssw2Str ? Number.parseInt(ssw2Str.replace(/,/g, ""), 10) : undefined;
    if (Number.isNaN(year) || Number.isNaN(count) || !industry) continue;
    out.push({
      year,
      industry,
      count,
      asOf,
      ...(ssw2Count !== undefined && !Number.isNaN(ssw2Count) ? { ssw2Count } : {}),
    });
  }
  return out;
}

/**
 * 過年度 SSW 在留者数を CSV から提供する fetcher。
 * Fetcher serving multi-year SSW resident counts from CSV (2020 through 2026-06-30).
 */
export class HistoricalSswCsvFetcher {
  private readonly rows: HistoricalRow[];

  constructor(config: HistoricalSswCsvFetcherConfig = {}) {
    const path = config.csvPath ?? resolve(import.meta.dirname, DEFAULT_CSV_PATH_FROM_DIRNAME);
    const content = readFileSync(path, "utf-8");
    this.rows = parseHistoricalCsv(content);
  }

  listIndustries(): string[] {
    return Array.from(new Set(this.rows.map((r) => r.industry))).sort();
  }

  yearRange(): { min: number; max: number } | null {
    if (this.rows.length === 0) return null;
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (const r of this.rows) {
      if (r.year < min) min = r.year;
      if (r.year > max) max = r.year;
    }
    return { min, max };
  }

  /**
   * 指定年範囲・分野の時系列データを返す。バンドル CSV は全国合計のため
   * `prefecture` が指定された場合は空配列を返す（誤った合算を防ぐため）。
   */
  async fetchSswStatsTimeSeries(params: {
    industry: string;
    prefecture?: string | undefined;
    fromYear: number;
    toYear: number;
  }): Promise<SswStatsRow[]> {
    freshnessTracker.recordFetch("estatSsw");
    if (params.prefecture) return [];
    const { industry, fromYear, toYear } = params;
    return this.rows
      .filter((r) => r.industry === industry && r.year >= fromYear && r.year <= toYear)
      .map((r) => ({
        prefecture: "全国",
        industry: r.industry,
        count: r.count,
        asOf: r.asOf,
      }));
  }
}
