/**
 * 賃金構造基本統計調査 Fetcher。
 * e-Stat API から都道府県別・産業別の賃金統計を取得する。
 *
 * Wage Structure Survey Fetcher.
 * Fetches prefecture-level and industry-level wage data from e-Stat API.
 *
 * Fetcher Survei Struktur Upah.
 * Mengambil data upah per prefektur dan per industri dari API e-Stat.
 */

import type { WageStatsFetcher } from "../core/index.js";
import type { WageStatsRow, WageStatsSnapshot } from "../types/intel-datasets.js";
import { EStatClient } from "../utils/index.js";
import { ESTAT_PREF_CODE_MAP } from "./estat-ssw-fetcher.js";
import { SSW_TO_MHLW_INDUSTRY } from "./job-opening-stats-fetcher.js";

const SOURCE_ID = "estat-wage-structure";
const ESTAT_WAGE_STATS_ID = "0003446118";

function estatCodeToPrefCode(code: string): string {
  return code.slice(0, 2);
}

export class WageStatsFetcherImpl implements WageStatsFetcher {
  private readonly client: EStatClient;

  constructor(config: { appId: string; fetchFn?: typeof fetch }) {
    this.client = new EStatClient({ appId: config.appId, fetchFn: config.fetchFn });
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
      const response = await this.client.getStatsData(ESTAT_WAGE_STATS_ID);
      const values = response.GET_STATS_DATA.STATISTICAL_DATA?.DATA_INF?.VALUE ?? [];

      const targetMhlwIndustry = params.industry
        ? (SSW_TO_MHLW_INDUSTRY[params.industry] ?? params.industry)
        : undefined;

      const rows: WageStatsRow[] = [];

      for (const item of values) {
        const attrs = item.$;
        const prefCodeEstat = attrs["@area"] ?? "";
        const industryName = attrs["@cat01"] ?? attrs["@cat02"] ?? "";
        const valueStr = attrs.$ ?? attrs["@value"] ?? "0";
        const timeCode = attrs["@time"] ?? "";

        const prefName = ESTAT_PREF_CODE_MAP[prefCodeEstat] ?? "";
        if (!prefName) continue;
        if (params.prefecture && prefName !== params.prefecture) continue;
        if (targetMhlwIndustry && !industryName.includes(targetMhlwIndustry)) continue;

        const value = Number.parseFloat(valueStr.replace(/,/g, ""));
        if (Number.isNaN(value)) continue;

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

      return {
        metadata: {
          sourceId: SOURCE_ID,
          fetchedAt: now,
          periodStart: `${targetYear}-01-01`,
          periodEnd: `${targetYear}-12-31`,
          snapshotVersion: today,
          rowCount: rows.length,
        },
        rows,
      };
    } catch (_err) {
      return {
        metadata: {
          sourceId: SOURCE_ID,
          fetchedAt: now,
          periodStart: today,
          periodEnd: today,
          snapshotVersion: `error-${today}`,
          rowCount: 0,
        },
        rows: [],
      };
    }
  }
}
