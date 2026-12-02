/**
 * 市町村別農業産出額・地方出入国在留管理局別審査処理日数 Fetcher。
 * Municipality-level agricultural hub & regional ISA COE/change processing time fetcher.
 */

import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { freshnessTracker } from "../freshness-tracker.js";
import type {
  DatasetMetadata,
  IsaCoeProcessingDays,
  IsaCoeProcessingSnapshot,
  MunicipalityAgriHub,
  MunicipalityAgriHubSnapshot,
} from "../types/intel-datasets.js";

const DEFAULT_DATA_DIR = resolve(import.meta.dirname ?? ".", "../../data");

export interface RawMunicipalityRecord {
  municipality: string;
  municipalityCode: string;
  prefecture: string;
  prefCode: string;
  agriculturalOutputOkuYen: number;
  livestockSharePct: number;
  primaryCrops: string[];
  seasonalityProfile: string;
  lat: number;
  lng: number;
  year: number;
}

interface MunicipalitiesFile {
  year: number;
  municipalities: RawMunicipalityRecord[];
}

export interface RegionalBureauInfo {
  bureau: string;
  officialName: string;
  coeAvgDays: number;
  statusChangeAvgDays: number;
  renewalAvgDays: number;
  febAprPeakBufferDays: number;
  isEstimatedRegionalAdjustment: boolean;
  jurisdictionPrefectures: string[];
}

interface IsaCoeProcessingFile {
  asOf: string;
  nationalBaseline: {
    ssw1: { coeDays: number; statusChangeDays: number; renewalDays: number };
    ssw2: { coeDays: number; statusChangeDays: number; renewalDays: number };
  };
  febAprPeakBufferDays: number;
  bureaus: Array<{
    bureau: string;
    officialName: string;
    coeAvgDays: number;
    statusChangeAvgDays: number;
    renewalAvgDays: number;
    isEstimatedRegionalAdjustment: boolean;
    jurisdictionPrefectures: string[];
  }>;
}

interface AdapterDatasetMetadata extends DatasetMetadata {
  isFallback?: boolean;
  isSynthetic?: boolean;
  fallbackReason?: string;
}

const DEFAULT_BUREAU_FALLBACK: RegionalBureauInfo = {
  bureau: "東京",
  officialName: "東京出入国在留管理局",
  coeAvgDays: 58.2,
  statusChangeAvgDays: 63.0,
  renewalAvgDays: 39.7,
  febAprPeakBufferDays: 15,
  isEstimatedRegionalAdjustment: true,
  jurisdictionPrefectures: [],
};

let cachedProcessingFile: IsaCoeProcessingFile | null = null;

function loadIsaProcessingFileSync(dataDir = DEFAULT_DATA_DIR): IsaCoeProcessingFile | null {
  if (cachedProcessingFile && dataDir === DEFAULT_DATA_DIR) {
    return cachedProcessingFile;
  }
  try {
    const raw = readFileSync(resolve(dataDir, "isa-coe-processing-days.json"), "utf-8");
    const parsed = JSON.parse(raw) as IsaCoeProcessingFile;
    if (dataDir === DEFAULT_DATA_DIR) {
      cachedProcessingFile = parsed;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * 都道府県名から管轄の地方出入国在留管理局および標準審査処理日数を取得する。
 * Resolve the regional Immigration Services Bureau and average COE/status-change processing days for a prefecture.
 */
export function getRegionalImmigrationBureau(
  prefecture: string,
  dataDir = DEFAULT_DATA_DIR,
): RegionalBureauInfo {
  const data = loadIsaProcessingFileSync(dataDir);
  if (!data) {
    return DEFAULT_BUREAU_FALLBACK;
  }
  const normalized = prefecture.trim();
  const matched =
    data.bureaus.find((b) => b.jurisdictionPrefectures.includes(normalized)) ??
    data.bureaus.find((b) => b.bureau === "東京") ??
    data.bureaus[0];
  if (!matched) {
    return DEFAULT_BUREAU_FALLBACK;
  }
  freshnessTracker.recordFetch("isaProcessingTimes");
  return {
    ...matched,
    febAprPeakBufferDays: data.febAprPeakBufferDays,
  };
}

export class MunicipalityAgriFetcher {
  private readonly dataDir: string;

  constructor(config?: { dataDir?: string }) {
    this.dataDir = config?.dataDir ?? DEFAULT_DATA_DIR;
  }

  async fetchMunicipalityHubs(params?: {
    prefecture?: string;
    municipality?: string;
    crop?: string;
    minOutputMillionYen?: number;
  }): Promise<MunicipalityAgriHubSnapshot & { details: RawMunicipalityRecord[] }> {
    const now = new Date().toISOString();
    const today = now.slice(0, 10);

    try {
      const filePath = resolve(this.dataDir, "production-stats/municipalities-2024.json");
      const raw = await readFile(filePath, "utf-8");
      const data = JSON.parse(raw) as MunicipalitiesFile;

      let records = [...data.municipalities];
      if (params?.prefecture) {
        records = records.filter((m) => m.prefecture === params.prefecture);
      }
      if (params?.municipality) {
        records = records.filter((m) => m.municipality === params.municipality);
      }
      if (params?.crop) {
        const crop = params.crop;
        records = records.filter((m) => m.primaryCrops.some((c) => c.includes(crop)));
      }
      if (params?.minOutputMillionYen !== undefined) {
        const minOku = params.minOutputMillionYen / 100;
        records = records.filter((m) => m.agriculturalOutputOkuYen >= minOku);
      }

      const rows: MunicipalityAgriHub[] = records.map((m, idx) => ({
        prefecture: m.prefecture,
        prefCode: m.prefCode,
        municipality: m.municipality,
        municipalityCode: m.municipalityCode,
        outputMillionYen: Math.round(m.agriculturalOutputOkuYen * 100),
        nationalRank: idx + 1,
        dominantCrops: m.primaryCrops,
        livestockShare: Number((m.livestockSharePct / 100).toFixed(3)),
        year: m.year,
      }));

      freshnessTracker.recordFetch("municipalityAgri");
      const metadata: AdapterDatasetMetadata = {
        sourceId: "maff-agriculture-output",
        fetchedAt: now,
        periodStart: `${data.year}-01-01`,
        periodEnd: `${data.year}-12-31`,
        snapshotVersion: `${data.year}-municipalities`,
        rowCount: rows.length,
        isFallback: false,
        isSynthetic: false,
      };
      return { metadata, rows, details: records };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      const metadata: AdapterDatasetMetadata = {
        sourceId: "maff-agriculture-output",
        fetchedAt: now,
        periodStart: today,
        periodEnd: today,
        snapshotVersion: `empty-${today}`,
        rowCount: 0,
        isFallback: true,
        isSynthetic: false,
        fallbackReason: reason,
      };
      return { metadata, rows: [], details: [] };
    }
  }

  async fetchIsaProcessingDays(params?: {
    prefecture?: string;
    bureau?: string;
    applicationType?: "coe_ssw1" | "change_ssw1" | "renewal_ssw1";
  }): Promise<IsaCoeProcessingSnapshot & { febAprPeakBufferDays: number }> {
    const now = new Date().toISOString();
    const today = now.slice(0, 10);

    try {
      const filePath = resolve(this.dataDir, "isa-coe-processing-days.json");
      const raw = await readFile(filePath, "utf-8");
      const data = JSON.parse(raw) as IsaCoeProcessingFile;
      const period = data.asOf.slice(0, 7);

      let bureaus = data.bureaus;
      if (params?.prefecture) {
        const pref = params.prefecture;
        bureaus = bureaus.filter((b) => b.jurisdictionPrefectures.includes(pref));
      }
      if (params?.bureau) {
        bureaus = bureaus.filter((b) => b.bureau === params.bureau);
      }

      const appTypes: Array<"coe_ssw1" | "change_ssw1" | "renewal_ssw1"> = params?.applicationType
        ? [params.applicationType]
        : ["coe_ssw1", "change_ssw1", "renewal_ssw1"];

      const rows: IsaCoeProcessingDays[] = [];
      for (const b of bureaus) {
        for (const appType of appTypes) {
          const avgProcessingDays =
            appType === "coe_ssw1"
              ? b.coeAvgDays
              : appType === "change_ssw1"
                ? b.statusChangeAvgDays
                : b.renewalAvgDays;
          rows.push({
            bureau: b.bureau,
            coveredPrefectures: b.jurisdictionPrefectures,
            applicationType: appType,
            avgProcessingDays,
            minProcessingDays: Math.max(21, Math.round(avgProcessingDays * 0.75)),
            maxProcessingDays: Math.round(avgProcessingDays + data.febAprPeakBufferDays),
            period,
            sourceUrl: "https://www.moj.go.jp/isa/applications/resources/nyuukokukanri07_00140.html",
          });
        }
      }

      freshnessTracker.recordFetch("isaProcessingTimes");
      const metadata: AdapterDatasetMetadata = {
        sourceId: "isa-coe-processing-times",
        fetchedAt: now,
        periodStart: `${period}-01`,
        periodEnd: data.asOf,
        snapshotVersion: data.asOf,
        rowCount: rows.length,
        isFallback: false,
        isSynthetic: false,
      };
      return { metadata, rows, febAprPeakBufferDays: data.febAprPeakBufferDays };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      const metadata: AdapterDatasetMetadata = {
        sourceId: "isa-coe-processing-times",
        fetchedAt: now,
        periodStart: today,
        periodEnd: today,
        snapshotVersion: `empty-${today}`,
        rowCount: 0,
        isFallback: true,
        isSynthetic: false,
        fallbackReason: reason,
      };
      return { metadata, rows: [], febAprPeakBufferDays: 15 };
    }
  }

  getBureauForPrefecture(prefecture: string): RegionalBureauInfo {
    return getRegionalImmigrationBureau(prefecture, this.dataDir);
  }
}
