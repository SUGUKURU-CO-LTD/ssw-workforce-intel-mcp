import type { SswStatsRow } from "../types/intel.js";

/**
 * 労働統計データの取得ポート。
 * Port for fetching labor statistics data.
 * Port untuk mengambil data statistik ketenagakerjaan.
 */
export interface LaborStats {
  prefecture: string;
  totalWorkers: number;
  agriculturalWorkers: number;
  ageOver60Rate: number;
  /** 対象産業の就業者数（任意） / Industry-specific worker count (optional) */
  industryWorkers?: number;
}

/**
 * 支援機関データの取得ポート。
 * Port for fetching support organization data.
 * Port untuk mengambil data organisasi pendukung.
 */
export interface SupportOrgStats {
  prefecture: string;
  registeredOrgCount: number;
  populationPerOrg: number;
  /** 都道府県総人口（任意） / Total prefecture population (optional) */
  population?: number;
}

/**
 * Intel エンジンが外部データソースからデータを取得するためのポート。
 * Port interface for the Intel engine to fetch data from external sources.
 * Antarmuka port untuk mesin Intel mengambil data dari sumber eksternal.
 *
 * 本番: EStatDataFetcher（e-Stat API 経由）
 * MVP: CsvDataFetcher（bundled CSV）
 * テスト: FakeDataFetcher（in-memory）
 */
export interface DataFetcher {
  fetchSswStats(params: {
    industry?: string | undefined;
    prefecture?: string | undefined;
  }): Promise<SswStatsRow[]>;
  fetchLaborStats(params: {
    industry: string;
    prefecture?: string | undefined;
  }): Promise<LaborStats[]>;
  fetchSupportOrgStats(params: { prefecture?: string | undefined }): Promise<SupportOrgStats[]>;
  /**
   * 年度指定で SSW 在留者統計の時系列データを取得する（任意実装）。
   * Fetch SSW stats time series for a year range (optional).
   * Mengambil data deret waktu statistik SSW untuk rentang tahun (opsional).
   */
  fetchSswStatsTimeSeries?(params: {
    industry: string;
    prefecture?: string | undefined;
    fromYear: number;
    toYear: number;
  }): Promise<SswStatsRow[]>;
}
