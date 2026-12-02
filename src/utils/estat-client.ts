import { z } from "zod";

/**
 * e-Stat API（政府統計総合窓口）クライアント。
 * Client for the e-Stat API (Japanese Government Statistics Portal).
 * Klien untuk API e-Stat (Portal Statistik Pemerintah Jepang).
 *
 * appId は環境変数 ESTAT_APP_ID から取得する。
 * API ドキュメント: https://www.e-stat.go.jp/api/
 */

const ESTAT_BASE_URL = "https://api.e-stat.go.jp/rest/3.0/app";
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;

/**
 * e-Stat の数値文字列（カンマ区切りや秘匿記号 "-", "***", "x" 等）をパースする。
 * Parse an e-Stat numeric string (handling commas and suppression markers like "-", "***", "x").
 */
export function parseEStatNumericValue(val?: string): number | null {
  if (val === undefined || val === null) return null;
  const trimmed = String(val).trim();
  if (
    trimmed === "" ||
    trimmed === "-" ||
    trimmed === "***" ||
    trimmed === "…" ||
    trimmed === "..." ||
    trimmed.toLowerCase() === "x"
  ) {
    return null;
  }
  const normalized = trimmed.replace(/,/g, "");
  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

/**
 * e-Stat API レートリミッター。直列化キューで同時並列呼び出し時も間隔を保証する。
 * Rate limiter for e-Stat API using a serialized promise queue so concurrent bursts respect minIntervalMs.
 */
export class EStatRateLimiter {
  private lastRequestTime = 0;
  private readonly minIntervalMs: number;
  private queue: Promise<void> = Promise.resolve();

  constructor(requestsPerSecond = 1) {
    this.minIntervalMs = 1000 / Math.max(0.1, requestsPerSecond);
  }

  /**
   * 次のリクエストスロットが空くまで待機する。
   * Wait until the next request slot is available.
   */
  async waitForSlot(): Promise<void> {
    const slot = this.queue.then(async () => {
      const now = Date.now();
      const elapsed = now - this.lastRequestTime;
      if (elapsed < this.minIntervalMs) {
        await new Promise((resolve) => setTimeout(resolve, this.minIntervalMs - elapsed));
      }
      this.lastRequestTime = Date.now();
    });
    this.queue = slot.catch(() => {});
    return slot;
  }
}

/**
 * 実 e-Stat REST v3.0 JSON の VALUE 要素スキーマ。
 * Real e-Stat REST v3.0 VALUE item schema: top-level @area/@cat01/@time attributes and `$` numeric string.
 */
export const EStatValueItemSchema = z
  .object({
    $: z.string(),
    "@area": z.string().optional(),
    "@cat01": z.string().optional(),
    "@cat02": z.string().optional(),
    "@cat03": z.string().optional(),
    "@cat04": z.string().optional(),
    "@time": z.string().optional(),
    "@unit": z.string().optional(),
    "@tab": z.string().optional(),
  })
  .passthrough();
export type EStatValueItem = z.infer<typeof EStatValueItemSchema>;

export const EStatResponseSchema = z.object({
  GET_STATS_DATA: z.object({
    RESULT: z.object({
      STATUS: z.number(),
      ERROR_MSG: z.string().optional(),
    }),
    STATISTICAL_DATA: z
      .object({
        DATA_INF: z
          .object({
            VALUE: z.preprocess(
              (v) => (v === undefined ? undefined : Array.isArray(v) ? v : [v]),
              z.array(EStatValueItemSchema).optional(),
            ),
          })
          .optional(),
      })
      .optional(),
  }),
});
export type EStatResponse = z.infer<typeof EStatResponseSchema>;

const EStatTextNodeSchema = z.union([
  z.string(),
  z.object({ $: z.string().optional() }).passthrough(),
]);

function extractEStatText(node: z.infer<typeof EStatTextNodeSchema> | undefined): string {
  if (!node) return "";
  if (typeof node === "string") return node;
  return node.$ ?? "";
}

const RawTableInfSchema = z
  .object({
    "@id": z.string(),
    STAT_NAME: EStatTextNodeSchema.optional(),
    TITLE: EStatTextNodeSchema.optional(),
    SURVEY_DATE: z.union([z.string(), z.number()]).optional(),
    OPEN_DATE: z.string().optional(),
    UPDATED_DATE: z.string().optional(),
    STATISTICS_NAME: z.string().optional(),
  })
  .passthrough();

export const EStatStatsListResponseSchema = z.object({
  GET_STATS_LIST: z.object({
    RESULT: z.object({
      STATUS: z.number(),
      ERROR_MSG: z.string().optional(),
    }),
    DATALIST_INF: z
      .object({
        NUMBER: z.union([z.number(), z.string()]).optional(),
        TABLE_INF: z.preprocess(
          (v) => (v === undefined ? undefined : Array.isArray(v) ? v : [v]),
          z.array(RawTableInfSchema).optional(),
        ),
      })
      .optional(),
  }),
});

export interface EStatTableSummary {
  id: string;
  statName: string;
  title: string;
  surveyDate: string;
  openDate: string;
  updatedDate: string;
}

export interface EStatStatsListResult {
  totalCount: number;
  tables: EStatTableSummary[];
}

const RawClassItemSchema = z
  .object({
    "@code": z.string(),
    "@name": z.string(),
    "@level": z.string().optional(),
    "@unit": z.string().optional(),
    "@parentCode": z.string().optional(),
  })
  .passthrough();

const RawClassObjSchema = z
  .object({
    "@id": z.string(),
    "@name": z.string(),
    CLASS: z.preprocess(
      (v) => (v === undefined ? undefined : Array.isArray(v) ? v : [v]),
      z.array(RawClassItemSchema).optional(),
    ),
  })
  .passthrough();

export const EStatMetaInfoResponseSchema = z.object({
  GET_META_INFO: z.object({
    RESULT: z.object({
      STATUS: z.number(),
      ERROR_MSG: z.string().optional(),
    }),
    METADATA_INF: z
      .object({
        TABLE_INF: RawTableInfSchema.optional(),
        CLASS_INF: z
          .object({
            CLASS_OBJ: z.preprocess(
              (v) => (v === undefined ? undefined : Array.isArray(v) ? v : [v]),
              z.array(RawClassObjSchema).optional(),
            ),
          })
          .optional(),
      })
      .optional(),
  }),
});

export interface EStatClassEntry {
  code: string;
  name: string;
  level?: string | undefined;
  unit?: string | undefined;
}

export interface EStatClassObject {
  id: string;
  name: string;
  classes: EStatClassEntry[];
}

export interface EStatMetaInfoResult {
  statsDataId: string;
  title: string;
  classObjects: EStatClassObject[];
}

export interface EStatClientConfig {
  appId: string;
  baseUrl?: string | undefined;
  fetchFn?: typeof fetch | undefined;
  /** リクエスト/秒の上限（デフォルト 1） / Max requests per second (default 1) */
  requestsPerSecond?: number | undefined;
}

export class EStatClient {
  private readonly appId: string;
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly rateLimiter: EStatRateLimiter;

  constructor(config: EStatClientConfig) {
    this.appId = config.appId;
    this.baseUrl = config.baseUrl ?? ESTAT_BASE_URL;
    this.fetchFn = config.fetchFn ?? fetch;
    this.rateLimiter = new EStatRateLimiter(config.requestsPerSecond ?? 1);
  }

  private async fetchJson(url: URL): Promise<unknown> {
    await this.rateLimiter.waitForSlot();
    const response = await this.fetchFn(url.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(DEFAULT_REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new EStatClientError(`e-Stat API returned ${response.status}`, response.status);
    }

    return response.json();
  }

  async getStatsData(statsDataId: string, params?: Record<string, string>): Promise<EStatResponse> {
    const url = new URL(`${this.baseUrl}/json/getStatsData`);
    url.searchParams.set("appId", this.appId);
    url.searchParams.set("statsDataId", statsDataId);
    if (params) {
      for (const [key, value] of Object.entries(params)) {
        url.searchParams.set(key, value);
      }
    }

    const json = await this.fetchJson(url);
    const parsed = EStatResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new EStatClientError("e-Stat response schema validation failed", 0);
    }

    const status = parsed.data.GET_STATS_DATA.RESULT.STATUS;
    if (status !== 0 && status !== 1) {
      throw new EStatClientError(
        parsed.data.GET_STATS_DATA.RESULT.ERROR_MSG ?? "Unknown e-Stat error",
        status,
      );
    }

    return parsed.data;
  }

  /**
   * 政府統計コードや検索語から最新の統計表 ID を動的に検索する。
   * Dynamically discover e-Stat table IDs by statsCode or searchWord.
   */
  async getStatsList(params: {
    statsCode?: string;
    searchWord?: string;
    limit?: number;
  }): Promise<EStatStatsListResult> {
    const url = new URL(`${this.baseUrl}/json/getStatsList`);
    url.searchParams.set("appId", this.appId);
    url.searchParams.set("lang", "J");
    if (params.statsCode) url.searchParams.set("statsCode", params.statsCode);
    if (params.searchWord) url.searchParams.set("searchWord", params.searchWord);
    if (params.limit !== undefined) url.searchParams.set("limit", String(params.limit));

    const json = await this.fetchJson(url);
    const parsed = EStatStatsListResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new EStatClientError("e-Stat getStatsList schema validation failed", 0);
    }

    const result = parsed.data.GET_STATS_LIST.RESULT;
    if (result.STATUS === 1) {
      return { totalCount: 0, tables: [] };
    }
    if (result.STATUS !== 0) {
      throw new EStatClientError(result.ERROR_MSG ?? "Unknown e-Stat getStatsList error", result.STATUS);
    }

    const inf = parsed.data.GET_STATS_LIST.DATALIST_INF;
    const rawTables = inf?.TABLE_INF ?? [];
    const tables: EStatTableSummary[] = rawTables
      .map((t) => ({
        id: t["@id"],
        statName: extractEStatText(t.STAT_NAME),
        title: extractEStatText(t.TITLE),
        surveyDate: String(t.SURVEY_DATE ?? ""),
        openDate: t.OPEN_DATE ?? "",
        updatedDate: t.UPDATED_DATE ?? "",
      }))
      .sort((a, b) => (b.surveyDate || b.openDate).localeCompare(a.surveyDate || a.openDate));

    const totalCount = Number(inf?.NUMBER ?? tables.length) || tables.length;
    return { totalCount, tables };
  }

  /**
   * 指定統計表のメタ情報（@area / @cat01 / @time 等の分類コード体系）を取得する。
   * Fetch metadata (class objects and dimension codes) for a statsDataId.
   */
  async getMetaInfo(statsDataId: string): Promise<EStatMetaInfoResult> {
    const url = new URL(`${this.baseUrl}/json/getMetaInfo`);
    url.searchParams.set("appId", this.appId);
    url.searchParams.set("statsDataId", statsDataId);
    url.searchParams.set("lang", "J");

    const json = await this.fetchJson(url);
    const parsed = EStatMetaInfoResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new EStatClientError("e-Stat getMetaInfo schema validation failed", 0);
    }

    const result = parsed.data.GET_META_INFO.RESULT;
    if (result.STATUS !== 0) {
      throw new EStatClientError(result.ERROR_MSG ?? "Unknown e-Stat getMetaInfo error", result.STATUS);
    }

    const meta = parsed.data.GET_META_INFO.METADATA_INF;
    const rawClasses = meta?.CLASS_INF?.CLASS_OBJ ?? [];
    const classObjects: EStatClassObject[] = rawClasses.map((co) => ({
      id: co["@id"],
      name: co["@name"],
      classes: (co.CLASS ?? []).map((c) => ({
        code: c["@code"],
        name: c["@name"],
        level: c["@level"],
        unit: c["@unit"],
      })),
    }));

    return {
      statsDataId: meta?.TABLE_INF?.["@id"] ?? statsDataId,
      title: extractEStatText(meta?.TABLE_INF?.TITLE),
      classObjects,
    };
  }
}

export class EStatClientError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message);
    this.name = "EStatClientError";
  }
}
