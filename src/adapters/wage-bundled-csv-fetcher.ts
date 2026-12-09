/**
 * 在留資格別賃金・産業別賃金・業界×勤続年数別賃金の bundled CSV を読み込む fetcher。
 * Fetcher that loads bundled CSV for wage by visa-status / industry / industry × tenure
 * (updated through MHLW 令和7年 / 2025 Basic Survey on Wage Structure).
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { resolveWageIndustryMapping, type WageInsightsFetcher } from "../core/index.js";
import { freshnessTracker } from "../freshness-tracker.js";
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

function parseCsv(content: string, headerStartsWith: string): string[][] {
  const rows: string[][] = [];
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.toLowerCase().startsWith(headerStartsWith.toLowerCase())) continue;
    rows.push(splitCsvLine(line));
  }
  return rows;
}

export class WageBundledCsvFetcher implements WageInsightsFetcher {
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

  async fetchWageByVisaStatus(params: {
    visaStatus?: VisaStatusCategory | undefined;
    fromYear?: number | undefined;
    toYear?: number | undefined;
  }): Promise<WageByVisaStatusRow[]> {
    freshnessTracker.recordFetch("estatWage");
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

  async fetchWageByIndustry(params: {
    industry?: string | undefined;
    year?: number | undefined;
  }): Promise<WageByIndustryRow[]> {
    freshnessTracker.recordFetch("estatWage");
    const targetYear = params.year ?? this.latestIndustryYear();
    const yearRows = this.industryRows.filter((r) => r.year === targetYear);

    if (!params.industry) {
      return [...yearRows].sort((a, b) => b.monthlyWageYen - a.monthlyWageYen);
    }

    const mapping = resolveWageIndustryMapping(params.industry);
    if (mapping.type === "jsic") {
      const matched = yearRows.filter((r) => r.industry === mapping.jsicCategory);
      if (matched.length > 0) {
        return matched.sort((a, b) => b.monthlyWageYen - a.monthlyWageYen);
      }
      // Fallback to latest year available for this JSIC category if specific year omitted it
      const anyYearMatches = this.industryRows.filter((r) => r.industry === mapping.jsicCategory);
      if (anyYearMatches.length > 0) {
        const latestCatYear = anyYearMatches.reduce((max, r) => (r.year > max ? r.year : max), 0);
        return anyYearMatches
          .filter((r) => r.year === latestCatYear)
          .sort((a, b) => b.monthlyWageYen - a.monthlyWageYen);
      }
    }

    if (mapping.type === "ssw_benchmark") {
      const sswRows = this.visaRows
        .filter((r) => r.visaStatus === "ssw")
        .sort((a, b) => b.year - a.year);
      const bench = sswRows.find((r) => r.year === targetYear) ?? sswRows[0];
      if (bench) {
        return [
          {
            industry: `${mapping.sswIndustry}（特定技能全国平均ベンチマーク / JSIC個別非公表）`,
            monthlyWageYen: bench.monthlyWageYen,
            estimatedAnnualIncomeYen: bench.monthlyWageYen * 12,
            ageAvgYears: bench.ageAvgYears,
            tenureAvgYears: bench.tenureAvgYears,
            year: bench.year,
          },
        ];
      }
    }

    if (mapping.type === "all_industries") {
      return [...yearRows].sort((a, b) => b.monthlyWageYen - a.monthlyWageYen);
    }

    return yearRows
      .filter((r) => r.industry.includes(params.industry!))
      .sort((a, b) => b.monthlyWageYen - a.monthlyWageYen);
  }

  async fetchWageByIndustryTenure(params: {
    industry?: string | undefined;
    year?: number | undefined;
  }): Promise<WageByIndustryTenureRow[]> {
    freshnessTracker.recordFetch("estatWage");
    const targetYear = params.year ?? this.latestIndustryTenureYear();
    const yearRows = this.industryTenureRows.filter((r) => r.year === targetYear);

    const sortTenure = (rows: WageByIndustryTenureRow[]) =>
      [...rows].sort(
        (a, b) =>
          a.industry.localeCompare(b.industry) ||
          TENURE_BAND_SORT_ORDER[a.tenureBand] - TENURE_BAND_SORT_ORDER[b.tenureBand],
      );

    if (!params.industry) {
      return sortTenure(yearRows);
    }

    const mapping = resolveWageIndustryMapping(params.industry);
    const directMatches = yearRows.filter(
      (r) =>
        r.industry.includes(params.industry!) ||
        (mapping.type === "jsic" && r.industry.includes(mapping.jsicCategory)),
    );
    if (directMatches.length > 0) {
      return sortTenure(directMatches);
    }

    // Fall back to "産業計" tenure curve when specific industry cross-tab is not bundled
    return sortTenure(yearRows.filter((r) => r.industry === "産業計"));
  }

  latestVisaStatusYear(): number {
    if (this.visaRows.length === 0) return 0;
    return this.visaRows.reduce((max, r) => (r.year > max ? r.year : max), 0);
  }

  latestIndustryYear(): number {
    if (this.industryRows.length === 0) return 0;
    return this.industryRows.reduce((max, r) => (r.year > max ? r.year : max), 0);
  }

  latestIndustryTenureYear(): number {
    if (this.industryTenureRows.length === 0) return 0;
    return this.industryTenureRows.reduce((max, r) => (r.year > max ? r.year : max), 0);
  }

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
