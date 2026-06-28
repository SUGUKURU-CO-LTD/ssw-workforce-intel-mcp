/**
 * 国籍別特定技能在留者統計 Fetcher。
 * e-Stat API から国籍次元付きの在留者統計を取得する。
 *
 * Nationality-specific SSW Resident Statistics Fetcher.
 * Retrieves resident statistics with nationality dimension from e-Stat API.
 *
 * Fetcher Statistik Penduduk SSW berdasarkan Kewarganegaraan.
 * Mengambil statistik penduduk dengan dimensi kewarganegaraan dari API e-Stat.
 */

import { EStatClient } from "../utils/index.js";
import { ESTAT_INDUSTRY_CODE_MAP, ESTAT_PREF_CODE_MAP } from "./estat-ssw-fetcher.js";

// 国籍統計のソース識別子
// Source identifier for nationality statistics
// Identifier sumber untuk statistik kewarganegaraan
const SOURCE_ID = "moj-ssw-residents-by-nationality";

// e-Stat テーブル ID（在留者数の国籍軸を含むテーブル）
// e-Stat table ID (table with nationality axis for resident count)
// ID tabel e-Stat (tabel dengan sumbu kewarganegaraan untuk jumlah penduduk)
const ESTAT_NATIONALITY_STATS_ID = "0003448237";

// 国籍コードマッピング（e-Stat コード → 国籍名）
// Nationality code mapping (e-Stat code → nationality name)
// Pemetaan kode kewarganegaraan (kode e-Stat → nama kewarganegaraan)
export const ESTAT_NATIONALITY_CODE_MAP: Record<string, string> = {
  "100": "インドネシア",
  "101": "ベトナム",
  "102": "フィリピン",
  "103": "中国",
  "104": "ミャンマー",
  "105": "タイ",
  "106": "カンボジア",
  "107": "ネパール",
  "108": "モンゴル",
  "109": "スリランカ",
  "110": "バングラデシュ",
  "111": "ウズベキスタン",
  "199": "その他",
};

// 逆引きマップ: 国籍名 → e-Stat コード
// Reverse map: nationality name → e-Stat code
// Peta terbalik: nama kewarganegaraan → kode e-Stat
const NATIONALITY_NAME_TO_CODE: Record<string, string> = Object.fromEntries(
  Object.entries(ESTAT_NATIONALITY_CODE_MAP).map(([code, name]) => [name, code]),
);

export interface NationalityResidentRow {
  prefecture: string;
  prefCode: string;
  industry: string;
  nationality: string;
  count: number;
  asOf: string;
}

export interface NationalityResidentSnapshot {
  metadata: {
    sourceId: string;
    fetchedAt: string;
    periodStart: string;
    periodEnd: string;
    snapshotVersion: string;
    rowCount: number;
  };
  rows: NationalityResidentRow[];
}

/**
 * 都道府県コード（5桁 e-Stat）→ 2桁コード変換。
 * Convert 5-digit e-Stat code to 2-digit prefecture code.
 * Konversi kode e-Stat 5 digit ke kode prefektur 2 digit.
 */
function estatCodeToPrefCode(code: string): string {
  return code.slice(0, 2);
}

export class NationalityResidentFetcher {
  private readonly client: EStatClient;

  constructor(config: { appId: string; fetchFn?: typeof fetch }) {
    this.client = new EStatClient({
      appId: config.appId,
      fetchFn: config.fetchFn,
    });
  }

  /**
   * e-Stat から国籍別在留者統計を取得し、フィルタして返す。
   * Fetch nationality-specific resident stats from e-Stat and return filtered results.
   * Mengambil statistik penduduk berdasarkan kewarganegaraan dari e-Stat dan mengembalikan hasil yang difilter.
   */
  async fetch(params: {
    nationality?: string;
    industry?: string;
    prefecture?: string;
  }): Promise<NationalityResidentSnapshot> {
    const now = new Date().toISOString();
    const today = now.slice(0, 10);

    try {
      const queryParams: Record<string, string> = {};
      if (params.nationality) {
        const natCode = NATIONALITY_NAME_TO_CODE[params.nationality];
        if (natCode) {
          queryParams.cdCat03 = natCode;
        }
      }

      const response = await this.client.getStatsData(
        ESTAT_NATIONALITY_STATS_ID,
        Object.keys(queryParams).length > 0 ? queryParams : undefined,
      );
      const values = response.GET_STATS_DATA.STATISTICAL_DATA?.DATA_INF?.VALUE ?? [];

      const rows: NationalityResidentRow[] = [];

      for (const item of values) {
        const attrs = item.$;
        const prefCodeEstat = attrs["@area"] ?? attrs["@cat01"] ?? "";
        const industryCode = attrs["@cat02"] ?? "";
        const nationalityCode = attrs["@cat03"] ?? attrs["@cat04"] ?? "";
        const valueStr = attrs.$ ?? attrs["@value"] ?? "0";

        const prefName = ESTAT_PREF_CODE_MAP[prefCodeEstat] ?? "";
        const industryName = ESTAT_INDUSTRY_CODE_MAP[industryCode] ?? "";
        const nationalityName = ESTAT_NATIONALITY_CODE_MAP[nationalityCode] ?? nationalityCode;
        const count = Number.parseInt(valueStr.replace(/,/g, ""), 10);

        if (!prefName || !industryName || Number.isNaN(count)) continue;

        if (params.industry && industryName !== params.industry) continue;
        if (params.prefecture && prefName !== params.prefecture) continue;
        if (params.nationality && nationalityName !== params.nationality) continue;

        rows.push({
          prefecture: prefName,
          prefCode: estatCodeToPrefCode(prefCodeEstat),
          industry: industryName,
          nationality: nationalityName,
          count,
          asOf: attrs["@time"]?.slice(0, 10) ?? today,
        });
      }

      return {
        metadata: {
          sourceId: SOURCE_ID,
          fetchedAt: now,
          periodStart: today,
          periodEnd: today,
          snapshotVersion: today,
          rowCount: rows.length,
        },
        rows,
      };
    } catch (_err) {
      // エラー時は空のスナップショットを返す
      // Return empty snapshot on error
      // Mengembalikan snapshot kosong saat terjadi kesalahan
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
