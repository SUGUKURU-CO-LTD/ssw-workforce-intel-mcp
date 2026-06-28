/**
 * HistoricalSswCsvFetcher — 過年度 SSW 在留者統計をバンドル CSV から提供する fetcher。
 * HistoricalSswCsvFetcher — Provides multi-year SSW resident stats from a bundled CSV.
 * HistoricalSswCsvFetcher — Menyediakan statistik penduduk SSW historis dari CSV yang dibundel.
 *
 * MOJ の e-Stat 表は半期ごとに別 statsDataId として発行されるため、現行 API では
 * 年次時系列を 1 回の呼び出しで取得できません。本 fetcher は MOJ「特定技能在留外国人数の公表」の
 * 過年度速報値を集計したバンドル CSV を読み込み、`fetchSswStatsTimeSeries` インターフェイスを
 * 通じて時系列データとして公開します。
 *
 * MOJ publishes e-Stat tables half-yearly with separate statsDataIds, so the live API cannot
 * return multi-year series in a single call. This fetcher loads a bundled CSV of historical
 * preliminary figures aggregated from MOJ press releases and exposes them via the
 * `fetchSswStatsTimeSeries` port.
 *
 * MOJ menerbitkan tabel e-Stat per semester dengan statsDataId terpisah, sehingga API langsung
 * tidak dapat mengembalikan deret waktu multi-tahun dalam satu panggilan. Fetcher ini memuat
 * CSV bundel angka pendahuluan historis dari rilis pers MOJ dan mengeksposnya melalui port
 * `fetchSswStatsTimeSeries`.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { SswStatsRow } from "../types/intel.js";

const DEFAULT_CSV_PATH_FROM_DIRNAME = "../../data/ssw-stats-historical.csv";

export interface HistoricalSswCsvFetcherConfig {
  /** カスタム CSV パス（省略時はバンドル CSV）。/ Custom CSV path (defaults to bundled). */
  csvPath?: string | undefined;
}

/**
 * 1 行を表す内部表現。
 * Internal row representation.
 * Representasi baris internal.
 */
interface HistoricalRow {
  year: number;
  industry: string;
  count: number;
  asOf: string;
}

/**
 * CSV のコメント行（# 始まり）と空行を除去して年次行をパースする。
 * Parse the CSV, skipping comment lines (`#`) and blanks.
 * Mem-parse CSV, melewati baris komentar (`#`) dan kosong.
 */
function parseHistoricalCsv(content: string): HistoricalRow[] {
  const out: HistoricalRow[] = [];
  const lines = content.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#")) continue;
    // ヘッダ行をスキップ / Skip header / Lewati header
    if (line.toLowerCase().startsWith("year,")) continue;
    const parts = line.split(",");
    if (parts.length < 4) continue;
    const yearStr = parts[0]?.trim() ?? "";
    const industry = parts[1]?.trim() ?? "";
    const countStr = parts[2]?.trim() ?? "";
    const asOf = parts[3]?.trim() ?? "";
    const year = Number.parseInt(yearStr, 10);
    const count = Number.parseInt(countStr.replace(/,/g, ""), 10);
    if (Number.isNaN(year) || Number.isNaN(count) || !industry) continue;
    out.push({ year, industry, count, asOf });
  }
  return out;
}

/**
 * 過年度 SSW 在留者数を CSV から提供する fetcher。
 * Fetcher serving multi-year SSW resident counts from CSV.
 * Fetcher yang menyajikan jumlah penduduk SSW multi-tahun dari CSV.
 */
export class HistoricalSswCsvFetcher {
  private readonly rows: HistoricalRow[];

  constructor(config: HistoricalSswCsvFetcherConfig = {}) {
    const path = config.csvPath ?? resolve(import.meta.dirname, DEFAULT_CSV_PATH_FROM_DIRNAME);
    const content = readFileSync(path, "utf-8");
    this.rows = parseHistoricalCsv(content);
  }

  /**
   * 利用可能な分野コードの一覧（重複排除）。診断用。
   * List of available industries (deduped). For diagnostics.
   * Daftar industri yang tersedia (tanpa duplikat). Untuk diagnostik.
   */
  listIndustries(): string[] {
    return Array.from(new Set(this.rows.map((r) => r.industry))).sort();
  }

  /**
   * 利用可能な年の範囲。
   * Available year range.
   * Rentang tahun yang tersedia.
   */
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
   * Returns time series for the year range / industry. The bundled CSV stores
   * nationwide totals only, so when a prefecture is specified an empty array is returned
   * to avoid misleading aggregation.
   * Mengembalikan deret waktu untuk rentang tahun/industri. CSV bundel hanya menyimpan
   * total nasional, jadi jika prefektur ditentukan, array kosong dikembalikan untuk
   * menghindari agregasi yang menyesatkan.
   */
  async fetchSswStatsTimeSeries(params: {
    industry: string;
    prefecture?: string | undefined;
    fromYear: number;
    toYear: number;
  }): Promise<SswStatsRow[]> {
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
