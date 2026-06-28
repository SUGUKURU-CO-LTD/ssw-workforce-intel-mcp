/**
 * EStatSswFetcher — e-Stat API 経由で特定技能在留者統計を取得するフェッチャー。
 * EStatSswFetcher — Fetches SSW resident statistics via e-Stat API.
 * EStatSswFetcher — Fetcher untuk statistik penduduk SSW melalui API e-Stat.
 *
 * 優先順位:
 *   1. e-Stat API（本番データ、25秒タイムアウト付き）
 *   2. CSV フォールバック（EStatClient が失敗した場合）
 *
 * Priority:
 *   1. e-Stat API (production data, 25s timeout)
 *   2. CSV fallback (when EStatClient fails)
 *
 * Prioritas:
 *   1. API e-Stat (data produksi, timeout 25 detik)
 *   2. Fallback CSV (jika EStatClient gagal)
 */

import type { DataFetcher, LaborStats, SupportOrgStats } from "../core/index.js";
import type { SswStatsRow } from "../types/intel.js";
import { EStatClient } from "../utils/index.js";
import { getSlackNotifier } from "../alerts/slack-notifier.js";
import { freshnessTracker } from "../freshness-tracker.js";
import { CsvDataFetcher } from "./csv-data-fetcher.js";
import { HistoricalSswCsvFetcher } from "./historical-ssw-csv-fetcher.js";

// ==========================================================================
// 特定技能在留者統計 e-Stat テーブル設定
// e-Stat table configuration for SSW resident statistics
// Konfigurasi tabel e-Stat untuk statistik penduduk SSW
// ==========================================================================

/** 特定技能在留者数（令和5年12月末時点） */
const ESTAT_SSW_STATS_ID = "0003424996";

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

/** e-Stat 分野コード → 分野名（特定技能1号） */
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

export class EStatSswFetcher implements DataFetcher {
  private readonly appId: string;
  private readonly statsDataId: string;
  private readonly fetchFn: typeof fetch;
  private readonly csvFallback: CsvDataFetcher;
  private readonly historicalFallback: HistoricalSswCsvFetcher | null;

  constructor(config: {
    appId: string;
    statsDataId?: string;
    fetchFn?: typeof fetch;
    /**
     * 過年度時系列データ用のバンドル CSV fetcher。
     * Bundled CSV fetcher for multi-year historical series.
     * Fetcher CSV bundel untuk deret historis multi-tahun.
     *
     * 省略時は既定の bundled CSV を使用。null を明示すると無効化（テスト用）。
     */
    historicalFallback?: HistoricalSswCsvFetcher | null;
  }) {
    this.appId = config.appId;
    this.statsDataId = config.statsDataId ?? ESTAT_SSW_STATS_ID;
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

  /**
   * 年度指定で SSW 在留者統計の時系列データを取得する。
   * Fetch SSW resident statistics time series for specified year range.
   * Mengambil data deret waktu statistik penduduk SSW untuk rentang tahun tertentu.
   */
  async fetchSswStatsTimeSeries(params: {
    industry: string;
    prefecture?: string | undefined;
    fromYear: number;
    toYear: number;
  }): Promise<SswStatsRow[]> {
    let apiRows: SswStatsRow[] = [];
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 25_000);

      const timedFetch: typeof fetch = async (input, init) => {
        const mergedInit: RequestInit = { ...(init ?? {}), signal: controller.signal };
        return this.fetchFn(input, mergedInit);
      };
      const timedClient = new EStatClient({ appId: this.appId, fetchFn: timedFetch });

      // e-Stat cdTime パラメータ: "2023000000,2024000000,2025000000" 形式
      // e-Stat cdTime parameter: "2023000000,2024000000,2025000000" format
      // Parameter cdTime e-Stat: format "2023000000,2024000000,2025000000"
      const years = Array.from(
        { length: params.toYear - params.fromYear + 1 },
        (_, i) => `${params.fromYear + i}000000`,
      );
      const cdTime = years.join(",");

      const response = await timedClient.getStatsData(this.statsDataId, { cdTime });
      clearTimeout(timeoutId);
      const values = response.GET_STATS_DATA.STATISTICAL_DATA?.DATA_INF?.VALUE ?? [];

      for (const item of values) {
        const attrs = item.$;
        const prefCode = attrs["@area"] ?? attrs["@cat01"] ?? "";
        const industryCode = attrs["@cat02"] ?? attrs["@cat03"] ?? "";
        const valueStr = attrs.$ ?? attrs["@value"] ?? "0";
        const timeStr = attrs["@time"] ?? "";

        const prefName = ESTAT_PREF_CODE_MAP[prefCode] ?? prefCode;
        const industryName = ESTAT_INDUSTRY_CODE_MAP[industryCode] ?? industryCode;
        const count = Number.parseInt(valueStr.replace(/,/g, ""), 10);

        if (!prefName || !industryName || Number.isNaN(count)) continue;

        // 年度を asOf 日付に変換（e.g. "2023000000" → "2023-12-31"）
        // Convert fiscal year to asOf date (e.g. "2023000000" → "2023-12-31")
        // Konversi tahun fiskal ke tanggal asOf (mis. "2023000000" → "2023-12-31")
        const yearStr = timeStr.slice(0, 4);
        const asOf = yearStr ? `${yearStr}-12-31` : new Date().toISOString().slice(0, 10);

        apiRows.push({ prefecture: prefName, industry: industryName, count, asOf });
      }

      apiRows = apiRows.filter((r) => {
        if (r.industry !== params.industry) return false;
        if (params.prefecture && r.prefecture !== params.prefecture) return false;
        return true;
      });
    } catch (_err) {
      apiRows = [];
    }

    // API レスポンスに 2 つ以上の年度が含まれていれば実 API データを採用
    // Use live API data when it covers at least two distinct years
    // Gunakan data API langsung bila mencakup setidaknya dua tahun berbeda
    const distinctYears = new Set(apiRows.map((r) => r.asOf.slice(0, 4)));
    if (distinctYears.size >= 2) return apiRows;

    // 過年度バンドル CSV にフォールバック（全国合計のみ）
    // Fall back to bundled historical CSV (nationwide totals only)
    // Fallback ke CSV historis bundel (hanya total nasional)
    if (this.historicalFallback && !params.prefecture) {
      const historical = await this.historicalFallback.fetchSswStatsTimeSeries(params);
      if (historical.length >= 2) return historical;
      if (historical.length === 1 && apiRows.length === 0) return historical;
    }

    return apiRows;
  }

  async fetchSswStats(params: {
    industry: string;
    prefecture?: string | undefined;
  }): Promise<SswStatsRow[]> {
    try {
      // e-Stat API タイムアウト（25 秒）— ハング防止
      // e-Stat API timeout (25 seconds) — prevent hangs
      // Timeout API e-Stat (25 detik) — cegah hang
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 25_000);

      // 提供された fetchFn（テスト時はモック）を AbortSignal でラップ
      // Wrap the provided fetchFn (mock in tests) with AbortSignal
      const timedFetch: typeof fetch = async (input, init) => {
        const mergedInit: RequestInit = { ...(init ?? {}), signal: controller.signal };
        return this.fetchFn(input, mergedInit);
      };
      const timedClient = new EStatClient({ appId: this.appId, fetchFn: timedFetch });
      const response = await timedClient.getStatsData(this.statsDataId);
      clearTimeout(timeoutId);
      const values = response.GET_STATS_DATA.STATISTICAL_DATA?.DATA_INF?.VALUE ?? [];

      const rows: SswStatsRow[] = [];
      const today = new Date().toISOString().slice(0, 10);

      for (const item of values) {
        const attrs = item.$;
        // e-Stat 応答の属性キーは統計表ごとに異なるため、可能な属性名を試みる
        // Attribute keys vary per statistics table; try possible attribute names
        // Kunci atribut bervariasi per tabel statistik; coba nama atribut yang mungkin
        const prefCode = attrs["@area"] ?? attrs["@cat01"] ?? "";
        const industryCode = attrs["@cat02"] ?? attrs["@cat03"] ?? "";
        const valueStr = attrs.$ ?? attrs["@value"] ?? "0";

        const prefName = ESTAT_PREF_CODE_MAP[prefCode] ?? prefCode;
        const industryName = ESTAT_INDUSTRY_CODE_MAP[industryCode] ?? industryCode;
        const count = Number.parseInt(valueStr.replace(/,/g, ""), 10);

        if (!prefName || !industryName || Number.isNaN(count)) continue;

        rows.push({
          prefecture: prefName,
          industry: industryName,
          count,
          asOf: attrs["@time"]?.slice(0, 10) ?? today,
        });
      }

      // 鮮度記録 / Record freshness / Catat kesegaran
      freshnessTracker.recordFetch("estatSsw");

      // 分野・都道府県フィルタ適用 / Apply industry and prefecture filter
      return rows.filter((r) => {
        if (r.industry !== params.industry) return false;
        if (params.prefecture && r.prefecture !== params.prefecture) return false;
        return true;
      });
    } catch (err) {
      // Slack 通知（設定済みの場合） / Slack notification (if configured) / Notifikasi Slack (jika dikonfigurasi)
      const notifier = getSlackNotifier();
      if (notifier) {
        void notifier.notifyFetchFailure({
          dataSource: "estatSsw",
          error: err instanceof Error ? err.message : String(err),
          timestamp: new Date().toISOString(),
          fallbackUsed: "CSV",
        });
      }
      return this.csvFallback.fetchSswStats(params);
    }
  }

  async fetchLaborStats(params: {
    industry: string;
    prefecture?: string | undefined;
  }): Promise<LaborStats[]> {
    // 労働力統計は CSV ベースの推計値を引き続き使用
    // Continue using CSV-based estimated values for labor statistics
    // Terus gunakan nilai estimasi berbasis CSV untuk statistik angkatan kerja
    return this.csvFallback.fetchLaborStats(params);
  }

  async fetchSupportOrgStats(params: {
    prefecture?: string | undefined;
  }): Promise<SupportOrgStats[]> {
    // 支援機関統計は内部データベースを使用（Phase D で 連携予定）
    // Support org statistics use internal database (integration planned for Phase D)
    // Statistik organisasi pendukung menggunakan database internal (integrasi database direncanakan di Phase D)
    return this.csvFallback.fetchSupportOrgStats(params);
  }
}
