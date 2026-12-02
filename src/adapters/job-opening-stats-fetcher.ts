/**
 * 一般職業紹介状況（職業安定業務統計）Fetcher。
 * e-Stat API（statsCode: 00450222 を getStatsList で動的解決）から有効求人統計を取得する。
 */

import type { JobOpeningStatsFetcher } from "../core/index.js";
import { freshnessTracker } from "../freshness-tracker.js";
import type {
  DatasetMetadata,
  JobOpeningStatsRow,
  JobOpeningStatsSnapshot,
} from "../types/intel-datasets.js";
import { EStatClient, parseEStatNumericValue } from "../utils/estat-client.js";
import { ESTAT_PREF_CODE_MAP } from "./estat-ssw-fetcher.js";

const SOURCE_ID = "estat-job-openings";
const ESTAT_JOB_OPENINGS_STATS_CODE = "00450222";

const SSW_TO_MHLW_INDUSTRY: Record<string, string> = {
  農業: "農業，林業",
  漁業: "漁業",
  飲食料品製造業: "食料品製造業",
  外食業: "宿泊業，飲食サービス業",
  介護: "医療，福祉",
  ビルクリーニング: "サービス業",
  工業製品製造業: "製造業",
  建設: "建設業",
  "造船・舶用工業": "製造業",
  自動車整備: "サービス業",
  航空: "運輸業，郵便業",
  宿泊: "宿泊業，飲食サービス業",
  自動車運送業: "運輸業，郵便業",
  鉄道: "運輸業，郵便業",
  林業: "農業，林業",
  木材産業: "製造業",
  物流倉庫: "運輸業，郵便業",
  リネンサプライ: "サービス業",
  資源循環: "サービス業",
};

interface AdapterDatasetMetadata extends DatasetMetadata {
  isFallback?: boolean;
  isSynthetic?: boolean;
  fallbackReason?: string;
}

function estatCodeToPrefCode(code: string): string {
  return code.slice(0, 2);
}

export class JobOpeningStatsFetcherImpl implements JobOpeningStatsFetcher {
  private readonly client: EStatClient;
  private resolvedStatsDataId: string | null;

  constructor(config: { appId: string; statsDataId?: string; fetchFn?: typeof fetch }) {
    this.client = new EStatClient({ appId: config.appId, fetchFn: config.fetchFn });
    this.resolvedStatsDataId = config.statsDataId ?? null;
  }

  private async resolveStatsDataId(): Promise<string> {
    if (this.resolvedStatsDataId) return this.resolvedStatsDataId;
    const list = await this.client.getStatsList({
      statsCode: ESTAT_JOB_OPENINGS_STATS_CODE,
      searchWord: "一般職業紹介状況 都道府県 産業",
      limit: 15,
    });
    const table =
      list.tables.find((t) => t.title.includes("都道府県") && t.title.includes("産業")) ??
      list.tables[0];
    if (!table) {
      throw new Error("No job opening table found for statsCode 00450222 via e-Stat getStatsList");
    }
    this.resolvedStatsDataId = table.id;
    return table.id;
  }

  async fetch(params: {
    industry?: string;
    prefecture?: string;
    month?: string;
  }): Promise<JobOpeningStatsSnapshot> {
    const now = new Date().toISOString();
    const today = now.slice(0, 10);
    const targetMonth = params.month ?? `${today.slice(0, 7)}`;

    try {
      const statsDataId = await this.resolveStatsDataId();
      const response = await this.client.getStatsData(statsDataId);
      const values = response.GET_STATS_DATA.STATISTICAL_DATA?.DATA_INF?.VALUE ?? [];

      const targetMhlwIndustry = params.industry
        ? (SSW_TO_MHLW_INDUSTRY[params.industry] ?? params.industry)
        : undefined;

      const rows: JobOpeningStatsRow[] = [];

      for (const item of values) {
        const prefCodeEstat = String(item["@area"] ?? "");
        const industryName = String(item["@cat01"] ?? item["@cat02"] ?? "");
        const count = parseEStatNumericValue(item.$);
        const timeCode = String(item["@time"] ?? "");

        const prefName = ESTAT_PREF_CODE_MAP[prefCodeEstat] ?? "";
        if (!prefName) continue;
        if (params.prefecture && prefName !== params.prefecture) continue;
        if (targetMhlwIndustry && !industryName.includes(targetMhlwIndustry)) continue;
        if (count === null) continue;

        const normalizedMonth = /^\d{6}/.test(timeCode)
          ? `${timeCode.slice(0, 4)}-${timeCode.slice(4, 6)}`
          : /^\d{4}-\d{2}/.test(timeCode)
            ? timeCode.slice(0, 7)
            : targetMonth;

        rows.push({
          prefecture: prefName,
          prefCode: estatCodeToPrefCode(prefCodeEstat),
          industry: industryName,
          activeJobOpenings: Math.round(count),
          month: normalizedMonth,
        });
      }

      freshnessTracker.recordFetch("estatJobOpening");
      const metadata: AdapterDatasetMetadata = {
        sourceId: SOURCE_ID,
        fetchedAt: now,
        periodStart: `${targetMonth}-01`,
        periodEnd: today,
        snapshotVersion: today,
        rowCount: rows.length,
        isFallback: false,
        isSynthetic: false,
      };
      return { metadata, rows };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      freshnessTracker.recordFetch("estatJobOpeningFallback");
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

export { SSW_TO_MHLW_INDUSTRY };
