/**
 * EStatSswFetcher — e-Stat API 経由で特定技能在留者統計を取得するフェッチャー。
 * EStatSswFetcher — Fetches SSW resident statistics via e-Stat API with dynamic getStatsList discovery
 * and 2026-06-30 ISA bundled CSV fallback.
 */

import type { DataFetcher, LaborStats, SupportOrgStats } from "../core/index.js";
import { freshnessTracker } from "../freshness-tracker.js";
import type { SswStatsRow } from "../types/intel.js";
import { getSlackNotifier } from "../alerts/slack-notifier.js";
import { EStatClient, parseEStatNumericValue } from "../utils/estat-client.js";
import { CsvDataFetcher } from "./csv-data-fetcher.js";
import { HistoricalSswCsvFetcher } from "./historical-ssw-csv-fetcher.js";

const ESTAT_SSW_SEARCH_WORD = "在留外国人統計 特定技能";

/** e-Stat 都道府県コード → 都道府県名 */
export const ESTAT_PREF_CODE_MAP: Record<string, string> = {
  "01000": "北海道",
  "02000": "青森県",
  "03000": "岩手県",
  "04000": "宮城県",
  "05000": "秋田県",
  "06000": "山形県",
  "07000": "福島県",
  "08000": "茨城県",
  "09000": "栃木県",
  "10000": "群馬県",
  "11000": "埼玉県",
  "12000": "千葉県",
  "13000": "東京都",
  "14000": "神奈川県",
  "15000": "新潟県",
  "16000": "富山県",
  "17000": "石川県",
  "18000": "福井県",
  "19000": "山梨県",
  "20000": "長野県",
  "21000": "岐阜県",
  "22000": "静岡県",
  "23000": "愛知県",
  "24000": "三重県",
  "25000": "滋賀県",
  "26000": "京都府",
  "27000": "大阪府",
  "28000": "兵庫県",
  "29000": "奈良県",
  "30000": "和歌山県",
  "31000": "鳥取県",
  "32000": "島根県",
  "33000": "岡山県",
  "34000": "広島県",
  "35000": "山口県",
  "36000": "徳島県",
  "37000": "香川県",
  "38000": "愛媛県",
  "39000": "高知県",
  "40000": "福岡県",
  "41000": "佐賀県",
  "42000": "長崎県",
  "43000": "熊本県",
  "44000": "大分県",
  "45000": "宮崎県",
  "46000": "鹿児島県",
  "47000": "沖縄県",
};

/** e-Stat 分野コード → 分野名（16分野互換マップ） */
export const ESTAT_INDUSTRY_CODE_MAP: Record<string, string> = {
  "001": "農業",
  "002": "漁業",
  "003": "飲食料品製造業",
  "004": "外食業",
  "005": "介護",
  "006": "ビルクリーニング",
  "007": "素材加工",
  "008": "産業機械製造業",
  "009": "電気・電子情報関連産業",
  "010": "建設",
  "011": "造船・舶用工業",
  "012": "自動車整備",
  "013": "航空",
  "014": "宿泊",
  "015": "自動車運送",
  "016": "鉄道",
};

/** 令和8年1月23日閣議決定（19分野）対応の最新コードマップ */
export const ESTAT_INDUSTRY_CODE_MAP_V2: Record<string, string> = {
  "001": "農業",
  "002": "漁業",
  "003": "飲食料品製造業",
  "004": "外食業",
  "005": "介護",
  "006": "ビルクリーニング",
  "007": "工業製品製造業",
  "008": "林業",
  "009": "木材産業",
  "010": "建設",
  "011": "造船・舶用工業",
  "012": "自動車整備",
  "013": "航空",
  "014": "宿泊",
  "015": "自動車運送業",
  "016": "鉄道",
  "017": "物流倉庫",
  "018": "リネンサプライ",
  "019": "資源循環",
};

export interface EStatFetchStatus {
  isFallback: boolean;
  isSynthetic: boolean;
  source: "estat_live" | "bundled_csv";
  reason?: string | undefined;
}

export class EStatSswFetcher implements DataFetcher {
  private readonly appId: string;
  private resolvedStatsDataId: string | null;
  private readonly fetchFn: typeof fetch;
  private readonly csvFallback: CsvDataFetcher;
  private readonly historicalFallback: HistoricalSswCsvFetcher | null;
  private lastStatus: EStatFetchStatus = {
    isFallback: false,
    isSynthetic: false,
    source: "estat_live",
  };

  constructor(config: {
    appId: string;
    statsDataId?: string;
    fetchFn?: typeof fetch;
    historicalFallback?: HistoricalSswCsvFetcher | null;
  }) {
    this.appId = config.appId;
    this.resolvedStatsDataId = config.statsDataId ?? null;
    this.fetchFn = config.fetchFn ?? fetch;
    this.csvFallback = new CsvDataFetcher();
    if (config.historicalFallback === null) {
      this.historicalFallback = null;
    } else if (config.historicalFallback) {
      this.historicalFallback = config.historicalFallback;
    } else {
      try {
        this.historicalFallback = new HistoricalSswCsvFetcher();
      } catch {
        this.historicalFallback = null;
      }
    }
  }

  getLastFetchStatus(): EStatFetchStatus {
    return { ...this.lastStatus };
  }

  private async resolveStatsDataId(client: EStatClient): Promise<string> {
    if (this.resolvedStatsDataId) return this.resolvedStatsDataId;
    const list = await client.getStatsList({
      searchWord: ESTAT_SSW_SEARCH_WORD,
      limit: 10,
    });
    const table = list.tables[0];
    if (!table) {
      throw new Error("e-Stat getStatsList returned no SSW resident tables");
    }
    this.resolvedStatsDataId = table.id;
    return table.id;
  }

  async fetchSswStatsTimeSeries(params: {
    industry: string;
    prefecture?: string | undefined;
    fromYear: number;
    toYear: number;
  }): Promise<SswStatsRow[]> {
    let apiRows: SswStatsRow[] = [];
    try {
      const client = new EStatClient({ appId: this.appId, fetchFn: this.fetchFn });
      const statsDataId = await this.resolveStatsDataId(client);

      const years = Array.from(
        { length: params.toYear - params.fromYear + 1 },
        (_, i) => `${params.fromYear + i}000000`,
      );
      const cdTime = years.join(",");

      const response = await client.getStatsData(statsDataId, { cdTime });
      const values = response.GET_STATS_DATA.STATISTICAL_DATA?.DATA_INF?.VALUE ?? [];

      for (const item of values) {
        const prefCode = String(item["@area"] ?? item["@cat01"] ?? "");
        const industryCode = String(item["@cat02"] ?? item["@cat03"] ?? "");
        const count = parseEStatNumericValue(item.$);
        const timeStr = String(item["@time"] ?? "");

        const prefName = ESTAT_PREF_CODE_MAP[prefCode] ?? (prefCode === "00000" ? "全国" : prefCode);
        const industryName =
          ESTAT_INDUSTRY_CODE_MAP_V2[industryCode] ??
          ESTAT_INDUSTRY_CODE_MAP[industryCode] ??
          industryCode;

        if (!prefName || !industryName || count === null) continue;

        const yearStr = timeStr.slice(0, 4);
        const asOf = yearStr ? `${yearStr}-12-31` : new Date().toISOString().slice(0, 10);

        apiRows.push({ prefecture: prefName, industry: industryName, count: Math.round(count), asOf });
      }

      apiRows = apiRows.filter((r) => {
        if (r.industry !== params.industry) return false;
        if (params.prefecture && r.prefecture !== params.prefecture) return false;
        return true;
      });
    } catch (_err) {
      apiRows = [];
    }

    const distinctYears = new Set(apiRows.map((r) => r.asOf.slice(0, 4)));
    if (distinctYears.size >= 2) {
      this.lastStatus = { isFallback: false, isSynthetic: false, source: "estat_live" };
      freshnessTracker.recordFetch("estatSsw");
      return apiRows;
    }

    if (this.historicalFallback && !params.prefecture) {
      const historical = await this.historicalFallback.fetchSswStatsTimeSeries(params);
      if (historical.length >= 2 || (historical.length === 1 && apiRows.length === 0)) {
        this.lastStatus = {
          isFallback: true,
          isSynthetic: false,
          source: "bundled_csv",
          reason: "e-Stat live time series unavailable or <2 years; using bundled ISA historical CSV",
        };
        freshnessTracker.recordFetch("estatSswFallback");
        return historical;
      }
    }

    return apiRows;
  }

  async fetchSswStats(params: {
    industry?: string | undefined;
    prefecture?: string | undefined;
  }): Promise<SswStatsRow[]> {
    try {
      const client = new EStatClient({ appId: this.appId, fetchFn: this.fetchFn });
      const statsDataId = await this.resolveStatsDataId(client);
      const response = await client.getStatsData(statsDataId);
      const values = response.GET_STATS_DATA.STATISTICAL_DATA?.DATA_INF?.VALUE ?? [];

      const rows: SswStatsRow[] = [];
      const today = new Date().toISOString().slice(0, 10);

      for (const item of values) {
        const prefCode = String(item["@area"] ?? item["@cat01"] ?? "");
        const industryCode = String(item["@cat02"] ?? item["@cat03"] ?? "");
        const count = parseEStatNumericValue(item.$);
        const timeAttr = item["@time"] ? String(item["@time"]) : undefined;

        const prefName = ESTAT_PREF_CODE_MAP[prefCode] ?? prefCode;
        const industryName =
          ESTAT_INDUSTRY_CODE_MAP_V2[industryCode] ??
          ESTAT_INDUSTRY_CODE_MAP[industryCode] ??
          industryCode;

        if (!prefName || !industryName || count === null) continue;

        rows.push({
          prefecture: prefName,
          industry: industryName,
          count: Math.round(count),
          asOf: timeAttr?.slice(0, 10) ?? today,
        });
      }

      if (rows.length === 0) {
        throw new Error("e-Stat returned 0 SSW rows");
      }

      this.lastStatus = { isFallback: false, isSynthetic: false, source: "estat_live" };
      freshnessTracker.recordFetch("estatSsw");

      return rows.filter((r) => {
        if (params.industry && r.industry !== params.industry) return false;
        if (params.prefecture && r.prefecture !== params.prefecture) return false;
        return true;
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const notifier = getSlackNotifier();
      if (notifier) {
        void notifier.notifyFetchFailure({
          dataSource: "estatSsw",
          error: msg,
          timestamp: new Date().toISOString(),
          fallbackUsed: "CSV (2026-06-30 ISA)",
        });
      }
      this.lastStatus = {
        isFallback: true,
        isSynthetic: false,
        source: "bundled_csv",
        reason: msg,
      };
      freshnessTracker.recordFetch("estatSswFallback");
      return this.csvFallback.fetchSswStats(params);
    }
  }

  async fetchLaborStats(params: {
    industry: string;
    prefecture?: string | undefined;
  }): Promise<LaborStats[]> {
    return this.csvFallback.fetchLaborStats(params);
  }

  async fetchSupportOrgStats(params: {
    prefecture?: string | undefined;
  }): Promise<SupportOrgStats[]> {
    return this.csvFallback.fetchSupportOrgStats(params);
  }
}
