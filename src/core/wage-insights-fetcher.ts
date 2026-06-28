/**
 * 外国人労働者賃金 / 業界×勤続年数別賃金を取得するポート。
 * Port for fetching wage data: foreign workers (by visa-status / industry) and
 * general workers (by industry × tenure bracket).
 *
 * Port untuk mengambil data upah: pekerja asing (per status visa / industri) dan
 * pekerja umum (per industri × kelas masa kerja).
 *
 * 実装は src/adapters/wage-bundled-csv-fetcher.ts に配置する。
 * Implementation: src/adapters/wage-bundled-csv-fetcher.ts.
 */

import type {
  VisaStatusCategory,
  WageByIndustryRow,
  WageByIndustryTenureRow,
  WageByVisaStatusRow,
} from "../types/intel.js";

/**
 * 外国人賃金・業界×勤続年数賃金のフェッチャー。
 * Fetcher for foreign wage and industry × tenure wage data.
 * Fetcher untuk data upah pekerja asing dan industri × masa kerja.
 */
export interface WageInsightsFetcher {
  /**
   * 在留資格×年次の賃金時系列を返す。yoyGrowthRate は呼び出し側で算出する想定。
   * Returns wage time series by visa-status × year. Caller computes YoY.
   * Mengembalikan deret waktu upah per status visa × tahun. Pemanggil menghitung YoY.
   */
  fetchWageByVisaStatus(params: {
    visaStatus?: VisaStatusCategory | undefined;
    fromYear?: number | undefined;
    toYear?: number | undefined;
  }): Promise<WageByVisaStatusRow[]>;

  /**
   * 外国人労働者の産業別賃金（最新年または指定年）。
   * Foreign workers' wage by industry (latest year or specified year).
   * Upah pekerja asing per industri (tahun terbaru atau tahun yang ditentukan).
   */
  fetchWageByIndustry(params: {
    industry?: string | undefined;
    year?: number | undefined;
  }): Promise<WageByIndustryRow[]>;

  /**
   * 一般労働者の業界×勤続年数別賃金（CSV bundled）。
   * General workers' wage by industry × tenure-band.
   * Upah pekerja umum per industri × kelas masa kerja.
   */
  fetchWageByIndustryTenure(params: {
    industry?: string | undefined;
    year?: number | undefined;
  }): Promise<WageByIndustryTenureRow[]>;

  /**
   * 各 CSV の最新年（診断・キャッシュキー用）。
   * Latest year per CSV (for diagnostics / cache keys).
   * Tahun terbaru per CSV (untuk diagnostik / cache keys).
   */
  latestVisaStatusYear(): number;
  latestIndustryYear(): number;
  latestIndustryTenureYear(): number;
}
