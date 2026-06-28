/**
 * 在留資格別賃金・産業別賃金・業界×勤続年数別賃金の bundled CSV を読み込む fetcher。
 * Fetcher that loads bundled CSV for wage by visa-status / industry / industry × tenure.
 * Fetcher yang memuat CSV bundel upah per status visa / industri / industri × masa kerja.
 *
 * 厚生労働省「賃金構造基本統計調査」の値を年次・産業別に手動キュレーションした
 * CSV を読み込みます。e-Stat API はデータセットごとに statsDataId が異なり、また
 * 表（外国人労働者第1表など）の APPI 提供が安定しないため、再現性を優先して
 * バンドル CSV を一次データソースとして採用しています。
 *
 * Loads hand-curated CSVs derived from MHLW's "Basic Survey on Wage Structure".
 * The e-Stat API uses a different statsDataId per dataset and the foreign-workers
 * tables are not consistently exposed, so we prioritize reproducibility by treating
 * the bundled CSVs as the primary source.
 *
 * Memuat CSV yang dikurasi manual dari MHLW "Survei Dasar Struktur Upah".
 * API e-Stat menggunakan statsDataId yang berbeda per dataset dan tabel pekerja asing
 * tidak diekspos secara konsisten, jadi kami memprioritaskan reproduktifitas dengan
 * memperlakukan CSV yang dibundel sebagai sumber utama.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type {
  TenureBand,
  VisaStatusCategory,
  WageByIndustryRow,
  WageByIndustryTenureRow,
  WageByVisaStatusRow,
} from "../types/intel.js";

const VISA_HISTORICAL_CSV = "../../data/wage-by-visa-historical.csv";
const INDUSTRY_FOREIGN_CSV = "../../data/wage-by-industry-foreign.csv";
const INDUSTRY_TENURE_CSV = "../../data/wage-by-industry-tenure.csv";

const VALID_VISA_STATUS = new Set<string>([
  "total",
  "professional_technical",
  "ssw",
  "status_based",
  "technical_intern",
  "other",
]);

const VALID_TENURE_BANDS = new Set<string>([
  "0",
  "1-4",
  "5-9",
  "10-14",
  "15-19",
  "20-24",
  "25-29",
  "30+",
]);

const TENURE_BAND_SORT_ORDER: Record<TenureBand, number> = {
  "0": 0,
  "1-4": 1,
  "5-9": 2,
  "10-14": 3,
  "15-19": 4,
  "20-24": 5,
  "25-29": 6,
  "30+": 7,
};

/**
 * CSV のクォート付きセルにも対応する単純パーサー。
 * Simple CSV parser that also handles quoted cells.
 * Parser CSV sederhana yang juga menangani sel yang dikutip.
 */
function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let buf = "";
  let inQuote = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuote && line[i + 1] === '"') {
        buf += '"';
        i++;
      } else {
        inQuote = !inQuote;
      }
    } else if (ch === "," && !inQuote) {
      out.push(buf);
      buf = "";
    } else {
      buf += ch;
    }
  }
  out.push(buf);
  return out.map((cell) => cell.trim());
}

/**
 * コメント行・空行・ヘッダー行を除去して各行を分解する。
 * Drops comment, blank, and header lines, returning split cells per row.
 * Membuang baris komentar, kosong, dan header, mengembalikan sel yang dipisah.
 */
function parseCsv(content: string, headerStartsWith: string): string[][] {
  const rows: string[][] = [];
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#")) continue;
    if (line.toLowerCase().startsWith(headerStartsWith.toLowerCase())) continue;
    rows.push(splitCsvLine(line));
  }
  return rows;
}

/**
 * 厚労省「賃金構造基本統計調査」由来のバンドル CSV を読み込んで
 * 在留資格別・産業別・産業×勤続年数別の賃金行を提供する fetcher。
 *
 * Bundled-CSV fetcher derived from MHLW Basic Survey on Wage Structure
 * exposing wage rows by visa-status, by industry, and by industry × tenure.
 *
 * Fetcher CSV bundel dari Survei Dasar Struktur Upah MHLW yang menyajikan
 * baris upah per status visa, per industri, dan per industri × masa kerja.
 */
export class WageBundledCsvFetcher {
  private readonly visaRows: WageByVisaStatusRow[];
  private readonly industryRows: WageByIndustryRow[];
  private readonly industryTenureRows: WageByIndustryTenureRow[];

  constructor(config: { dataDir?: string | undefined } = {}) {
    const baseDir = config.dataDir ?? import.meta.dirname;
    this.visaRows = this.loadVisa(resolve(baseDir, VISA_HISTORICAL_CSV));
    this.industryRows = this.loadIndustry(resolve(baseDir, INDUSTRY_FOREIGN_CSV));
    this.industryTenureRows = this.loadIndustryTenure(resolve(baseDir, INDUSTRY_TENURE_CSV));
    if (
      this.visaRows.length === 0 ||
      this.industryRows.length === 0 ||
      this.industryTenureRows.length === 0
    ) {
      throw new Error("賃金 CSV が空です。 / Wage CSV is empty. / CSV upah kosong.");
    }
  }

  private loadVisa(path: string): WageByVisaStatusRow[] {
    const content = readFileSync(path, "utf-8");
    const rows = parseCsv(content, "year,");
    const out: WageByVisaStatusRow[] = [];
    for (const cells of rows) {
      if (cells.length < 5) continue;
      const year = Number.parseInt(cells[0] ?? "", 10);
      const visaStatus = cells[1] ?? "";
      const monthlyWageYen = Number.parseInt((cells[2] ?? "").replace(/,/g, ""), 10);
      const ageAvgYears = Number.parseFloat(cells[3] ?? "");
      const tenureAvgYears = Number.parseFloat(cells[4] ?? "");
      if (Number.isNaN(year) || Number.isNaN(monthlyWageYen)) continue;
      if (!VALID_VISA_STATUS.has(visaStatus)) continue;
      out.push({
        year,
        visaStatus: visaStatus as VisaStatusCategory,
        monthlyWageYen,
        ageAvgYears: Number.isNaN(ageAvgYears) ? 0 : ageAvgYears,
        tenureAvgYears: Number.isNaN(tenureAvgYears) ? 0 : tenureAvgYears,
        // yoyGrowthRate はエンジン側で算出する（ここではプレースホルダー）。
        // yoyGrowthRate is computed in the engine (placeholder here).
        // yoyGrowthRate dihitung di mesin (placeholder di sini).
        yoyGrowthRate: null,
      });
    }
    return out;
  }

  private loadIndustry(path: string): WageByIndustryRow[] {
    const content = readFileSync(path, "utf-8");
    const rows = parseCsv(content, "industry,");
    const out: WageByIndustryRow[] = [];
    for (const cells of rows) {
      if (cells.length < 5) continue;
      const industry = cells[0] ?? "";
      const monthlyWageYen = Number.parseInt((cells[1] ?? "").replace(/,/g, ""), 10);
      const ageAvgYears = Number.parseFloat(cells[2] ?? "");
      const tenureAvgYears = Number.parseFloat(cells[3] ?? "");
      const year = Number.parseInt(cells[4] ?? "", 10);
      if (!industry || Number.isNaN(monthlyWageYen) || Number.isNaN(year)) continue;
      out.push({
        industry,
        monthlyWageYen,
        estimatedAnnualIncomeYen: monthlyWageYen * 12,
        ageAvgYears: Number.isNaN(ageAvgYears) ? 0 : ageAvgYears,
        tenureAvgYears: Number.isNaN(tenureAvgYears) ? 0 : tenureAvgYears,
        year,
      });
    }
    return out;
  }

  private loadIndustryTenure(path: string): WageByIndustryTenureRow[] {
    const content = readFileSync(path, "utf-8");
    const rows = parseCsv(content, "industry,");
    const out: WageByIndustryTenureRow[] = [];
    for (const cells of rows) {
      if (cells.length < 6) continue;
      const industry = cells[0] ?? "";
      const tenureBand = cells[1] ?? "";
      const monthlyWageYen = Number.parseInt((cells[2] ?? "").replace(/,/g, ""), 10);
      const annualBonusRaw = (cells[3] ?? "").replace(/,/g, "");
      const estAnnualRaw = (cells[4] ?? "").replace(/,/g, "");
      const year = Number.parseInt(cells[5] ?? "", 10);
      if (!industry || Number.isNaN(monthlyWageYen) || Number.isNaN(year)) continue;
      if (!VALID_TENURE_BANDS.has(tenureBand)) continue;
      const annualBonusYen = annualBonusRaw === "" ? null : Number.parseInt(annualBonusRaw, 10);
      const explicitAnnual = estAnnualRaw === "" ? null : Number.parseInt(estAnnualRaw, 10);
      const estimatedAnnualIncomeYen =
        explicitAnnual !== null && !Number.isNaN(explicitAnnual)
          ? explicitAnnual
          : annualBonusYen !== null && !Number.isNaN(annualBonusYen)
            ? monthlyWageYen * 12 + annualBonusYen
            : null;
      out.push({
        industry,
        tenureBand: tenureBand as TenureBand,
        monthlyWageYen,
        annualBonusYen:
          annualBonusYen !== null && !Number.isNaN(annualBonusYen) ? annualBonusYen : null,
        estimatedAnnualIncomeYen,
        year,
      });
    }
    return out;
  }

  /**
   * 在留資格×年次の賃金時系列を返す。
   * Returns wage time series by visa-status × year.
   * Mengembalikan deret waktu upah per status visa × tahun.
   */
  async fetchWageByVisaStatus(params: {
    visaStatus?: VisaStatusCategory | undefined;
    fromYear?: number | undefined;
    toYear?: number | undefined;
  }): Promise<WageByVisaStatusRow[]> {
    const fromYear = params.fromYear ?? Number.NEGATIVE_INFINITY;
    const toYear = params.toYear ?? Number.POSITIVE_INFINITY;
    return this.visaRows
      .filter((r) => {
        if (params.visaStatus && r.visaStatus !== params.visaStatus) return false;
        if (r.year < fromYear || r.year > toYear) return false;
        return true;
      })
      .sort((a, b) =>
        a.year !== b.year ? a.year - b.year : a.visaStatus.localeCompare(b.visaStatus),
      );
  }

  /**
   * 外国人労働者の産業別賃金（最新年または指定年）。
   * Foreign workers' wage by industry (latest year or specified year).
   * Upah pekerja asing per industri (tahun terbaru atau tahun yang ditentukan).
   */
  async fetchWageByIndustry(params: {
    industry?: string | undefined;
    year?: number | undefined;
  }): Promise<WageByIndustryRow[]> {
    const targetYear = params.year ?? this.latestIndustryYear();
    return this.industryRows
      .filter((r) => {
        if (r.year !== targetYear) return false;
        if (params.industry && !r.industry.includes(params.industry)) return false;
        return true;
      })
      .sort((a, b) => b.monthlyWageYen - a.monthlyWageYen);
  }

  /**
   * 一般労働者の業界×勤続年数別賃金。
   * General workers' wage by industry × tenure-band.
   * Upah pekerja umum per industri × kelas masa kerja.
   */
  async fetchWageByIndustryTenure(params: {
    industry?: string | undefined;
    year?: number | undefined;
  }): Promise<WageByIndustryTenureRow[]> {
    const targetYear = params.year ?? this.latestIndustryTenureYear();
    return this.industryTenureRows
      .filter((r) => {
        if (r.year !== targetYear) return false;
        if (params.industry && !r.industry.includes(params.industry)) return false;
        return true;
      })
      .sort(
        (a, b) =>
          a.industry.localeCompare(b.industry) ||
          TENURE_BAND_SORT_ORDER[a.tenureBand] - TENURE_BAND_SORT_ORDER[b.tenureBand],
      );
  }

  /**
   * 在留資格別賃金 CSV の最新年を返す。
   * Returns the latest year present in the visa-status wage CSV.
   * Mengembalikan tahun terbaru yang ada di CSV upah status visa.
   */
  latestVisaStatusYear(): number {
    if (this.visaRows.length === 0) return 0;
    return this.visaRows.reduce((max, r) => (r.year > max ? r.year : max), 0);
  }

  /**
   * 産業別賃金 CSV の最新年を返す。
   * Returns the latest year present in the industry-wage CSV.
   * Mengembalikan tahun terbaru yang ada di CSV upah industri.
   */
  latestIndustryYear(): number {
    if (this.industryRows.length === 0) return 0;
    return this.industryRows.reduce((max, r) => (r.year > max ? r.year : max), 0);
  }

  /**
   * 業界×勤続年数 CSV の最新年を返す。
   * Returns the latest year present in the industry × tenure CSV.
   * Mengembalikan tahun terbaru yang ada di CSV industri × masa kerja.
   */
  latestIndustryTenureYear(): number {
    if (this.industryTenureRows.length === 0) return 0;
    return this.industryTenureRows.reduce((max, r) => (r.year > max ? r.year : max), 0);
  }

  /**
   * 在留資格別 CSV の年範囲（診断用）。
   * Year range present in the visa-status CSV (for diagnostics).
   * Rentang tahun di CSV status visa (untuk diagnostik).
   */
  visaYearRange(): { min: number; max: number } | null {
    if (this.visaRows.length === 0) return null;
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (const r of this.visaRows) {
      if (r.year < min) min = r.year;
      if (r.year > max) max = r.year;
    }
    return { min, max };
  }
}
