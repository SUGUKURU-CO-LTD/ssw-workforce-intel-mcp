/**
 * 登録支援機関登録簿 Fetcher。
 * 入管庁公開の Excel から手動入力した JSON を読み込む。
 *
 * Registered Support Organization Registry Fetcher.
 * Loads manually-entered JSON derived from ISA's published Excel.
 *
 * Fetcher Registri Organisasi Pendukung Terdaftar.
 * Memuat JSON yang diinput manual dari Excel yang dipublikasikan ISA.
 */

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { SupportOrgRegistryFetcher } from "../core/index.js";
import type {
  SupportOrgRegistryRow,
  SupportOrgRegistrySnapshot,
} from "../types/intel-datasets.js";

const SOURCE_ID = "moj-support-org-registry";
const DEFAULT_DATA_DIR = resolve(import.meta.dirname ?? ".", "../data/support-orgs");

export class SupportOrgRegistryFetcherImpl implements SupportOrgRegistryFetcher {
  private readonly dataDir: string;

  constructor(config?: { dataDir?: string }) {
    this.dataDir = config?.dataDir ?? DEFAULT_DATA_DIR;
  }

  async fetch(params: {
    prefecture?: string;
    industry?: string;
  }): Promise<SupportOrgRegistrySnapshot> {
    const now = new Date().toISOString();
    const today = now.slice(0, 10);

    try {
      const filePath = resolve(this.dataDir, "latest.json");
      const raw = await readFile(filePath, "utf-8");
      const data = JSON.parse(raw) as { rows: SupportOrgRegistryRow[]; publishedAt?: string };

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

      return {
        metadata: {
          sourceId: SOURCE_ID,
          fetchedAt: now,
          periodStart: data.publishedAt ?? today,
          periodEnd: today,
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
