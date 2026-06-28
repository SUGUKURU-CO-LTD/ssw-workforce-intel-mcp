/**
 * 都道府県別最低賃金の bundled CSV を読み込む fetcher。
 * Fetcher that loads bundled CSV for minimum wage by prefecture.
 * Fetcher yang memuat CSV bundel upah minimum per prefektur.
 *
 * 厚生労働省「地域別最低賃金の全国一覧」を CSV 化したものを読み込む。
 * Loads CSV derived from MHLW "Regional Minimum Wages — National List".
 * Memuat CSV dari MHLW "Upah Minimum Regional — Daftar Nasional".
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * 最低賃金の行データ。
 * Minimum wage row data.
 * Data baris upah minimum.
 */
export interface MinimumWageRow {
  prefecture: string;
  minimumWageYen: number;
  effectiveFrom: string;
}

const CSV_RELATIVE_PATH = "../../data/minimum-wage-by-prefecture.csv";

/**
 * CSV のコメント行・空行・ヘッダー行を除去してセル配列を返す。
 * Drop comment/blank/header lines and return cell arrays.
 * Buang baris komentar/kosong/header dan kembalikan array sel.
 */
function parseCsvLines(content: string, headerPrefix: string): string[][] {
  const rows: string[][] = [];
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.toLowerCase().startsWith(headerPrefix.toLowerCase())) continue;
    rows.push(line.split(",").map((c) => c.trim()));
  }
  return rows;
}

/**
 * 都道府県別最低賃金の bundled CSV を読み込む fetcher。
 * Bundled CSV fetcher for minimum wage by prefecture.
 * Fetcher CSV bundel upah minimum per prefektur.
 */
export class MinimumWageBundledCsvFetcher {
  private readonly rows: MinimumWageRow[];

  constructor(config: { dataDir?: string | undefined } = {}) {
    const baseDir = config.dataDir ?? import.meta.dirname;
    const filePath = resolve(baseDir, CSV_RELATIVE_PATH);
    const content = readFileSync(filePath, "utf-8");
    const lines = parseCsvLines(content, "prefecture,");
    this.rows = [];

    for (const cells of lines) {
      if (cells.length < 3) continue;
      const prefecture = cells[0] ?? "";
      const minimumWageYen = Number.parseInt(cells[1] ?? "", 10);
      const effectiveFrom = cells[2] ?? "";
      if (!prefecture || Number.isNaN(minimumWageYen)) continue;
      this.rows.push({ prefecture, minimumWageYen, effectiveFrom });
    }

    if (this.rows.length === 0) {
      throw new Error(
        "最低賃金 CSV が空です。 / Minimum wage CSV is empty. / CSV upah minimum kosong.",
      );
    }
  }

  /**
   * 都道府県名で最低賃金を検索する。省略時は全件返す。
   * Look up minimum wage by prefecture. Returns all rows when omitted.
   * Mencari upah minimum per prefektur. Mengembalikan semua baris jika dihilangkan.
   */
  getByPrefecture(prefecture?: string): MinimumWageRow[] {
    if (!prefecture) return [...this.rows];
    return this.rows.filter((r) => r.prefecture === prefecture);
  }

  /**
   * 全47都道府県のマップを返す。
   * Return a map of all 47 prefectures.
   * Mengembalikan peta semua 47 prefektur.
   */
  toMap(): Map<string, MinimumWageRow> {
    return new Map(this.rows.map((r) => [r.prefecture, r]));
  }

  /**
   * 全行数を返す。
   * Return total row count.
   * Mengembalikan jumlah total baris.
   */
  get rowCount(): number {
    return this.rows.length;
  }
}
