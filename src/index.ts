import type { IntelDataFetchers } from "./core/index.js";
import { PublicMcpJpClient } from "./utils/public-mcp-jp-client.js";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { CsvDataFetcher } from "./adapters/csv-data-fetcher.js";
import { EStatSswFetcher } from "./adapters/estat-ssw-fetcher.js";
import { ManualExamStatsFetcher } from "./adapters/exam-stats-fetcher.js";
import { GcsCacheStore } from "./adapters/gcs-cache-store.js";
import { JobOpeningStatsFetcherImpl } from "./adapters/job-opening-stats-fetcher.js";
import { MinimumWageBundledCsvFetcher } from "./adapters/minimum-wage-bundled-csv-fetcher.js";
import { MojResidentStatsFetcher } from "./adapters/moj-resident-stats-fetcher.js";
import { NationalityResidentFetcher } from "./adapters/nationality-resident-fetcher.js";
import { ManualProductionStatsFetcher } from "./adapters/production-stats-fetcher.js";
import { SupportOrgRegistryFetcherImpl } from "./adapters/support-org-registry-fetcher.js";
import { WageBundledCsvFetcher } from "./adapters/wage-bundled-csv-fetcher.js";
import { WageStatsFetcherImpl } from "./adapters/wage-stats-fetcher.js";
import { initSlackNotifier } from "./alerts/slack-notifier.js";
import { freshnessTracker } from "./freshness-tracker.js";
import { logger } from "./logging/pino-logger.js";
import { handleMcpRequest, startSessionReaper, stopSessionReaper } from "./mcp-http.js";
import { createMcpServer, UI_URIS } from "./mcp-server.js";

/**
 * Workforce Intel — Cloud Run エントリポイント。
 * Workforce Intel — Cloud Run entry point.
 * Workforce Intel — Titik masuk Cloud Run.
 *
 * データ取得の優先順位:
 *   1. InMemoryCache (L1) — プロセス内、最速
 *   2. GcsCacheStore (L2) — Cloud Run インスタンス間共有、24h TTL
 *   3. EStatSswFetcher   — e-Stat API（失敗時は CsvDataFetcher にフォールバック）
 *   4. v2 Fetcher 群      — 試験・在留者・求人・賃金を個別 fetcher で取得
 *
 * Data fetch priority:
 *   1. InMemoryCache (L1) — in-process, fastest
 *   2. GcsCacheStore (L2) — shared across Cloud Run instances, 24h TTL
 *   3. EStatSswFetcher   — e-Stat API (falls back to CsvDataFetcher on failure)
 *   4. v2 fetcher suite   — individual fetchers for exam/resident/job-opening/wage
 *
 * Prioritas pengambilan data:
 *   1. InMemoryCache (L1) — dalam proses, tercepat
 *   2. GcsCacheStore (L2) — dibagikan antar instance Cloud Run, TTL 24 jam
 *   3. EStatSswFetcher   — API e-Stat (fallback ke CsvDataFetcher jika gagal)
 *   4. Suite fetcher v2   — fetcher individu untuk ujian/penduduk/lowongan/upah
 */

const PORT = Number(process.env.PORT ?? process.env.PORT ?? "8081");
const HOST = process.env.HOST ?? "0.0.0.0";
const ESTAT_APP_ID = process.env.ESTAT_APP_ID ?? "";
const GCS_CACHE_BUCKET = process.env.GCS_CACHE_BUCKET ?? "";
const SLACK_WEBHOOK_URL = process.env.SLACK_WEBHOOK_URL ?? "";
const INTEL_MCP_BEARER_TOKEN = process.env.INTEL_MCP_BEARER_TOKEN ?? "";

// Slack 通知初期化（Webhook URL が設定されている場合のみ）
// Initialize Slack notifier (only when Webhook URL is configured)
// Inisialisasi notifikasi Slack (hanya jika URL Webhook dikonfigurasi)
if (SLACK_WEBHOOK_URL) {
  initSlackNotifier({ webhookUrl: SLACK_WEBHOOK_URL });
}

const dataFetcher = ESTAT_APP_ID
  ? new EStatSswFetcher({ appId: ESTAT_APP_ID })
  : new CsvDataFetcher();

const gcsStore = GCS_CACHE_BUCKET ? new GcsCacheStore({ bucketName: GCS_CACHE_BUCKET }) : null;

/**
 * v2 Fetcher 群を構築する。e-Stat API キーが設定されている場合のみ有効。
 * Build v2 fetcher collection. Active only when e-Stat API key is configured.
 * Membangun koleksi fetcher v2. Aktif hanya saat kunci API e-Stat dikonfigurasi.
 */
function buildDataFetchers(): IntelDataFetchers | null {
  if (!ESTAT_APP_ID) return null;
  return {
    residents: new MojResidentStatsFetcher({ appId: ESTAT_APP_ID }),
    exams: new ManualExamStatsFetcher(),
    wages: new WageStatsFetcherImpl({ appId: ESTAT_APP_ID }),
    jobOpenings: new JobOpeningStatsFetcherImpl({ appId: ESTAT_APP_ID }),
    production: new ManualProductionStatsFetcher(),
    supportOrgs: new SupportOrgRegistryFetcherImpl(),
  };
}

const dataFetchers = buildDataFetchers();

// 農業産出額 Fetcher（CSV モードでも常に有効）。
// Agricultural output fetcher (always active even in CSV mode).
// Fetcher output pertanian (selalu aktif bahkan dalam mode CSV).
const productionStatsFetcher = new ManualProductionStatsFetcher();

// 登録支援機関 Fetcher（CSV モードでも常に実 registry を使用）。
// Support organization fetcher (always uses real registry even in CSV mode).
// Fetcher organisasi pendukung (selalu menggunakan registry nyata bahkan dalam mode CSV).
const supportOrgRegistryFetcher = new SupportOrgRegistryFetcherImpl();

// 国籍別在留者 Fetcher（e-Stat API キーが設定されている場合のみ有効）
// Nationality resident fetcher (active only when e-Stat API key is configured)
// Fetcher penduduk berdasarkan kewarganegaraan (aktif hanya saat kunci API e-Stat dikonfigurasi)
const nationalityFetcher = ESTAT_APP_ID
  ? new NationalityResidentFetcher({ appId: ESTAT_APP_ID })
  : null;

// Public MCP JP Gateway クライアント（環境変数が設定されている場合のみ有効）
// Public MCP JP Gateway client (active only when env var is configured)
// Klien Gateway MCP JP Publik (aktif hanya saat variabel lingkungan dikonfigurasi)
const PUBLIC_MCP_JP_GATEWAY_URL = process.env.PUBLIC_MCP_JP_GATEWAY_URL ?? "";
const gatewayClient = PUBLIC_MCP_JP_GATEWAY_URL
  ? new PublicMcpJpClient({ gatewayUrl: PUBLIC_MCP_JP_GATEWAY_URL })
  : null;

// 賃金インサイト Fetcher（バンドル CSV のみ。常に有効）。
// Wage-insights fetcher (bundled CSV only; always active).
// Fetcher wawasan upah (hanya CSV bundel; selalu aktif).
const wageInsightsFetcher = (() => {
  try {
    return new WageBundledCsvFetcher();
  } catch (err) {
    logger.error({ err }, "WageBundledCsvFetcher の初期化に失敗 (賃金インサイト無効化)");
    return null;
  }
})();

// 最低賃金 Fetcher（バンドル CSV のみ。常に有効）。
// Minimum wage fetcher (bundled CSV only; always active).
// Fetcher upah minimum (hanya CSV bundel; selalu aktif).
const minimumWageFetcher = (() => {
  try {
    return new MinimumWageBundledCsvFetcher();
  } catch (err) {
    logger.error({ err }, "MinimumWageBundledCsvFetcher の初期化に失敗 (最低賃金プレミアム無効化)");
    return null;
  }
})();

const startedAt = Date.now();

export const app = new Hono();

app.get("/", (c) =>
  c.json({
    service: "ssw-workforce-intel-mcp",
    status: "ok",
    mcp: "/mcp",
    discovery: "/.well-known/mcp.json",
    auth: INTEL_MCP_BEARER_TOKEN ? "bearer" : "none",
  }),
);

app.get("/health", (c) =>
  c.json({
    ok: true,
    service: "ssw-workforce-intel-mcp",
    version: "0.1.0",
    uptime_seconds: Math.floor((Date.now() - startedAt) / 1000),
    mcpReady: true,
    estatConfigured: Boolean(ESTAT_APP_ID),
    gcsCacheConfigured: Boolean(GCS_CACHE_BUCKET),
    gatewayConfigured: Boolean(PUBLIC_MCP_JP_GATEWAY_URL),
    wageInsightsConfigured: Boolean(wageInsightsFetcher),
    productionStatsConfigured: Boolean(productionStatsFetcher),
    minimumWageConfigured: Boolean(minimumWageFetcher),
    supportOrgRegistryConfigured: Boolean(supportOrgRegistryFetcher),
    dataSources: freshnessTracker.getAllStatuses(),
  }),
);

app.get("/.well-known/mcp.json", (c) =>
  c.json({
    schema_version: "2025-12-draft",
    name: "ssw-workforce-intel-mcp",
    version: "0.1.0",
    description:
      "特定技能在留者の労働力市場分析を提供する MCP サーバー。" +
      "MCP server providing workforce market analysis for Specified Skilled Workers. " +
      "Server MCP yang menyediakan analisis pasar tenaga kerja untuk Pekerja Terampil Khusus.",
    transports: [{ type: "streamable_http", url: "/mcp" }],
    capabilities: {
      tools: true,
      resources: true,
      prompts: true,
      completions: true,
      logging: true,
    },
    ui_resources: Object.values(UI_URIS),
  }),
);

app.use("/mcp", async (c, next) => {
  if (!INTEL_MCP_BEARER_TOKEN) {
    return next();
  }

  const authorization = c.req.header("Authorization") ?? "";
  const expected = `Bearer ${INTEL_MCP_BEARER_TOKEN}`;
  if (authorization !== expected) {
    return c.json(
      {
        error: "unauthorized",
        message:
          "Authorization Bearer token is required for MCP access. Set the token in your MCP client headers.",
      },
      401,
    );
  }

  return next();
});

app.all("/mcp", async (c) =>
  handleMcpRequest(c, () =>
    createMcpServer(
      dataFetcher,
      gcsStore,
      dataFetchers,
      nationalityFetcher,
      gatewayClient,
      { isCsvFallback: !ESTAT_APP_ID },
      wageInsightsFetcher,
      minimumWageFetcher,
      supportOrgRegistryFetcher,
      productionStatsFetcher,
    ),
  ),
);

if (process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1])) {
  startSessionReaper();

  serve({ fetch: app.fetch, port: PORT, hostname: HOST }, () => {
    logger.info({ port: PORT, host: HOST, version: "0.1.0" }, "ssw-workforce-intel-mcp started");
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "shutting down gracefully");
    stopSessionReaper();
    // Hono のサーバーは close を持たないので、process.exit で終了
    // Hono server does not expose close(), so we exit the process
    process.exit(0);
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));

  // 未処理エラーは握りつぶさず必ずログに残す（過去にサイレントクラッシュが発生したため）。
  // Surface uncaught errors via the logger; a previous silent crash caused localhost:8081
  // to disappear without leaving a trace in the MCP client logs.
  // Pastikan error tidak tertangkap selalu di-log (mencegah silent crash seperti sebelumnya).
  process.on("unhandledRejection", (reason, promise) => {
    logger.error({ err: reason, promise: String(promise) }, "unhandledRejection (kept alive)");
  });
  process.on("uncaughtException", (err, origin) => {
    logger.error({ err, origin }, "uncaughtException (kept alive)");
  });
}
