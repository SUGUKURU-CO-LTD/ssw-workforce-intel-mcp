/**
 * 産業別生産高・規模統計 Fetcher（手動ソース + e-Stat）。
 * 農業産出額、製造品出荷額等を取得する。初期実装は JSON ファイルから読み込む。
 *
 * Production/Scale Statistics Fetcher (manual source + e-Stat).
 * Fetches agricultural output, manufacturing shipments, etc. Initial implementation loads from JSON.
 *
 * Fetcher Statistik Produksi/Skala (sumber manual + e-Stat).
 * Mengambil output pertanian, pengiriman manufaktur, dll. Implementasi awal memuat dari JSON.
 */

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { ProductionStatsFetcher } from "../core/index.js";
import type {
  ProductionStatsRow,
  ProductionStatsSnapshot,
} from "../types/intel-datasets.js";

const SOURCE_ID = "maff-agriculture-output";
const DEFAULT_DATA_DIR = resolve(import.meta.dirname ?? ".", "../../data/production-stats");

export class ManualProductionStatsFetcher implements ProductionStatsFetcher {
  private readonly dataDir: string;

  constructor(config?: { dataDir?: string }) {
    this.dataDir = config?.dataDir ?? DEFAULT_DATA_DIR;
  }

  async fetch(params: {
    industry?: string;
    prefecture?: string;
    year?: number;
  }): Promise<ProductionStatsSnapshot> {
    const now = new Date().toISOString();
    const today = now.slice(0, 10);

    try {
      const filePath = resolve(this.dataDir, "latest.json");
      const raw = await readFile(filePath, "utf-8");
      const data = JSON.parse(raw) as { rows: ProductionStatsRow[]; year?: number };

      let rows = data.rows;
      if (params.industry) {
        rows = rows.filter((r) => r.industry === params.industry);
      }
      if (params.prefecture) {
        rows = rows.filter((r) => r.prefecture === params.prefecture);
      }
      if (params.year) {
        rows = rows.filter((r) => r.year === params.year);
      }

      const year = params.year ?? data.year ?? new Date().getFullYear() - 1;

      return {
        metadata: {
          sourceId: SOURCE_ID,
          fetchedAt: now,
          periodStart: `${year}-01-01`,
          periodEnd: `${year}-12-31`,
          snapshotVersion: today,
          rowCount: rows.length,
        },
        rows,
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      }
      return {
        metadata: {
          sourceId: SOURCE_ID,
          fetchedAt: now,
          periodStart: today,
          periodEnd: today,
          snapshotVersion: `empty-${today}`,
          rowCount: 0,
        },
        rows: [],
      };
    }
  }
}
