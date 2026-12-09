/**
 * 各データセット種別の型付き Fetcher インターフェース。
 * 実装は adapters ディレクトリに配置する。
 *
 * Typed fetcher interfaces for each dataset type.
 * Implementations are placed in the adapters directory.
 *
 * Antarmuka fetcher bertipe untuk setiap jenis dataset.
 * Implementasi ditempatkan di direktori adapters.
 */

import type {
  ExamStatsSnapshot,
  JobOpeningStatsSnapshot,
  ProductionStatsSnapshot,
  ResidentStatsSnapshot,
  SupportOrgRegistrySnapshot,
  WageStatsSnapshot,
} from "../types/intel-datasets.js";

/**
 * 在留者統計 Fetcher。
 * Resident statistics fetcher.
 * Fetcher statistik penduduk.
 */
export interface ResidentStatsFetcher {
  fetch(params: {
    industry?: string;
    prefecture?: string;
    asOf?: string;
  }): Promise<ResidentStatsSnapshot>;
}

/**
 * 試験統計 Fetcher。
 * Exam statistics fetcher.
 * Fetcher statistik ujian.
 */
export interface ExamStatsFetcher {
  fetch(params: {
    industry?: string;
    country?: string;
    period?: string;
  }): Promise<ExamStatsSnapshot>;
}

/**
 * 賃金統計 Fetcher。
 * Wage statistics fetcher.
 * Fetcher statistik upah.
 */
export interface WageStatsFetcher {
  fetch(params: {
    industry?: string;
    prefecture?: string;
    year?: number;
  }): Promise<WageStatsSnapshot>;
}

/**
 * 有効求人統計 Fetcher。
 * Job opening statistics fetcher.
 * Fetcher statistik lowongan kerja.
 */
export interface JobOpeningStatsFetcher {
  fetch(params: {
    industry?: string;
    prefecture?: string;
    month?: string;
  }): Promise<JobOpeningStatsSnapshot>;
}

/**
 * 生産高統計 Fetcher。
 * Production statistics fetcher.
 * Fetcher statistik produksi.
 */
export interface ProductionStatsFetcher {
  fetch(params: {
    industry?: string;
    prefecture?: string;
    year?: number;
  }): Promise<ProductionStatsSnapshot>;
}

/**
 * 登録支援機関 Fetcher。
 * Support organization registry fetcher.
 * Fetcher registri organisasi pendukung.
 */
export interface SupportOrgRegistryFetcher {
  fetch(params: { prefecture?: string; industry?: string }): Promise<SupportOrgRegistrySnapshot>;
}

/**
 * すべての Fetcher を集約するインターフェース。
 * IntelEngine v2 はこのインターフェースを受け取る。
 *
 * Aggregated fetcher interface for all dataset types.
 * IntelEngine v2 receives this interface.
 *
 * Antarmuka fetcher gabungan untuk semua jenis dataset.
 * IntelEngine v2 menerima antarmuka ini.
 */
export interface IntelDataFetchers {
  residents?: ResidentStatsFetcher;
  exams: ExamStatsFetcher;
  wages?: WageStatsFetcher;
  jobOpenings?: JobOpeningStatsFetcher;
  production: ProductionStatsFetcher;
  supportOrgs: SupportOrgRegistryFetcher;
}
