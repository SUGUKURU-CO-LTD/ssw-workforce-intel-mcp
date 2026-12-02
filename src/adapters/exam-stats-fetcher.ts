/**
 * 特定技能評価試験統計 Fetcher（JFT-Basic & 全国農業会議所 ASAT 公式統計 JSON）。
 * SSW Skills & Japanese Exam Statistics Fetcher.
 */

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { ExamStatsFetcher } from "../core/index.js";
import { freshnessTracker } from "../freshness-tracker.js";
import type { DatasetMetadata, ExamStatsRow, ExamStatsSnapshot } from "../types/intel-datasets.js";

const SOURCE_ID = "mhlw-ssw-exam-stats";
const DEFAULT_DATA_DIR = resolve(import.meta.dirname ?? ".", "../data/exam-stats");

interface AsatTier2Benchmark {
  passRateRangeMin: number;
  passRateRangeMax: number;
  typicalPassRate2025: number;
  note: string;
}

interface ExamStatsFile {
  rows: ExamStatsRow[];
  periodStart?: string;
  periodEnd?: string;
  asatTier2Benchmark?: AsatTier2Benchmark;
}

interface AdapterDatasetMetadata extends DatasetMetadata {
  isFallback?: boolean;
  isSynthetic?: boolean;
  fallbackReason?: string;
}

export class ManualExamStatsFetcher implements ExamStatsFetcher {
  private readonly dataDir: string;

  constructor(config?: { dataDir?: string }) {
    this.dataDir = config?.dataDir ?? DEFAULT_DATA_DIR;
  }

  async getTier2Benchmark(): Promise<AsatTier2Benchmark | null> {
    try {
      const raw = await readFile(resolve(this.dataDir, "latest.json"), "utf-8");
      const data = JSON.parse(raw) as ExamStatsFile;
      return data.asatTier2Benchmark ?? null;
    } catch {
      return null;
    }
  }

  async fetch(params: {
    industry?: string;
    country?: string;
    period?: string;
  }): Promise<ExamStatsSnapshot> {
    const now = new Date().toISOString();
    const today = now.slice(0, 10);

    try {
      const filePath = resolve(this.dataDir, "latest.json");
      const raw = await readFile(filePath, "utf-8");
      const data = JSON.parse(raw) as ExamStatsFile;

      let rows = data.rows;

      if (params.industry) {
        const target = params.industry;
        rows = rows.filter((r) => r.industry === target || r.industry.startsWith(target));
      }
      if (params.country) {
        rows = rows.filter((r) => r.country === params.country);
      }
      if (params.period) {
        rows = rows.filter((r) => r.period === params.period);
      }

      freshnessTracker.recordFetch("examStats");
      const metadata: AdapterDatasetMetadata = {
        sourceId: SOURCE_ID,
        fetchedAt: now,
        periodStart: data.periodStart ?? today,
        periodEnd: data.periodEnd ?? today,
        snapshotVersion: data.periodEnd ?? today,
        rowCount: rows.length,
        isFallback: false,
        isSynthetic: false,
      };
      return { metadata, rows };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      freshnessTracker.recordFetch("examStatsFallback");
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
