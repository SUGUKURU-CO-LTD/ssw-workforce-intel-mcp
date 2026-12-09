import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  EDITION_METADATA,
  InMemoryCache,
  type IntelDataFetchers,
  resolveMcpEdition,
  TieredCacheStore,
} from "./core/index.js";
import { PublicMcpJpClient } from "./utils/public-mcp-jp-client.js";
import { serve } from "@hono/node-server";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { type Context, Hono, type Next } from "hono";
import { A2UI_MIME_TYPE, A2UI_VERSION } from "./a2ui/schema.js";
import { registerA2uiHttpRoutes } from "./a2ui/http-routes.js";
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
import {
  checkRateLimit,
  getClientIp,
  isAllowedOrigin,
  isPublicOpenCorsMode,
  verifyBearerToken,
  withCorsHeaders,
} from "./http-security.js";
import { logger } from "./logging/pino-logger.js";
import { handleMcpRequest, startSessionReaper, stopSessionReaper } from "./mcp-http.js";
import { createMcpServer, UI_URIS } from "./mcp-server.js";
import { registerPublicSubmissionRoutes } from "./public-submission.js";
import { A2UI_DISCOVERY_URIS } from "./resources/a2ui-resources.js";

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

const PORT = Number(process.env.PORT ?? "8081");
const HOST = process.env.HOST ?? "0.0.0.0";
const ESTAT_APP_ID = process.env.ESTAT_APP_ID ?? "";
const GCS_CACHE_BUCKET = process.env.GCS_CACHE_BUCKET ?? "";
const SLACK_WEBHOOK_URL = process.env.SLACK_WEBHOOK_URL ?? "";
const INTEL_MCP_BEARER_TOKEN = process.env.INTEL_MCP_BEARER_TOKEN ?? "";
const MCP_EDITION = resolveMcpEdition();
const EDITION_META = EDITION_METADATA[MCP_EDITION];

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
// プロセス共通の LRU L1 キャッシュ（全セッションで共有）
// Shared process-level LRU L1 cache (shared across all MCP sessions)
const sharedL1Cache = new InMemoryCache({ maxEntries: 500 });
const sharedCacheStore = gcsStore ? new TieredCacheStore(sharedL1Cache, gcsStore) : sharedL1Cache;

/**
 * v2 Fetcher 群を構築する。バンドル済みローカルフェッチャー（exams/production/supportOrgs）は常に有効化し、
 * e-Stat API キーが設定されている場合はライブフェッチャー（residents/wages/jobOpenings）を追加する。
 */
function buildDataFetchers(): IntelDataFetchers {
  return {
    ...(ESTAT_APP_ID
      ? {
          residents: new MojResidentStatsFetcher({ appId: ESTAT_APP_ID }),
          wages: new WageStatsFetcherImpl({ appId: ESTAT_APP_ID }),
          jobOpenings: new JobOpeningStatsFetcherImpl({ appId: ESTAT_APP_ID }),
        }
      : {}),
    exams: new ManualExamStatsFetcher(),
    production: new ManualProductionStatsFetcher(),
    supportOrgs: new SupportOrgRegistryFetcherImpl(),
  };
}

const dataFetchers = buildDataFetchers();

if (!ESTAT_APP_ID) {
  for (const bundledSourceId of [
    "estatSsw",
    "estatWage",
    "supportOrgRegistry",
    "examStats",
    "agriCensus2025",
    "mhlwMinimumWage",
    "maffProduction",
    "municipalityAgri",
    "isaProcessingTimes",
  ]) {
    freshnessTracker.recordBundledLoad(bundledSourceId);
  }
}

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
// Wage-insights fetcher (bundled CSV only; always active by default).
// Fetcher wawasan upah (hanya CSV bundel; selalu aktif secara default).
const wageInsightsFetcher = (() => {
  try {
    return new WageBundledCsvFetcher();
  } catch {
    return new WageBundledCsvFetcher({ dataDir: resolve(process.cwd(), "src/adapters") });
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

function getRequestHost(c: Context): string | undefined {
  return (
    c.req.header("x-forwarded-host")?.split(",")[0]?.trim() ||
    c.req.header("host")?.trim() ||
    undefined
  );
}

function resolveRequestOrigin(c: Context): string | null {
  const host = getRequestHost(c);
  if (host) {
    const forwardedProto = c.req.header("x-forwarded-proto")?.split(",")[0]?.trim();
    const proto =
      forwardedProto ||
      (host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https");
    return `${proto}://${host}`;
  }
  try {
    return new URL(c.req.url).origin;
  } catch {
    return null;
  }
}

for (const publicDiscoveryPath of [
  "/health",
  "/.well-known/mcp.json",
  "/.well-known/openai-apps-challenge",
  "/privacy",
  "/terms",
  "/docs",
  "/docs/",
  "/docs/claude-code",
  "/docs/claude-code/",
  "/docs/claude-api",
  "/docs/claude-api/",
] as const) {
  app.options(publicDiscoveryPath, () =>
    new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Accept, Authorization",
        "Access-Control-Max-Age": "86400",
      },
    }),
  );
}

if (MCP_EDITION === "public") {
  registerPublicSubmissionRoutes(app);
}

app.get("/", async (c) => {
  const acceptLower = (c.req.header("accept") ?? "").toLowerCase();
  if (c.req.header("mcp-session-id") || acceptLower.includes("text/event-stream")) {
    let mcpResponse: Response | undefined;
    const blocked = await mcpSecurityMiddleware(c, async () => {
      mcpResponse = await mcpRouteHandler(c);
    });
    return blocked ?? mcpResponse!;
  }
  c.header("Access-Control-Allow-Origin", "*");
  return c.json({
    service: EDITION_META.serverName,
    edition: MCP_EDITION,
    status: "ok",
    mcp: "/mcp",
    discovery: "/.well-known/mcp.json",
    privacy: "/privacy",
    terms: "/terms",
    auth: INTEL_MCP_BEARER_TOKEN ? "bearer" : "none",
  });
});

app.get("/health", (c) => {
  c.header("Access-Control-Allow-Origin", "*");
  return c.json({
    ok: true,
    service: EDITION_META.serverName,
    edition: MCP_EDITION,
    version: "1.0.0",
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
  });
});

app.get("/.well-known/mcp.json", (c) => {
  c.header("Access-Control-Allow-Origin", "*");
  const baseOrigin = resolveRequestOrigin(c);
  const mcpUrl = baseOrigin ? `${baseOrigin}/mcp` : "/mcp";
  return c.json({
    schema_version: "2025-12-draft",
    name: EDITION_META.serverName,
    title: EDITION_META.displayTitle,
    title_en: EDITION_META.displayTitleEn,
    version: "1.0.0",
    description:
      MCP_EDITION === "public"
        ? "全国47都道府県・特定技能19分野の外国人雇用統計、令和8年度最低賃金・賃金相場、派遣単価・法定マージン試算データ。[EN] Japan foreign workforce stats, FY2026 wages & pricing data."
        : "特定技能在留者の労働力市場分析を提供する MCP サーバー。" +
          "MCP server providing workforce market analysis for Specified Skilled Workers. " +
          "Server MCP yang menyediakan analisis pasar tenaga kerja untuk Pekerja Terampil Khusus.",
    privacy_policy: "/privacy",
    terms_of_service: "/terms",
    ...(baseOrigin
      ? {
          privacy_policy_url: `${baseOrigin}/privacy`,
          terms_of_service_url: `${baseOrigin}/terms`,
          documentation_url: `${baseOrigin}/docs`,
          endpoint: mcpUrl,
        }
      : {}),
    authentication: {
      type: INTEL_MCP_BEARER_TOKEN ? "bearer" : "none",
    },
    transports: [{ type: "streamable_http", url: mcpUrl }],
    capabilities: {
      tools: true,
      resources: true,
      prompts: true,
      completions: true,
    },
    ui_resources: Object.values(UI_URIS).filter((uri) => uri.startsWith("ui://")),
    a2ui_resources: [...A2UI_DISCOVERY_URIS],
    a2ui_endpoints: {
      version: A2UI_VERSION,
      mime_type: A2UI_MIME_TYPE,
      catalog: "/a2ui/catalog",
      surface: "/a2ui/surface",
      action: "/a2ui/action",
    },
  });
});

app.get("/.well-known/openai-apps-challenge", (c) => {
  c.header("Access-Control-Allow-Origin", "*");
  const token = (process.env.OPENAI_APPS_CHALLENGE ?? "").trim();
  if (token) {
    return c.text(token, 200);
  }
  return c.json({ error: "not_configured" }, 404);
});

app.get("/privacy", (c) => {
  c.header("Access-Control-Allow-Origin", "*");
  return c.html(`<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>プライバシーポリシー / Privacy Policy — ${EDITION_META.displayTitle} / ${EDITION_META.displayTitleEn}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 820px; margin: 2rem auto; padding: 0 1.25rem; line-height: 1.65; color: #1f2937; }
    h1, h2 { color: #111827; }
    .lang { border-top: 1px solid #e5e7eb; margin-top: 2rem; padding-top: 1.5rem; }
  </style>
</head>
<body>
  <h1>プライバシーポリシー / Privacy Policy</h1>
  <p><strong>サービス / Service:</strong> ${EDITION_META.displayTitle} / ${EDITION_META.displayTitleEn} (<code>${EDITION_META.serverName}</code>)</p>
  <section lang="ja">
    <h2>日本語</h2>
    <ul>
      <li><strong>個人情報の取り扱い:</strong> 個人情報を入力しないでください。各ツールはパスポート番号・在留カード番号・マイナンバー・インドネシア NIK・電話番号・メールアドレスなどの検知対象に一致する入力を拒否します。アクセス頻度の制御に接続元IPアドレスをメモリ上で使用することがあります。Google Cloud Runは、時刻・応答ステータス・接続元IPアドレスなどのリクエスト情報をCloud Loggingに記録する場合があります。</li>
      <li><strong>ログの利用と保持:</strong> アクセス頻度の制御、稼働監視、障害調査にリクエスト情報を使用します。運用ログには、接続時にランダムに発行したセッション識別子が含まれる場合があります。基盤提供者のGoogle Cloudと、当社の権限を持つ運用担当者が必要な範囲で取り扱います。本番プロジェクトのCloud Loggingに保存されたリクエストログと運用ログは30日間保持されます。</li>
      <li><strong>利用者による管理:</strong> MCPの接続先クライアントから終了リクエスト（<code>DELETE /mcp</code>）を送信すると、メモリ上のセッションが終了します。データの取り扱いや記録の確認・削除のご相談は<a href="https://sugu-kuru.co.jp/contact">お問い合わせ窓口</a>までご連絡ください。</li>
      <li><strong>公的統計データのみ使用:</strong> 提供される分析値は政府・公的機関（e-Stat、出入国在留管理庁、農林水産省、厚生労働省、国際交流基金、全国農業会議所、KP2MI/SISKOP2MI）の公開統計データに基づきます。</li>
      <li><strong>一時的なセッション管理・ステートレス対応:</strong> <code>POST /mcp</code> はセッション状態を残さないステートレス単発実行（zero-persistence stateless）と、任意の <code>Mcp-Session-Id</code> によるメモリ上のみの一時セッション（無通信 4 時間で自動破棄 / 4h idle session TTL）の両方に対応しています。</li>
      <li><strong>読み取り専用・Stateless A2UI 保証:</strong> 公開されている全29ツールは読み取り専用（<code>readOnlyHint: true</code>, <code>destructiveHint: false</code>, <code>idempotentHint: true</code>, <code>openWorldHint: false</code>）であり、外部状態の破壊・更新を行いません。Stateless A2UI エンドポイント（<code>/a2ui/catalog</code>, <code>/a2ui/surface</code>, <code>/a2ui/action</code>）も同一の NFKC Zero-PII ガードを適用し、Cookie・トラッキングおよび無断のローカル設定変更や外部送信フックを一切行いません。</li>
    </ul>
  </section>
  <section class="lang" lang="en">
    <h2>English (For Directory Reviewers &amp; International Users)</h2>
    <ul>
      <li><strong>Personal information:</strong> Do not enter personal information. Each tool rejects inputs matching recognized patterns for passport numbers, residence card numbers, Japanese MyNumber, Indonesian NIK, phone numbers and email addresses. IP addresses may be used for in-memory rate limiting. Google Cloud Run may record operational request metadata, including request time, response status and client IP address, in Cloud Logging.</li>
      <li><strong>Log use and retention:</strong> Request metadata supports rate limiting, service monitoring and incident investigation. Operational logs may include the randomly generated session identifier. Google Cloud, our infrastructure provider, and authorized members of our operations team handle this data as needed. The production project retains request and operational logs stored in Cloud Logging for 30 days.</li>
      <li><strong>User controls:</strong> An MCP client can send <code>DELETE /mcp</code> to close its in-memory session. Use our <a href="https://sugu-kuru.co.jp/contact">support contact</a> for privacy questions or to ask about access to or deletion of records.</li>
      <li><strong>Official Public Statistics Only:</strong> Analytical responses are derived from official public statistical releases (e-Stat, Immigration Services Agency of Japan, MAFF, MHLW, Japan Foundation, NCA, and KP2MI/SISKOP2MI).</li>
      <li><strong>Stateless Execution &amp; Ephemeral Session Management:</strong> <code>POST /mcp</code> supports both zero-persistence stateless single-request execution and optional memory-only <code>Mcp-Session-Id</code> sessions with a 4-hour idle session TTL (automatically evicted upon expiration or explicit <code>DELETE /mcp</code>).</li>
      <li><strong>Read-Only &amp; Stateless A2UI Guarantees:</strong> All 29 exposed tools are strictly read-only (<code>readOnlyHint: true</code>, <code>destructiveHint: false</code>, <code>idempotentHint: true</code>, <code>openWorldHint: false</code>) and perform no external state mutation. Stateless A2UI endpoints (<code>/a2ui/catalog</code>, <code>/a2ui/surface</code>, <code>/a2ui/action</code>) enforce the same NFKC Zero-PII guard with zero cookies, zero tracking, and zero unscoped egress hooks or silent host changes.</li>
    </ul>
  </section>
</body>
</html>`);
});

app.get("/terms", (c) => {
  c.header("Access-Control-Allow-Origin", "*");
  return c.html(`<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>利用規約・免責事項 / Terms of Use — ${EDITION_META.displayTitle} / ${EDITION_META.displayTitleEn}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 820px; margin: 2rem auto; padding: 0 1.25rem; line-height: 1.65; color: #1f2937; }
    h1, h2 { color: #111827; }
    .lang { border-top: 1px solid #e5e7eb; margin-top: 2rem; padding-top: 1.5rem; }
  </style>
</head>
<body>
  <h1>利用規約・免責事項 / Terms of Use</h1>
  <p><strong>サービス / Service:</strong> ${EDITION_META.displayTitle} / ${EDITION_META.displayTitleEn} (<code>${EDITION_META.serverName}</code>)</p>
  <section lang="ja">
    <h2>日本語</h2>
    <ul>
      <li><strong>統計・ベンチマーク情報の提供目的:</strong> 本サービスが提供する分析結果・単価シミュレーション・賃金統計・リードタイム試算は、経営・業務計画の参考情報としてのみ提供されます。</li>
      <li><strong>非法律・非独占業務に関する免責:</strong> 本サービスは、社会保険労務士法・行政書士法・弁護士法その他の法令に基づく個別具体的な法的助言、在留資格申請代理、助成金・補助金申請代行または受給可否の判定を行うものではありません。労働基準法・労働者派遣法・最低賃金法・入管法等の遵守および補助金要件の確認は、必ず所管官公庁または有資格者にご確認ください。</li>
      <li><strong>無保証:</strong> 本サービスは現状有姿で提供され、外部 API 障害時のバンドル CSV フォールバック時を含め、情報の完全性・最新性・特定目的への適合性を保証するものではありません。</li>
    </ul>
  </section>
  <section class="lang" lang="en">
    <h2>English (For Directory Reviewers &amp; International Users)</h2>
    <ul>
      <li><strong>Statistical &amp; Analytical Benchmark Purpose Only:</strong> Outputs, unit economics models, wage benchmarks, and lead-time estimates are provided solely for informational and analytical planning purposes.</li>
      <li><strong>Non-Legal / Non-Advisory Disclaimer:</strong> This service does not constitute legal advice, immigration filing representation, labor-attorney (<em>Shakai Hoken Romushi</em>) consultation, or tax/subsidy eligibility certification. Always verify statutory compliance (Labor Standards Act, Worker Dispatch Act, Minimum Wages Act, Immigration Control Act, and subsidy guidelines) with qualified professionals or relevant authorities.</li>
      <li><strong>No Warranty:</strong> Provided &ldquo;as is&rdquo; without warranty of completeness or real-time accuracy, including when upstream statistical APIs fall back to bundled official CSV snapshots.</li>
    </ul>
  </section>
</body>
</html>`);
});

async function mcpSecurityMiddleware(c: Context, next: Next): Promise<Response | void> {
  const origin = c.req.header("origin");
  const requestHost = getRequestHost(c);
  if (!isPublicOpenCorsMode() && origin && !isAllowedOrigin(origin, requestHost)) {
    return new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        error: { code: -32000, message: `Invalid Origin header: ${origin}` },
        id: null,
      }),
      {
        status: 403,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "x-content-type-options": "nosniff",
        },
      },
    );
  }

  if (c.req.method === "OPTIONS") {
    return next();
  }

  const rateLimit = checkRateLimit(getClientIp(c));
  if (!rateLimit.allowed) {
    return withCorsHeaders(
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          error: { code: -32000, message: "Rate limit exceeded" },
          id: null,
        }),
        {
          status: 429,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "retry-after": String(rateLimit.retryAfterSec ?? 60),
            "x-content-type-options": "nosniff",
          },
        },
      ),
      origin,
      requestHost,
    );
  }

  if (!INTEL_MCP_BEARER_TOKEN) {
    return next();
  }

  const authorization = c.req.header("Authorization") ?? "";
  if (!verifyBearerToken(authorization, INTEL_MCP_BEARER_TOKEN)) {
    return withCorsHeaders(
      new Response(
        JSON.stringify({
          error: "unauthorized",
          message:
            "Authorization Bearer token is required for MCP access. Set the token in your MCP client headers.",
        }),
        {
          status: 401,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "x-content-type-options": "nosniff",
          },
        },
      ),
      origin,
      requestHost,
    );
  }

  return next();
}

export const createConfiguredMcpServer = () =>
  createMcpServer(
    dataFetcher,
    sharedCacheStore,
    dataFetchers,
    nationalityFetcher,
    gatewayClient,
    { isCsvFallback: false, edition: MCP_EDITION },
    wageInsightsFetcher,
    minimumWageFetcher,
    supportOrgRegistryFetcher,
    productionStatsFetcher,
  );

const mcpRouteHandler = async (c: Context) =>
  handleMcpRequest(c, createConfiguredMcpServer, { skipRateLimit: true });

app.use("/mcp", mcpSecurityMiddleware);
app.use("/mcp/", mcpSecurityMiddleware);
app.all("/mcp", mcpRouteHandler);
app.all("/mcp/", mcpRouteHandler);
app.options("/", async (c) => {
  if (!c.req.header("origin")) {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, DELETE, HEAD, OPTIONS",
        "Access-Control-Allow-Headers":
          "Content-Type, Accept, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID, Cache-Control, Pragma, X-Requested-With",
        "Access-Control-Expose-Headers": "Mcp-Session-Id, MCP-Protocol-Version",
        "Access-Control-Max-Age": "86400",
      },
    });
  }
  let mcpResponse: Response | undefined;
  const blocked = await mcpSecurityMiddleware(c, async () => {
    mcpResponse = await mcpRouteHandler(c);
  });
  return blocked ?? mcpResponse!;
});
app.on(["POST", "DELETE"], "/", mcpSecurityMiddleware, mcpRouteHandler);

const a2uiMcpServer = createConfiguredMcpServer();
registerA2uiHttpRoutes(app, {
  server: a2uiMcpServer,
  edition: MCP_EDITION,
  bearerToken: INTEL_MCP_BEARER_TOKEN,
});

if (
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  if (process.argv.includes("--stdio")) {
    const stdioServer = createConfiguredMcpServer();
    const transport = new StdioServerTransport();
    await stdioServer.connect(transport);
  } else {
    startSessionReaper();

    const httpServer = serve({ fetch: app.fetch, port: PORT, hostname: HOST }, () => {
      logger.info(
        { port: PORT, host: HOST, version: "1.0.0", edition: MCP_EDITION },
        `${EDITION_META.serverName} started`,
      );
    });

    let shuttingDown = false;
    const shutdown = (signal: string, exitCode = 0) => {
      if (shuttingDown) return;
      shuttingDown = true;
      process.exitCode = exitCode;
      logger.info({ signal, exitCode }, "shutting down gracefully");
      stopSessionReaper();
      const forceTimer = setTimeout(() => {
        process.exit(exitCode);
      }, 5_000);
      forceTimer.unref();
      if (typeof httpServer.close === "function") {
        httpServer.close(() => {
          clearTimeout(forceTimer);
          process.exit(exitCode);
        });
      } else {
        clearTimeout(forceTimer);
        process.exit(exitCode);
      }
    };

    process.on("SIGTERM", () => shutdown("SIGTERM", 0));
    process.on("SIGINT", () => shutdown("SIGINT", 0));

    process.on("unhandledRejection", (reason, promise) => {
      logger.error({ err: reason, promise: String(promise) }, "unhandledRejection");
    });
    process.on("uncaughtException", (err, origin) => {
      logger.fatal({ err, origin }, "uncaughtException — initiating graceful shutdown");
      shutdown("uncaughtException", 1);
    });
  }
}
