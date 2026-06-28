/**
 * 出入国在留管理庁 特定技能在留外国人数 Fetcher。
 * e-Stat API から在留者統計を取得し、ResidentStatsSnapshot に変換する。
 *
 * MOJ SSW Resident Statistics Fetcher.
 * Fetches resident statistics from e-Stat API and converts to ResidentStatsSnapshot.
 *
 * Fetcher Statistik Penduduk SSW MOJ.
 * Mengambil statistik penduduk dari API e-Stat dan mengonversi ke ResidentStatsSnapshot.
 */

import type { ResidentStatsFetcher } from "../core/index.js";
import type { ResidentStatsRow, ResidentStatsSnapshot } from "../types/intel-datasets.js";
import { EStatClient } from "../utils/index.js";
import { ESTAT_INDUSTRY_CODE_MAP, ESTAT_PREF_CODE_MAP } from "./estat-ssw-fetcher.js";

const SOURCE_ID = "moj-ssw-residents";
const ESTAT_SSW_STATS_ID = "0003448237";

/**
 * 都道府県コード（5桁 e-Stat）→ 2桁コード変換。
 * Convert 5-digit e-Stat code to 2-digit prefecture code.
 * Konversi kode e-Stat 5 digit ke kode prefektur 2 digit.
 */
function estatCodeToPrefCode(code: string): string {
  return code.slice(0, 2);
}

export class MojResidentStatsFetcher implements ResidentStatsFetcher {
  private readonly client: EStatClient;

  constructor(config: { appId: string; fetchFn?: typeof fetch }) {
    this.client = new EStatClient({ appId: config.appId, fetchFn: config.fetchFn });
  }

  async fetch(params: {
    industry?: string;
    prefecture?: string;
    asOf?: string;
  }): Promise<ResidentStatsSnapshot> {
    const now = new Date().toISOString();
    const today = now.slice(0, 10);

    try {
      const response = await this.client.getStatsData(ESTAT_SSW_STATS_ID);
      const values = response.GET_STATS_DATA.STATISTICAL_DATA?.DATA_INF?.VALUE ?? [];

      const rows: ResidentStatsRow[] = [];

      for (const item of values) {
        const attrs = item.$;
        const prefCodeEstat = attrs["@area"] ?? attrs["@cat01"] ?? "";
        const industryCode = attrs["@cat02"] ?? attrs["@cat03"] ?? "";
        const valueStr = attrs.$ ?? attrs["@value"] ?? "0";

        const prefName = ESTAT_PREF_CODE_MAP[prefCodeEstat] ?? "";
        const industryName = ESTAT_INDUSTRY_CODE_MAP[industryCode] ?? "";
        const count = Number.parseInt(valueStr.replace(/,/g, ""), 10);

        if (!prefName || !industryName || Number.isNaN(count)) continue;

        if (params.industry && industryName !== params.industry) continue;
        if (params.prefecture && prefName !== params.prefecture) continue;

        rows.push({
          prefecture: prefName,
          prefCode: estatCodeToPrefCode(prefCodeEstat),
          industry: industryName,
          count,
          asOf: attrs["@time"]?.slice(0, 10) ?? today,
        });
      }

      return {
        metadata: {
          sourceId: SOURCE_ID,
          fetchedAt: now,
          periodStart: params.asOf ?? today,
          periodEnd: today,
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
