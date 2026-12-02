/**
 * 国籍別特定技能在留者統計 Fetcher。
 * e-Stat API（getStatsList による動的検索）から国籍次元付きの在留者統計を取得する。
 */

import { freshnessTracker } from "../freshness-tracker.js";
import type { DatasetMetadata } from "../types/intel-datasets.js";
import { EStatClient, parseEStatNumericValue } from "../utils/estat-client.js";
import {
  ESTAT_INDUSTRY_CODE_MAP,
  ESTAT_INDUSTRY_CODE_MAP_V2,
  ESTAT_PREF_CODE_MAP,
} from "./estat-ssw-fetcher.js";

const SOURCE_ID = "moj-ssw-residents-by-nationality";
const ESTAT_NATIONALITY_SEARCH_WORD = "在留外国人統計 国籍 特定技能";

export const ESTAT_NATIONALITY_CODE_MAP: Record<string, string> = {
  "100": "インドネシア",
  "101": "ベトナム",
  "102": "フィリピン",
  "103": "中国",
  "104": "ミャンマー",
  "105": "タイ",
  "106": "カンボジア",
  "107": "ネパール",
  "108": "モンゴル",
  "109": "スリランカ",
  "110": "バングラデシュ",
  "111": "ウズベキスタン",
  "199": "その他",
};

const NATIONALITY_NAME_TO_CODE: Record<string, string> = Object.fromEntries(
  Object.entries(ESTAT_NATIONALITY_CODE_MAP).map(([code, name]) => [name, code]),
);

export interface NationalityResidentRow {
  prefecture: string;
  prefCode: string;
  industry: string;
  nationality: string;
  count: number;
  asOf: string;
}

export interface NationalitySnapshotMetadata extends DatasetMetadata {
  isFallback?: boolean;
  isSynthetic?: boolean;
  fallbackReason?: string;
}

export interface NationalityResidentSnapshot {
  metadata: NationalitySnapshotMetadata;
  rows: NationalityResidentRow[];
}

function estatCodeToPrefCode(code: string): string {
  return code.slice(0, 2);
}

export class NationalityResidentFetcher {
  private readonly client: EStatClient;
  private resolvedStatsDataId: string | null;

  constructor(config: { appId: string; statsDataId?: string; fetchFn?: typeof fetch }) {
    this.client = new EStatClient({
      appId: config.appId,
      fetchFn: config.fetchFn,
    });
    this.resolvedStatsDataId = config.statsDataId ?? null;
  }

  private async resolveStatsDataId(): Promise<string> {
    if (this.resolvedStatsDataId) return this.resolvedStatsDataId;
    const list = await this.client.getStatsList({
      searchWord: ESTAT_NATIONALITY_SEARCH_WORD,
      limit: 10,
    });
    const table = list.tables[0];
    if (!table) {
      throw new Error("No nationality SSW resident table found via e-Stat getStatsList");
    }
    this.resolvedStatsDataId = table.id;
    return table.id;
  }

  async fetch(params: {
    nationality?: string;
    industry?: string;
    prefecture?: string;
  }): Promise<NationalityResidentSnapshot> {
    const now = new Date().toISOString();
    const today = now.slice(0, 10);

    try {
      const statsDataId = await this.resolveStatsDataId();
      const queryParams: Record<string, string> = {};
      if (params.nationality) {
        const natCode = NATIONALITY_NAME_TO_CODE[params.nationality];
        if (natCode) {
          queryParams.cdCat03 = natCode;
        }
      }

      const response = await this.client.getStatsData(
        statsDataId,
        Object.keys(queryParams).length > 0 ? queryParams : undefined,
      );
      const values = response.GET_STATS_DATA.STATISTICAL_DATA?.DATA_INF?.VALUE ?? [];

      const rows: NationalityResidentRow[] = [];

      for (const item of values) {
        const prefCodeEstat = String(item["@area"] ?? item["@cat01"] ?? "");
        const industryCode = String(item["@cat02"] ?? "");
        const nationalityCode = String(item["@cat03"] ?? item["@cat04"] ?? "");
        const count = parseEStatNumericValue(item.$);
        const timeAttr = item["@time"] ? String(item["@time"]) : undefined;

        const prefName = ESTAT_PREF_CODE_MAP[prefCodeEstat] ?? "";
        const industryName =
          ESTAT_INDUSTRY_CODE_MAP_V2[industryCode] ?? ESTAT_INDUSTRY_CODE_MAP[industryCode] ?? "";
        const nationalityName = ESTAT_NATIONALITY_CODE_MAP[nationalityCode] ?? nationalityCode;

        if (!prefName || !industryName || count === null) continue;
        if (params.industry && industryName !== params.industry) continue;
        if (params.prefecture && prefName !== params.prefecture) continue;
        if (params.nationality && nationalityName !== params.nationality) continue;

        rows.push({
          prefecture: prefName,
          prefCode: estatCodeToPrefCode(prefCodeEstat),
          industry: industryName,
          nationality: nationalityName,
          count: Math.round(count),
          asOf: timeAttr?.slice(0, 10) ?? today,
        });
      }

      freshnessTracker.recordFetch("estatResident");

      return {
        metadata: {
          sourceId: SOURCE_ID,
          fetchedAt: now,
          periodStart: today,
          periodEnd: today,
          snapshotVersion: today,
          rowCount: rows.length,
          isFallback: false,
          isSynthetic: false,
        },
        rows,
      };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      freshnessTracker.recordFetch("estatResidentFallback");
      return {
        metadata: {
          sourceId: SOURCE_ID,
          fetchedAt: now,
          periodStart: today,
          periodEnd: today,
          snapshotVersion: `error-${today}`,
          rowCount: 0,
          isFallback: true,
          isSynthetic: false,
          fallbackReason: reason,
        },
        rows: [],
      };
    }
  }
}
