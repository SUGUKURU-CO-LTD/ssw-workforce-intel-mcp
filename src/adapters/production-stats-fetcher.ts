/**
 * 産業別生産高・規模統計 Fetcher（MAFF 令和6年確報 JSON + オプション e-Stat 00500201 動的取得）。
 * Production/Scale Statistics Fetcher (MAFF 2024 confirmed JSON + optional e-Stat 00500201 discovery).
 */

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { ProductionStatsFetcher } from "../core/index.js";
import { freshnessTracker } from "../freshness-tracker.js";
import type {
  DatasetMetadata,
  ProductionStatsRow,
  ProductionStatsSnapshot,
} from "../types/intel-datasets.js";
import { EStatClient, parseEStatNumericValue } from "../utils/estat-client.js";
import { ESTAT_PREF_CODE_MAP } from "./estat-ssw-fetcher.js";

const SOURCE_ID = "maff-agriculture-output";
const MAFF_PRODUCTION_STATS_CODE = "00500201";
const DEFAULT_DATA_DIR = resolve(import.meta.dirname ?? ".", "../../data/production-stats");

interface AdapterDatasetMetadata extends DatasetMetadata {
  isFallback?: boolean;
  isSynthetic?: boolean;
  fallbackReason?: string;
}

export class ManualProductionStatsFetcher implements ProductionStatsFetcher {
  private readonly dataDir: string;
  private readonly appId: string | undefined;
  private readonly fetchFn: typeof fetch | undefined;

  constructor(config?: { dataDir?: string; appId?: string; fetchFn?: typeof fetch }) {
    this.dataDir = config?.dataDir ?? DEFAULT_DATA_DIR;
    this.appId = config?.appId;
    this.fetchFn = config?.fetchFn;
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
      const data = JSON.parse(raw) as {
        rows: ProductionStatsRow[];
        year?: number;
        source?: { publishedAt?: string };
      };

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

      const year = params.year ?? data.year ?? 2024;
      freshnessTracker.recordFetch("maffProduction");

      const metadata: AdapterDatasetMetadata = {
        sourceId: SOURCE_ID,
        fetchedAt: now,
        periodStart: `${year}-01-01`,
        periodEnd: `${year}-12-31`,
        snapshotVersion: data.source?.publishedAt ?? today,
        rowCount: rows.length,
        isFallback: false,
        isSynthetic: false,
      };
      return { metadata, rows };
    } catch (err) {
      // Optional live e-Stat fallback when appId is configured
      if (this.appId) {
        try {
          const client = new EStatClient({ appId: this.appId, fetchFn: this.fetchFn });
          const list = await client.getStatsList({
            statsCode: MAFF_PRODUCTION_STATS_CODE,
            searchWord: "都道府県 農業産出額",
            limit: 10,
          });
          const table = list.tables[0];
          if (table) {
            const resp = await client.getStatsData(table.id);
            const values = resp.GET_STATS_DATA.STATISTICAL_DATA?.DATA_INF?.VALUE ?? [];
            const liveRows: ProductionStatsRow[] = [];
            for (const item of values) {
              const area = String(item["@area"] ?? "");
              const pref = ESTAT_PREF_CODE_MAP[area];
              const val = parseEStatNumericValue(item.$);
              if (!pref || val === null) continue;
              if (params.prefecture && pref !== params.prefecture) continue;
              liveRows.push({
                prefecture: pref,
                prefCode: area.slice(0, 2),
                industry: "農業",
                metricType: "agriculture_output",
                value: Math.round(val),
                unit: "百万円",
                year: params.year ?? 2024,
              });
            }
            if (liveRows.length > 0) {
              freshnessTracker.recordFetch("maffProduction");
              const metadata: AdapterDatasetMetadata = {
                sourceId: SOURCE_ID,
                fetchedAt: now,
                periodStart: `${params.year ?? 2024}-01-01`,
                periodEnd: `${params.year ?? 2024}-12-31`,
                snapshotVersion: today,
                rowCount: liveRows.length,
                isFallback: false,
                isSynthetic: false,
              };
              return { metadata, rows: liveRows };
            }
          }
        } catch {
          // Fall through to degraded empty snapshot
        }
      }

      const reason = err instanceof Error ? err.message : String(err);
      freshnessTracker.recordFetch("maffProductionFallback");
      const metadata: AdapterDatasetMetadata = {
        sourceId: SOURCE_ID,
        fetchedAt: now,
        periodStart: today,
        periodEnd: today,
        snapshotVersion: `empty-${today}`,
        rowCount: 0,
        isFallback: true,
        isSynthetic: false,
        fallbackReason: reason,
      };
      return { metadata, rows: [] };
    }
  }
}
