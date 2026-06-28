/**
 * 一般職業紹介状況（職業安定業務統計）Fetcher。
 * e-Stat API から有効求人統計を取得する。
 *
 * Job Opening Statistics Fetcher (Employment Referral Statistics from MHLW).
 * Fetches active job opening data from the e-Stat API.
 *
 * Fetcher Statistik Lowongan Kerja (Statistik Penempatan Kerja dari MHLW).
 * Mengambil data lowongan kerja aktif dari API e-Stat.
 */

import type { JobOpeningStatsFetcher } from "../core/index.js";
import type {
  JobOpeningStatsRow,
  JobOpeningStatsSnapshot,
} from "../types/intel-datasets.js";
import { EStatClient } from "../utils/index.js";
import { ESTAT_PREF_CODE_MAP } from "./estat-ssw-fetcher.js";

const SOURCE_ID = "estat-job-openings";
const ESTAT_JOB_OPENINGS_STATS_ID = "0003448238";

/**
 * SSW 分野名を厚労省の産業分類名にマッピング（近似）。
 * Map SSW industry names to MHLW industry classification (approximation).
 * Pemetaan nama industri SSW ke klasifikasi industri MHLW (pendekatan).
 */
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
  自動車整備: "その他のサービス業",
  航空: "運輸業，郵便業",
  宿泊: "宿泊業，飲食サービス業",
  自動車運送業: "運輸業，郵便業",
  鉄道: "運輸業，郵便業",
  林業: "農業，林業",
  木材産業: "製造業",
};

function estatCodeToPrefCode(code: string): string {
  return code.slice(0, 2);
}

export class JobOpeningStatsFetcherImpl implements JobOpeningStatsFetcher {
  private readonly client: EStatClient;

  constructor(config: { appId: string; fetchFn?: typeof fetch }) {
    this.client = new EStatClient({ appId: config.appId, fetchFn: config.fetchFn });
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
      const response = await this.client.getStatsData(ESTAT_JOB_OPENINGS_STATS_ID);
      const values = response.GET_STATS_DATA.STATISTICAL_DATA?.DATA_INF?.VALUE ?? [];

      const targetMhlwIndustry = params.industry
        ? (SSW_TO_MHLW_INDUSTRY[params.industry] ?? params.industry)
        : undefined;

      const rows: JobOpeningStatsRow[] = [];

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

        const count = Number.parseInt(valueStr.replace(/,/g, ""), 10);
        if (Number.isNaN(count)) continue;

        rows.push({
          prefecture: prefName,
          prefCode: estatCodeToPrefCode(prefCodeEstat),
          industry: industryName,
          activeJobOpenings: count,
          month: timeCode.slice(0, 7) || targetMonth,
        });
      }

      return {
        metadata: {
          sourceId: SOURCE_ID,
          fetchedAt: now,
          periodStart: `${targetMonth}-01`,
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

export { SSW_TO_MHLW_INDUSTRY };
