/**
 * 特定技能評価試験統計 Fetcher（手動ソース）。
 * 試験統計は公式 PDF/Excel からの手動入力を想定し、JSON ファイルから読み込む。
 * 将来的に API 公開された場合は自動取得に切り替える。
 *
 * SSW Skills Exam Statistics Fetcher (manual source).
 * Exam statistics are expected to be manually entered from official PDF/Excel and loaded from JSON.
 * Will switch to automatic fetching once an API becomes available.
 *
 * Fetcher Statistik Ujian Keterampilan SSW (sumber manual).
 * Statistik ujian dimuat dari JSON yang diinput manual dari PDF/Excel resmi.
 * Akan beralih ke pengambilan otomatis ketika API tersedia.
 */

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { ExamStatsFetcher } from "../core/index.js";
import type { ExamStatsRow, ExamStatsSnapshot } from "../types/intel-datasets.js";

const SOURCE_ID = "mhlw-ssw-exam-stats";

/**
 * 手動入力データのデフォルトパス。
 * Default path for manual data files.
 * Path default untuk file data manual.
 */
const DEFAULT_DATA_DIR = resolve(import.meta.dirname ?? ".", "../data/exam-stats");

export class ManualExamStatsFetcher implements ExamStatsFetcher {
  private readonly dataDir: string;

  constructor(config?: { dataDir?: string }) {
    this.dataDir = config?.dataDir ?? DEFAULT_DATA_DIR;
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
      const data = JSON.parse(raw) as {
        rows: ExamStatsRow[];
        periodStart?: string;
        periodEnd?: string;
      };

      let rows = data.rows;

      if (params.industry) {
        rows = rows.filter((r) => r.industry === params.industry);
      }
      if (params.country) {
        rows = rows.filter((r) => r.country === params.country);
      }
      if (params.period) {
        rows = rows.filter((r) => r.period === params.period);
      }

      return {
        metadata: {
          sourceId: SOURCE_ID,
          fetchedAt: now,
          periodStart: data.periodStart ?? today,
          periodEnd: data.periodEnd ?? today,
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
