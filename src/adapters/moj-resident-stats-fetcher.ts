/**
 * 出入国在留管理庁 特定技能在留外国人数 Fetcher。
 * e-Stat API（getStatsList による動的検索）から在留者統計を取得し、
 * 失敗時は公式 2026-06-30 バンドル CSV にフォールバックする（明示的フォールバックメタデータ付与）。
 */

import type { ResidentStatsFetcher } from "../core/index.js";
import { freshnessTracker } from "../freshness-tracker.js";
import type {
  DatasetMetadata,
  ResidentStatsRow,
  ResidentStatsSnapshot,
} from "../types/intel-datasets.js";
import { EStatClient, parseEStatNumericValue } from "../utils/estat-client.js";
import { CsvDataFetcher } from "./csv-data-fetcher.js";
import {
  ESTAT_INDUSTRY_CODE_MAP,
  ESTAT_INDUSTRY_CODE_MAP_V2,
  ESTAT_PREF_CODE_MAP,
} from "./estat-ssw-fetcher.js";

const SOURCE_ID = "moj-ssw-residents";
const ESTAT_SEARCH_WORD = "在留外国人統計 特定技能";

const PREF_TO_CODE: Record<string, string> = Object.fromEntries(
  Object.entries(ESTAT_PREF_CODE_MAP).map(([code, pref]) => [pref, code.slice(0, 2)]),
);

interface AdapterDatasetMetadata extends DatasetMetadata {
  isFallback?: boolean;
  isSynthetic?: boolean;
  fallbackReason?: string;
}

function estatCodeToPrefCode(code: string): string {
  return code.slice(0, 2);
}

export class MojResidentStatsFetcher implements ResidentStatsFetcher {
  private readonly client: EStatClient;
  private resolvedStatsDataId: string | null;
  private readonly csvFallback: CsvDataFetcher;

  constructor(config: { appId: string; statsDataId?: string; fetchFn?: typeof fetch }) {
    this.client = new EStatClient({ appId: config.appId, fetchFn: config.fetchFn });
    this.resolvedStatsDataId = config.statsDataId ?? null;
    this.csvFallback = new CsvDataFetcher();
  }

  private async resolveStatsDataId(): Promise<string> {
    if (this.resolvedStatsDataId) return this.resolvedStatsDataId;
    const list = await this.client.getStatsList({ searchWord: ESTAT_SEARCH_WORD, limit: 10 });
    const table = list.tables[0];
    if (!table) {
      throw new Error("No MOJ resident statistics table found via e-Stat getStatsList");
    }
    this.resolvedStatsDataId = table.id;
    return table.id;
  }

  async fetch(params: {
    industry?: string;
    prefecture?: string;
    asOf?: string;
  }): Promise<ResidentStatsSnapshot> {
    const now = new Date().toISOString();
    const today = now.slice(0, 10);

    try {
      const statsDataId = await this.resolveStatsDataId();
      const response = await this.client.getStatsData(statsDataId);
      const values = response.GET_STATS_DATA.STATISTICAL_DATA?.DATA_INF?.VALUE ?? [];

      const rows: ResidentStatsRow[] = [];

      for (const item of values) {
        const prefCodeEstat = String(item["@area"] ?? item["@cat01"] ?? "");
        const industryCode = String(item["@cat02"] ?? item["@cat03"] ?? "");
        const count = parseEStatNumericValue(item.$);
        const timeAttr = item["@time"] ? String(item["@time"]) : undefined;

        const prefName = ESTAT_PREF_CODE_MAP[prefCodeEstat] ?? "";
        const industryName =
          ESTAT_INDUSTRY_CODE_MAP_V2[industryCode] ?? ESTAT_INDUSTRY_CODE_MAP[industryCode] ?? "";

        if (!prefName || !industryName || count === null) continue;
        if (params.industry && industryName !== params.industry) continue;
        if (params.prefecture && prefName !== params.prefecture) continue;

        rows.push({
          prefecture: prefName,
          prefCode: estatCodeToPrefCode(prefCodeEstat),
          industry: industryName,
          count: Math.round(count),
          asOf: timeAttr?.slice(0, 10) ?? today,
        });
      }

      if (rows.length === 0) {
        throw new Error("e-Stat MOJ resident stats returned 0 matching rows");
      }

      freshnessTracker.recordFetch("estatResident");
      const metadata: AdapterDatasetMetadata = {
        sourceId: SOURCE_ID,
        fetchedAt: now,
        periodStart: params.asOf ?? today,
        periodEnd: today,
        snapshotVersion: today,
        rowCount: rows.length,
        isFallback: false,
        isSynthetic: false,
      };
      return { metadata, rows };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      const targetIndustry = params.industry ?? "農業";
      const csvRows = await this.csvFallback.fetchSswStats({
        industry: targetIndustry,
        prefecture: params.prefecture,
      });
      const fallbackRows: ResidentStatsRow[] = csvRows.map((r) => ({
        prefecture: r.prefecture,
        prefCode: PREF_TO_CODE[r.prefecture] ?? "00",
        industry: r.industry,
        count: r.count,
        asOf: r.asOf || "2026-06-30",
      }));

      freshnessTracker.recordFetch("estatResidentFallback");
      const metadata: AdapterDatasetMetadata = {
        sourceId: SOURCE_ID,
        fetchedAt: now,
        periodStart: "2026-06-30",
        periodEnd: "2026-06-30",
        snapshotVersion: `fallback-2026-06-30`,
        rowCount: fallbackRows.length,
        isFallback: true,
        isSynthetic: false,
        fallbackReason: reason,
      };
      return { metadata, rows: fallbackRows };
    }
  }
}
