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

/**
 * e-Stat API レートリミッター。1リクエスト/秒のスロットリング。
 * Rate limiter for e-Stat API. Throttles to 1 request per second.
 * Rate limiter untuk API e-Stat. Membatasi 1 permintaan per detik.
 */
export class EStatRateLimiter {
  private lastRequestTime = 0;
  private readonly minIntervalMs: number;

  constructor(requestsPerSecond = 1) {
    this.minIntervalMs = 1000 / requestsPerSecond;
  }

  /**
   * 次のリクエストスロットが空くまで待機する。
   * Wait until the next request slot is available.
   * Menunggu sampai slot permintaan berikutnya tersedia.
   */
  async waitForSlot(): Promise<void> {
    const now = Date.now();
    const elapsed = now - this.lastRequestTime;
    if (elapsed < this.minIntervalMs) {
      await new Promise((resolve) => setTimeout(resolve, this.minIntervalMs - elapsed));
    }
    this.lastRequestTime = Date.now();
  }
}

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
            VALUE: z
              .array(
                z.object({
                  $: z.record(z.string()),
                }),
              )
              .optional(),
          })
          .optional(),
      })
      .optional(),
  }),
});
export type EStatResponse = z.infer<typeof EStatResponseSchema>;

export interface EStatClientConfig {
  appId: string;
  baseUrl?: string | undefined;
  fetchFn?: typeof fetch | undefined;
  /** リクエスト/秒の上限（デフォルト 1） / Max requests per second (default 1) / Maks permintaan per detik (default 1) */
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

  async getStatsData(statsDataId: string, params?: Record<string, string>): Promise<EStatResponse> {
    await this.rateLimiter.waitForSlot();
    const url = new URL(`${this.baseUrl}/json/getStatsData`);
    url.searchParams.set("appId", this.appId);
    url.searchParams.set("statsDataId", statsDataId);
    if (params) {
      for (const [key, value] of Object.entries(params)) {
        url.searchParams.set(key, value);
      }
    }

    const response = await this.fetchFn(url.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
    });

    if (!response.ok) {
      throw new EStatClientError(`e-Stat API returned ${response.status}`, response.status);
    }

    const json: unknown = await response.json();
    const parsed = EStatResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new EStatClientError("e-Stat response schema validation failed", 0);
    }

    if (parsed.data.GET_STATS_DATA.RESULT.STATUS !== 0) {
      throw new EStatClientError(
        parsed.data.GET_STATS_DATA.RESULT.ERROR_MSG ?? "Unknown e-Stat error",
        parsed.data.GET_STATS_DATA.RESULT.STATUS,
      );
    }

    return parsed.data;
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
