/**
 * 都道府県別最低賃金の bundled CSV を読み込む fetcher。
 * Fetcher that loads bundled CSV for minimum wage by prefecture (MHLW 令和8年度 / FY2026).
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { freshnessTracker } from "../freshness-tracker.js";

/**
 * 最低賃金の行データ。
 * Minimum wage row data.
 */
export interface MinimumWageRow {
  prefecture: string;
  minimumWageYen: number;
  effectiveFrom: string;
  fiscalYear: number;
}

const CSV_RELATIVE_PATH = "../../data/minimum-wage-by-prefecture.csv";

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
      const parsedFy = cells[3] ? Number.parseInt(cells[3], 10) : Number.NaN;
      const inferredFy = effectiveFrom.startsWith("2026") ? 2026 : Number.parseInt(effectiveFrom.slice(0, 4), 10) || 2026;
      const fiscalYear = Number.isNaN(parsedFy) ? inferredFy : parsedFy;
      if (!prefecture || Number.isNaN(minimumWageYen)) continue;
      this.rows.push({ prefecture, minimumWageYen, effectiveFrom, fiscalYear });
    }

    if (this.rows.length === 0) {
      throw new Error(
        "最低賃金 CSV が空です。 / Minimum wage CSV is empty. / CSV upah minimum kosong.",
      );
    }
    freshnessTracker.recordFetch("mhlwMinimumWage");
  }

  getByPrefecture(prefecture?: string): MinimumWageRow[] {
    freshnessTracker.recordFetch("mhlwMinimumWage");
    if (!prefecture) return [...this.rows];
    return this.rows.filter((r) => r.prefecture === prefecture);
  }

  toMap(): Map<string, MinimumWageRow> {
    freshnessTracker.recordFetch("mhlwMinimumWage");
    return new Map(this.rows.map((r) => [r.prefecture, r]));
  }

  get rowCount(): number {
    return this.rows.length;
  }
}
