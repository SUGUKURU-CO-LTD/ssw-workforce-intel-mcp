/**
 * Public MCP JP Gateway クライアント。
 * call_registered_mcp 経由で各子 MCP サーバーにアクセスする。
 *
 * Public MCP JP Gateway client.
 * Accesses child MCP servers via call_registered_mcp.
 *
 * Klien Gateway MCP JP Publik.
 * Mengakses server MCP anak melalui call_registered_mcp.
 */

/**
 * ゲートウェイ呼び出し結果。
 * Gateway call result.
 * Hasil pemanggilan gateway.
 */
export interface GatewayCallResult {
  success: boolean;
  data: unknown;
  error?: string;
  attribution?: {
    source: string;
    license: string;
  };
}

/**
 * クライアント設定。
 * Client configuration.
 * Konfigurasi klien.
 */
export interface PublicMcpJpClientConfig {
  gatewayUrl: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * Public MCP JP Gateway の HTTP クライアント。
 * HTTP client for the Public MCP JP Gateway.
 * Klien HTTP untuk Gateway MCP JP Publik.
 */
export class PublicMcpJpClient {
  private readonly gatewayUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(config: PublicMcpJpClientConfig) {
    this.gatewayUrl = config.gatewayUrl.replace(/\/+$/, "");
    this.fetchFn = config.fetchFn ?? globalThis.fetch;
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  /**
   * 法人番号 API で法人情報を検索する。
   * Search corporate information via the Corporate Number API.
   * Mencari informasi perusahaan melalui API Nomor Badan Hukum.
   */
  async searchCorporateNumber(params: {
    name?: string;
    corporateNumber?: string;
    prefecture?: string;
  }): Promise<GatewayCallResult> {
    return this.callRegisteredMcp({
      server: "corporate-number",
      toolName: "search_corporate",
      arguments: params,
    });
  }

  /**
   * J-Grants 補助金を検索する。
   * Search subsidies via J-Grants.
   * Mencari subsidi melalui J-Grants.
   */
  async searchSubsidies(params: {
    keyword: string;
    category?: string;
    status?: "accepting" | "closed" | "all";
  }): Promise<GatewayCallResult> {
    return this.callRegisteredMcp({
      server: "jgrants",
      toolName: "search_subsidies",
      arguments: params,
    });
  }

  /**
   * JP Bids 入札情報を検索する。
   * Search bid information via JP Bids.
   * Mencari informasi lelang melalui JP Bids.
   */
  async searchBids(params: {
    keyword: string;
    organization?: string;
    dateFrom?: string;
  }): Promise<GatewayCallResult> {
    return this.callRegisteredMcp({
      server: "jp-bids",
      toolName: "search_bids",
      arguments: params,
    });
  }

  /**
   * AgriOps 農業統計を取得する。
   * Get agricultural statistics from AgriOps.
   * Mendapatkan statistik pertanian dari AgriOps.
   */
  async getAgriStats(params: {
    prefecture?: string;
    municipality?: string;
    metric?: string;
  }): Promise<GatewayCallResult> {
    return this.callRegisteredMcp({
      server: "agriops",
      toolName: "get_agri_stats",
      arguments: params,
    });
  }

  /**
   * 汎用 call_registered_mcp 呼び出し。
   * Generic call_registered_mcp invocation.
   * Pemanggilan call_registered_mcp generik.
   */
  async callRegisteredMcp(params: {
    server: string;
    toolName: string;
    arguments: Record<string, unknown>;
  }): Promise<GatewayCallResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchFn(`${this.gatewayUrl}/call_registered_mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          server: params.server,
          tool_name: params.toolName,
          arguments: params.arguments,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        return {
          success: false,
          data: null,
          error: `Gateway returned HTTP ${response.status}: ${response.statusText}`,
        };
      }

      const body = (await response.json()) as Record<string, unknown>;
      const attr = extractAttribution(body);
      const result: GatewayCallResult = { success: true, data: body.data ?? body.result ?? body };
      if (attr) result.attribution = attr;
      return result;
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") {
        return {
          success: false,
          data: null,
          error: `Gateway request timed out after ${this.timeoutMs}ms`,
        };
      }
      const message = err instanceof Error ? err.message : String(err);
      return {
        success: false,
        data: null,
        error: `Gateway request failed: ${message}`,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * レスポンスボディから帰属情報を抽出する。
 * Extract attribution from response body.
 * Mengekstrak atribusi dari body respons.
 */
function extractAttribution(
  body: Record<string, unknown>,
): GatewayCallResult["attribution"] | undefined {
  const attr = body.attribution as Record<string, unknown> | undefined;
  if (attr && typeof attr.source === "string" && typeof attr.license === "string") {
    return { source: attr.source, license: attr.license };
  }
  return undefined;
}
