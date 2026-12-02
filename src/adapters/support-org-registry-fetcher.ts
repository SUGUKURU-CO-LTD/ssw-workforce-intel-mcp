/**
 * 登録支援機関登録簿 Fetcher。
 * 入管庁公開の公式登録簿 Excel（令和8年11月26日現在・全47都道府県・11,900機関）から構築した JSON を読み込む。
 */

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { SupportOrgRegistryFetcher } from "../core/index.js";
import { freshnessTracker } from "../freshness-tracker.js";
import type {
  DatasetMetadata,
  SupportOrgRegistryRow,
  SupportOrgRegistrySnapshot,
} from "../types/intel-datasets.js";

const SOURCE_ID = "moj-support-org-registry";
const DEFAULT_DATA_DIR = resolve(import.meta.dirname ?? ".", "../data/support-orgs");

interface SupportOrgDatasetFile {
  rows: SupportOrgRegistryRow[];
  publishedAt?: string;
  prefectureCounts?: Record<string, number>;
}

interface AdapterDatasetMetadata extends DatasetMetadata {
  isFallback?: boolean;
  isSynthetic?: boolean;
  fallbackReason?: string;
}

export class SupportOrgRegistryFetcherImpl implements SupportOrgRegistryFetcher {
  private readonly dataDir: string;
  private cachedDataset: SupportOrgDatasetFile | null = null;

  constructor(config?: { dataDir?: string }) {
    this.dataDir = config?.dataDir ?? DEFAULT_DATA_DIR;
  }

  private async loadDataset(): Promise<SupportOrgDatasetFile> {
    if (this.cachedDataset) return this.cachedDataset;
    const filePath = resolve(this.dataDir, "latest.json");
    const raw = await readFile(filePath, "utf-8");
    const data = JSON.parse(raw) as SupportOrgDatasetFile;
    this.cachedDataset = data;
    return data;
  }

  async getPrefectureCounts(): Promise<Record<string, number>> {
    const data = await this.loadDataset();
    freshnessTracker.recordFetch("supportOrgRegistry");
    if (data.prefectureCounts) {
      return { ...data.prefectureCounts };
    }
    const counts: Record<string, number> = {};
    for (const row of data.rows) {
      if (!row.isActive) continue;
      counts[row.prefecture] = (counts[row.prefecture] ?? 0) + 1;
    }
    return counts;
  }

  async fetch(params: {
    prefecture?: string;
    industry?: string;
  }): Promise<SupportOrgRegistrySnapshot> {
    const now = new Date().toISOString();
    const today = now.slice(0, 10);

    try {
      const data = await this.loadDataset();
      let rows = data.rows;
      if (params.prefecture) {
        rows = rows.filter((r) => r.prefecture === params.prefecture);
      }
      if (params.industry) {
        const industry = params.industry;
        rows = rows.filter(
          (r) =>
            r.supportedIndustries.includes(industry) || r.supportedIndustries.includes("全分野"),
        );
      }

      freshnessTracker.recordFetch("supportOrgRegistry");
      const metadata: AdapterDatasetMetadata = {
        sourceId: SOURCE_ID,
        fetchedAt: now,
        periodStart: data.publishedAt ?? today,
        periodEnd: today,
        snapshotVersion: data.publishedAt ?? today,
        rowCount: rows.length,
        isFallback: false,
        isSynthetic: false,
      };
      return { metadata, rows };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      freshnessTracker.recordFetch("supportOrgRegistryFallback");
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
