/**
 * データソース鮮度トラッカー。各データソースの最終取得時刻を記録する。
 * Data source freshness tracker. Records last fetch time for each data source.
 * Pelacak kesegaran sumber data. Mencatat waktu pengambilan terakhir untuk setiap sumber data.
 */

export interface DataSourceStatus {
  /** 最終取得時刻 / Last fetched timestamp / Waktu pengambilan terakhir */
  lastFetched: string | null;
  /** 経過時間（分） / Age in minutes / Umur dalam menit */
  ageMinutes: number | null;
  /** 古くなったか / Whether stale / Apakah sudah basi */
  stale: boolean;
}

// 鮮度閾値（分） / Staleness threshold in minutes / Ambang batas kedaluwarsa dalam menit
const STALE_THRESHOLD_MINUTES: Record<string, number> = {
  estatSsw: 1440,
  estatJobOpening: 1440,
  estatWage: 4320,
  estatResident: 1440,
  supportOrgRegistry: 10080,
  examStats: 43200,
};

const DEFAULT_STALE_THRESHOLD_MINUTES = 1440;

export class DataSourceFreshnessTracker {
  private readonly lastFetchTimes = new Map<string, Date>();
  private readonly bundledSources = new Set<string>();

  /**
   * データ取得成功を記録する。
   * Record a successful fetch for a data source.
   * Mencatat pengambilan yang berhasil untuk sumber data.
   */
  recordFetch(sourceId: string): void {
    this.lastFetchTimes.set(sourceId, new Date());
  }

  /**
   * バンドル済み公式スナップショットの読み込みを記録する（24時間経過後も stale: true にならない）。
   * Record a bundled official snapshot load so /health does not report false-alarm stale: true.
   */
  recordBundledLoad(sourceId: string): void {
    this.bundledSources.add(sourceId);
    if (!this.lastFetchTimes.has(sourceId)) {
      this.lastFetchTimes.set(sourceId, new Date());
    }
  }

  /**
   * 指定データソースの鮮度ステータスを返す。
   * Returns freshness status for a given data source.
   * Mengembalikan status kesegaran untuk sumber data tertentu.
   */
  getStatus(sourceId: string): DataSourceStatus {
    const lastFetch = this.lastFetchTimes.get(sourceId);
    if (!lastFetch) {
      return { lastFetched: null, ageMinutes: null, stale: true };
    }

    const ageMs = Date.now() - lastFetch.getTime();
    const ageMinutes = Math.floor(ageMs / 60_000);
    const threshold = STALE_THRESHOLD_MINUTES[sourceId] ?? DEFAULT_STALE_THRESHOLD_MINUTES;

    return {
      lastFetched: lastFetch.toISOString(),
      ageMinutes,
      stale: this.bundledSources.has(sourceId) ? false : ageMinutes > threshold,
    };
  }

  /**
   * 全データソースの鮮度ステータスを返す。
   * Returns freshness status for all tracked data sources.
   * Mengembalikan status kesegaran untuk semua sumber data yang dilacak.
   */
  getAllStatuses(): Record<string, DataSourceStatus> {
    const allSourceIds = new Set([
      ...Object.keys(STALE_THRESHOLD_MINUTES).filter(
        (id) =>
          (id !== "estatJobOpening" && id !== "estatResident") ||
          this.lastFetchTimes.has(id) ||
          this.bundledSources.has(id),
      ),
      ...this.lastFetchTimes.keys(),
      ...this.bundledSources,
    ]);

    const result: Record<string, DataSourceStatus> = {};
    for (const sourceId of allSourceIds) {
      result[sourceId] = this.getStatus(sourceId);
    }
    return result;
  }
}

// シングルトンインスタンス / Singleton instance / Instance singleton
export const freshnessTracker = new DataSourceFreshnessTracker();
