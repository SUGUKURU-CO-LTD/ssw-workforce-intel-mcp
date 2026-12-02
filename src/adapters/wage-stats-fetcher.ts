/**
 * 賃金構造基本統計調査 Fetcher。
 * e-Stat API（statsCode: 00450091 を getStatsList で動的解決）から都道府県別・産業別の賃金統計を取得する。
 */

import type { WageStatsFetcher } from "../core/index.js";
import { freshnessTracker } from "../freshness-tracker.js";
import type { DatasetMetadata, WageStatsRow, WageStatsSnapshot } from "../types/intel-datasets.js";
import { EStatClient, parseEStatNumericValue } from "../utils/estat-client.js";
import { ESTAT_PREF_CODE_MAP } from "./estat-ssw-fetcher.js";
import { SSW_TO_MHLW_INDUSTRY } from "./job-opening-stats-fetcher.js";

const SOURCE_ID = "estat-wage-structure";
const ESTAT_WAGE_STATS_CODE = "00450091";

interface AdapterDatasetMetadata extends DatasetMetadata {
  isFallback?: boolean;
  isSynthetic?: boolean;
  fallbackReason?: string;
}

function estatCodeToPrefCode(code: string): string {
  return code.slice(0, 2);
}

export class WageStatsFetcherImpl implements WageStatsFetcher {
  private readonly client: EStatClient;
  private resolvedStatsDataId: string | null;

  constructor(config: { appId: string; statsDataId?: string; fetchFn?: typeof fetch }) {
    this.client = new EStatClient({ appId: config.appId, fetchFn: config.fetchFn });
    this.resolvedStatsDataId = config.statsDataId ?? null;
  }

  private async resolveStatsDataId(): Promise<string> {
    if (this.resolvedStatsDataId) return this.resolvedStatsDataId;
    const list = await this.client.getStatsList({
      statsCode: ESTAT_WAGE_STATS_CODE,
      searchWord: "都道府県 産業別 所定内給与",
      limit: 20,
    });
    const table =
      list.tables.find(
        (t) => t.title.includes("都道府県") && t.title.includes("産業") && !t.title.includes("5～9人"),
      ) ??
      list.tables.find((t) => t.title.includes("都道府県")) ??
      list.tables[0];
    if (!table) {
      throw new Error("No wage structure table found for statsCode 00450091 via e-Stat getStatsList");
    }
    this.resolvedStatsDataId = table.id;
    return table.id;
  }

  async fetch(params: {
    industry?: string;
    prefecture?: string;
    year?: number;
  }): Promise<WageStatsSnapshot> {
    const now = new Date().toISOString();
    const today = now.slice(0, 10);
    const targetYear = params.year ?? new Date().getFullYear() - 1;

    try {
      const statsDataId = await this.resolveStatsDataId();
      const response = await this.client.getStatsData(statsDataId);
      const values = response.GET_STATS_DATA.STATISTICAL_DATA?.DATA_INF?.VALUE ?? [];

      const targetMhlwIndustry = params.industry
        ? (SSW_TO_MHLW_INDUSTRY[params.industry] ?? params.industry)
        : undefined;

      const rows: WageStatsRow[] = [];

      for (const item of values) {
        const prefCodeEstat = String(item["@area"] ?? "");
        const industryName = String(item["@cat01"] ?? item["@cat02"] ?? "");
        const value = parseEStatNumericValue(item.$);
        const timeCode = String(item["@time"] ?? "");

        const prefName = ESTAT_PREF_CODE_MAP[prefCodeEstat] ?? "";
        if (!prefName) continue;
        if (params.prefecture && prefName !== params.prefecture) continue;
        if (targetMhlwIndustry && !industryName.includes(targetMhlwIndustry)) continue;
        if (value === null) continue;

        const yearFromTime = Number.parseInt(timeCode.slice(0, 4), 10);
        if (yearFromTime && yearFromTime !== targetYear) continue;

        rows.push({
          prefecture: prefName,
          prefCode: estatCodeToPrefCode(prefCodeEstat),
          industry: industryName,
          averageMonthlyWage: value,
          year: yearFromTime || targetYear,
        });
      }

      freshnessTracker.recordFetch("estatWage");
      const metadata: AdapterDatasetMetadata = {
        sourceId: SOURCE_ID,
        fetchedAt: now,
        periodStart: `${targetYear}-01-01`,
        periodEnd: `${targetYear}-12-31`,
        snapshotVersion: today,
        rowCount: rows.length,
        isFallback: false,
        isSynthetic: false,
      };
      return { metadata, rows };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      freshnessTracker.recordFetch("estatWageFallback");
      const metadata: AdapterDatasetMetadata = {
        sourceId: SOURCE_ID,
        fetchedAt: now,
        periodStart: today,
        periodEnd: today,
        snapshotVersion: `error-${today}`,
        rowCount: 0,
        isFallback: true,
        isSynthetic: false,
        fallbackReason: reason,
      };
      return { metadata, rows: [] };
    }
  }
}
