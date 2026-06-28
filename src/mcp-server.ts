import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  CacheStore,
  DataFetcher,
  IntelDataFetchers,
  ProductionStatsFetcher,
  SupportOrgRegistryFetcher,
  WageInsightsFetcher,
} from "./core/index.js";
import { InMemoryCache, IntelEngine, TieredCacheStore } from "./core/index.js";
import type { PublicMcpJpClient } from "./utils/public-mcp-jp-client.js";
import { RESOURCE_MIME_TYPE, registerAppResource } from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { MinimumWageBundledCsvFetcher } from "./adapters/minimum-wage-bundled-csv-fetcher.js";
import type { NationalityResidentFetcher } from "./adapters/nationality-resident-fetcher.js";
import { IntelLogger } from "./logging/intel-logger.js";
import { registerWorkforcePrompts } from "./prompts/workforce-prompts.js";
import { registerIntelResources } from "./resources/intel-resources.js";
import { registerCompareKyushuPrefectures } from "./tools/compare-kyushu-prefectures.js";
import { registerComparePrefectures } from "./tools/compare-prefectures.js";
import { registerCompetitorIntel } from "./tools/competitor-intel.js";
import { registerFindBranchCandidates } from "./tools/find-branch-candidates.js";
import { registerFindBranchCandidatesV2 } from "./tools/find-branch-candidates-v2.js";
import { registerFindBusinessOpportunities } from "./tools/find-business-opportunities.js";
import { registerFindSubsidiesForEmployer } from "./tools/find-subsidies-for-employer.js";
import { registerFindUnderservedRegions } from "./tools/find-underserved-regions.js";
import { registerForecastSswDemand } from "./tools/forecast-ssw-demand.js";
import { registerGenerateInsightArticle } from "./tools/generate-insight-article.js";
import { registerGetAgriculturalOutput } from "./tools/get-agricultural-output.js";
import { registerGetCompetitionDensity } from "./tools/get-competition-density.js";
import { registerGetDecisionBrief } from "./tools/get-decision-brief.js";
import { registerGetIndonesianSupply } from "./tools/get-indonesian-supply.js";
import { registerGetIndustryGrowth } from "./tools/get-industry-growth.js";
import { registerGetMinimumWagePremium } from "./tools/get-minimum-wage-premium.js";
import { registerGetQuotaStatus } from "./tools/get-quota-status.js";
import { registerGetRegionalDashboard } from "./tools/get-regional-dashboard.js";
import { registerGetSendingOrgCapacity } from "./tools/get-sending-org-capacity.js";
import { registerGetSswStats } from "./tools/get-ssw-stats.js";
import { registerGetWageByIndustry } from "./tools/get-wage-by-industry.js";
import { registerGetWageByIndustryTenure } from "./tools/get-wage-by-industry-tenure.js";
import { registerGetWageByVisaStatus } from "./tools/get-wage-by-visa-status.js";
import { registerRecommendTargetRegions } from "./tools/recommend-target-regions.js";
import { registerValidateHypothesis } from "./tools/validate-hypothesis.js";

// HTML リソースの格納ディレクトリ（src/ui/ または dist/ui/ に自動対応）
// Directory for HTML resources (auto-resolves to src/ui/ or dist/ui/)
// Direktori untuk sumber daya HTML (otomatis menentukan src/ui/ atau dist/ui/)
const UI_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "ui");

// D3 + GeoJSON 読み込みに必要な CSP
// CSP required for D3 + GeoJSON loading
// CSP yang diperlukan untuk memuat D3 + GeoJSON
const D3_CSP = {
  resourceDomains: ["cdn.jsdelivr.net"],
  connectDomains: ["raw.githubusercontent.com"],
};

// UI リソース URI 定数
// UI resource URI constants
// Konstanta URI sumber daya UI
export const UI_URIS = {
  marketMap: "ui://ssw-workforce-intel-mcp/market-map.html",
  gapDashboard: "ui://ssw-workforce-intel-mcp/gap-dashboard.html",
  statsTable: "ui://ssw-workforce-intel-mcp/stats-table.html",
  intelCommand: "ui://ssw-workforce-intel-mcp/intel-command.html",
  attribution: "attribution://ssw-workforce-intel-mcp/sources",
} as const;

/**
 * テスト用: 内部リソースハンドラを直接実行するためのエクスポート。
 * Test-only export to directly execute internal resource handlers.
 * Ekspor khusus pengujian untuk menjalankan handler sumber daya internal secara langsung.
 */
export const __testing = {
  // 各リソースのハンドラ本体をテストから呼べるようにする
  // Expose resource handlers so tests can invoke them
  uiResourceHandlers: {} as Record<string, () => Promise<unknown>>,
};

/**
 * Workforce Intel MCP サーバーを構築する。
 * Builds the Workforce Intel MCP server.
 * Membangun server MCP Workforce Intel.
 *
 * @param dataFetcher  - データフェッチャー / Data fetcher / Pengambil data
 * @param l2Cache      - L2 永続キャッシュ（省略時は InMemoryCache のみ） /
 *                       L2 persistent cache (InMemoryCache only if omitted) /
 *                       Cache persisten L2 (hanya InMemoryCache jika dihilangkan)
 * @param dataFetchers - v2 Fetcher 群（省略可） / v2 fetcher collection (optional) /
 *                       Koleksi fetcher v2 (opsional)
 * @param nationalityFetcher - 国籍別在留者 Fetcher（省略可） /
 *                             Nationality resident fetcher (optional) /
 *                             Fetcher penduduk berdasarkan kewarganegaraan (opsional)
 * @param gatewayClient     - Public MCP JP Gateway クライアント（省略可） /
 *                             Public MCP JP Gateway client (optional) /
 *                             Klien Gateway MCP JP Publik (opsional)
 * @param options           - サーバーオプション / Server options / Opsi server
 * @param wageInsightsFetcher - 賃金インサイト Fetcher（指定時のみ賃金ツールを登録） /
 *                              Wage-insights fetcher (registers wage tools only if provided) /
 *                              Fetcher wawasan upah (mendaftarkan tool upah hanya jika tersedia)
 */
export interface CreateMcpServerOptions {
  /** CSV フォールバック中か / Whether CSV fallback is active / Apakah fallback CSV aktif */
  isCsvFallback: boolean;
}

export function createMcpServer(
  dataFetcher: DataFetcher,
  l2Cache?: CacheStore | null,
  dataFetchers?: IntelDataFetchers | null,
  nationalityFetcher?: NationalityResidentFetcher | null,
  gatewayClient?: PublicMcpJpClient | null,
  options?: CreateMcpServerOptions,
  wageInsightsFetcher?: WageInsightsFetcher | null,
  minimumWageFetcher?: MinimumWageBundledCsvFetcher | null,
  supportOrgRegistryFetcher?: SupportOrgRegistryFetcher | null,
  productionStatsFetcher?: ProductionStatsFetcher | null,
): McpServer {
  const server = new McpServer({
    name: "ssw-workforce-intel-mcp",
    version: "0.1.0",
  });

  const l1 = new InMemoryCache();
  const cache: CacheStore = l2Cache ? new TieredCacheStore(l1, l2Cache) : l1;

  const engine = new IntelEngine({
    dataFetcher,
    cache,
    cacheTtlMs: 24 * 60 * 60 * 1000,
    dataFetchers: dataFetchers ?? undefined,
    wageInsightsFetcher: wageInsightsFetcher ?? undefined,
    supportOrgRegistryFetcher: supportOrgRegistryFetcher ?? undefined,
  });

  const isCsvFallback = options?.isCsvFallback ?? false;

  // ツール登録 / Register tools / Daftarkan tool
  registerGetSswStats(server, engine, isCsvFallback);
  registerFindUnderservedRegions(server, engine, isCsvFallback);
  registerComparePrefectures(server, engine, isCsvFallback);
  registerGetIndustryGrowth(server, engine, isCsvFallback);
  registerRecommendTargetRegions(server, engine, isCsvFallback);
  registerGetCompetitionDensity(server, engine, isCsvFallback);
  registerGetQuotaStatus(server, engine, isCsvFallback);
  registerFindBranchCandidates(server, engine, isCsvFallback);
  registerFindBranchCandidatesV2(server, engine, isCsvFallback);
  registerForecastSswDemand(server, engine, isCsvFallback);
  registerGenerateInsightArticle(server, engine, isCsvFallback);
  registerGetIndonesianSupply(server, engine, nationalityFetcher);
  registerGetSendingOrgCapacity(server, engine);
  registerGetRegionalDashboard(server, engine);
  registerCompareKyushuPrefectures(server, engine);
  registerFindBusinessOpportunities(server, engine, gatewayClient);
  registerValidateHypothesis(server, engine);
  registerCompetitorIntel(server, engine, gatewayClient);
  registerGetDecisionBrief(
    server,
    engine,
    minimumWageFetcher ?? null,
    productionStatsFetcher ?? dataFetchers?.production ?? null,
  );

  // 賃金インサイト系ツールは wageInsightsFetcher が注入されている場合のみ登録
  // Wage-insight tools are registered only when wageInsightsFetcher is injected
  // Tool wawasan upah didaftarkan hanya saat wageInsightsFetcher disuntikkan
  if (wageInsightsFetcher) {
    registerGetWageByVisaStatus(server, engine);
    registerGetWageByIndustry(server, engine);
    registerGetWageByIndustryTenure(server, engine);
  }

  // Wave 1 クロスデータツール / Wave 1 cross-data tools / Tool data silang Wave 1
  registerGetAgriculturalOutput(
    server,
    engine,
    productionStatsFetcher ?? dataFetchers?.production ?? null,
  );
  registerGetMinimumWagePremium(server, engine, minimumWageFetcher ?? null);
  registerFindSubsidiesForEmployer(server, engine, gatewayClient);

  // RFC5424 ロガー初期化 / Initialize RFC5424 logger / Inisialisasi logger RFC5424
  const logger = new IntelLogger(server);
  logger.info({ event: "server_init", version: "0.1.0" });

  // プロンプト登録 / Register prompts / Daftarkan prompt
  registerWorkforcePrompts(server);

  // Resource Templates + Completion 登録 / Register Resource Templates + Completion / Daftarkan Resource Templates + Completion
  registerIntelResources(server);

  // UI リソース登録 / Register UI resources / Daftarkan sumber daya UI
  registerUiResources(server);

  return server;
}

/**
 * MCP App UI リソース（HTML）を登録する。
 * Registers MCP App UI resources (HTML).
 * Mendaftarkan sumber daya UI MCP App (HTML).
 */
function registerUiResources(server: McpServer): void {
  // 市場マップ — D3 地図（市場マップ + ギャップ分析）
  // Market Map — D3 map (market map + gap analysis)
  // Peta Pasar — Peta D3 (peta pasar + analisis gap)
  registerAppResource(
    server,
    "市場マップ / Market Map / Peta Pasar",
    UI_URIS.marketMap,
    {
      _meta: {
        ui: {
          csp: D3_CSP,
          prefersBorder: false,
        },
      },
    },
    async () => {
      const html = await readFile(path.join(UI_DIR, "market-map.html"), "utf-8");
      return {
        contents: [{ uri: UI_URIS.marketMap, mimeType: RESOURCE_MIME_TYPE, text: html }],
      };
    },
  );
  __testing.uiResourceHandlers.marketMap = async () => {
    const html = await readFile(path.join(UI_DIR, "market-map.html"), "utf-8");
    return { contents: [{ uri: UI_URIS.marketMap, mimeType: RESOURCE_MIME_TYPE, text: html }] };
  };

  // Gap ダッシュボード — D3 棒グラフ
  // Gap Dashboard — D3 bar chart
  // Dasbor Gap — Grafik batang D3
  registerAppResource(
    server,
    "Gap ダッシュボード / Gap Dashboard / Dasbor Gap",
    UI_URIS.gapDashboard,
    {
      _meta: {
        ui: {
          csp: D3_CSP,
          prefersBorder: false,
        },
      },
    },
    async () => {
      const html = await readFile(path.join(UI_DIR, "gap-dashboard.html"), "utf-8");
      return {
        contents: [{ uri: UI_URIS.gapDashboard, mimeType: RESOURCE_MIME_TYPE, text: html }],
      };
    },
  );
  __testing.uiResourceHandlers.gapDashboard = async () => {
    const html = await readFile(path.join(UI_DIR, "gap-dashboard.html"), "utf-8");
    return { contents: [{ uri: UI_URIS.gapDashboard, mimeType: RESOURCE_MIME_TYPE, text: html }] };
  };

  // 統計テーブル — Pure Vanilla JS（外部リソース不要）
  // Statistics Table — Pure Vanilla JS (no external resources)
  // Tabel Statistik — Pure Vanilla JS (tidak memerlukan sumber daya eksternal)
  registerAppResource(
    server,
    "統計テーブル / Statistics Table / Tabel Statistik",
    UI_URIS.statsTable,
    {
      _meta: {
        ui: {
          csp: {},
          prefersBorder: true,
        },
      },
    },
    async () => {
      const html = await readFile(path.join(UI_DIR, "stats-table.html"), "utf-8");
      return {
        contents: [{ uri: UI_URIS.statsTable, mimeType: RESOURCE_MIME_TYPE, text: html }],
      };
    },
  );
  __testing.uiResourceHandlers.statsTable = async () => {
    const html = await readFile(path.join(UI_DIR, "stats-table.html"), "utf-8");
    return { contents: [{ uri: UI_URIS.statsTable, mimeType: RESOURCE_MIME_TYPE, text: html }] };
  };

  // Intel Command — 戦略ダッシュボード（枠進捗・支部候補・労働動向）
  // Intel Command — strategy dashboard (quota progress, branch candidates, labor trends)
  // Intel Command — dasbor strategi (progres kuota, kandidat cabang, tren tenaga kerja)
  registerAppResource(
    server,
    "Intel Command / 戦略ダッシュボード / Dasbor Strategi",
    UI_URIS.intelCommand,
    {
      _meta: {
        ui: {
          csp: D3_CSP,
          prefersBorder: false,
        },
      },
    },
    async () => {
      const html = await readFile(path.join(UI_DIR, "intel-command.html"), "utf-8");
      return {
        contents: [{ uri: UI_URIS.intelCommand, mimeType: RESOURCE_MIME_TYPE, text: html }],
      };
    },
  );
  __testing.uiResourceHandlers.intelCommand = async () => {
    const html = await readFile(path.join(UI_DIR, "intel-command.html"), "utf-8");
    return { contents: [{ uri: UI_URIS.intelCommand, mimeType: RESOURCE_MIME_TYPE, text: html }] };
  };

  // Attribution リソース — データソース帰属情報
  // Attribution resource — data source attribution
  // Sumber daya atribusi — atribusi sumber data
  server.registerResource(
    "データ帰属情報 / Data Attribution / Atribusi Data",
    UI_URIS.attribution,
    {
      mimeType: "application/json",
      description:
        "Workforce Intel が使用するデータソースの帰属情報。Attribution for data sources used by Workforce Intel. Atribusi sumber data yang digunakan oleh Workforce Intel.",
    },
    async () => {
      const sources = [
        {
          id: "moj-ssw-stats",
          name: "出入国在留管理庁 在留外国人統計",
          nameEn: "Immigration Services Agency — Foreign Resident Statistics",
          nameBahasa: "Badan Layanan Imigrasi — Statistik Penduduk Asing",
          url: "https://www.moj.go.jp/isa/policies/statistics/toukei_ichiran_touroku.html",
          license: "政府標準利用規約（CC BY compatible）",
          note: "特定技能 1 号の在留者数（都道府県・分野別）を提供",
        },
        {
          id: "mhlw-labor-survey",
          name: "厚生労働省 労働力調査",
          nameEn: "Ministry of Health, Labour and Welfare — Labour Force Survey",
          nameBahasa:
            "Kementerian Kesehatan, Tenaga Kerja, dan Kesejahteraan — Survei Angkatan Kerja",
          url: "https://www.mhlw.go.jp/toukei/list/30-1.html",
          license: "政府標準利用規約",
          note: "農業・製造業等の労働者数・高齢化率を提供",
        },
        {
          id: "workforce-support-org-db",
          name: "支援機関データベース（内部）",
          nameEn: "Support Organization Database (internal)",
          nameBahasa: "Database Organisasi Pendukung (internal)",
          url: null,
          license: "Proprietary",
          note: "登録支援機関の都道府県別集計",
        },
        {
          id: "mhlw-wage-by-visa-status",
          name: "厚生労働省 賃金構造基本統計調査（外国人労働者・在留資格別）",
          nameEn: "MHLW Basic Survey on Wage Structure — Foreign Workers by Visa Status",
          nameBahasa: "MHLW Survei Dasar Struktur Upah — Pekerja Asing berdasarkan Status Visa",
          url: "https://www.mhlw.go.jp/toukei/itiran/roudou/chingin/kouzou/z2023/index.html",
          license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
          note: "在留資格区分別の所定内給与額・平均年齢・平均勤続年数",
        },
        {
          id: "mhlw-wage-by-industry-foreign",
          name: "厚生労働省 賃金構造基本統計調査（外国人労働者・産業別）",
          nameEn: "MHLW Basic Survey on Wage Structure — Foreign Workers by Industry",
          nameBahasa: "MHLW Survei Dasar Struktur Upah — Pekerja Asing berdasarkan Industri",
          url: "https://www.mhlw.go.jp/toukei/itiran/roudou/chingin/kouzou/z2023/index.html",
          license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
          note: "外国人労働者の産業大分類別 所定内給与額",
        },
        {
          id: "estat-wage-structure",
          name: "厚生労働省 賃金構造基本統計調査（一般労働者・勤続年数別）",
          nameEn: "MHLW Basic Survey on Wage Structure — General Workers by Tenure",
          nameBahasa: "MHLW Survei Dasar Struktur Upah — Pekerja Umum berdasarkan Masa Kerja",
          url: "https://www.e-stat.go.jp/stat-search/database?statdisp_id=0004007160",
          license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
          note: "一般労働者の産業計・勤続年数階級別 所定内給与額",
        },
        {
          id: "maff-agriculture-output",
          name: "農林水産省 生産農業所得統計",
          nameEn: "MAFF Agricultural Income Statistics",
          nameBahasa: "Statistik Pendapatan Pertanian MAFF",
          url: "https://www.maff.go.jp/j/tokei/kouhyou/nougyou_sansyutu/",
          license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
          note: "47都道府県別の農業産出額（百万円）",
        },
        {
          id: "mhlw-minimum-wage",
          name: "厚生労働省 地域別最低賃金",
          nameEn: "MHLW Regional Minimum Wages",
          nameBahasa: "MHLW Upah Minimum Regional",
          url: "https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/koyou_roudou/roudoukijun/minimumichiran/",
          license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
          note: "47都道府県別の最低賃金（時給・令和6年度）",
        },
      ];
      return {
        contents: [
          {
            uri: UI_URIS.attribution,
            mimeType: "application/json",
            text: JSON.stringify({ sources, generatedAt: new Date().toISOString() }, null, 2),
          },
        ],
      };
    },
  );
  __testing.uiResourceHandlers.attribution = async () => {
    const sources = [
      { id: "moj-ssw-stats", name: "出入国在留管理庁 在留外国人統計" },
      { id: "mhlw-labor-survey", name: "厚生労働省 労働力調査" },
      { id: "workforce-support-org-db", name: "支援機関データベース（内部）" },
      {
        id: "mhlw-wage-by-visa-status",
        name: "厚生労働省 賃金構造基本統計調査（外国人労働者・在留資格別）",
      },
      {
        id: "mhlw-wage-by-industry-foreign",
        name: "厚生労働省 賃金構造基本統計調査（外国人労働者・産業別）",
      },
      {
        id: "estat-wage-structure",
        name: "厚生労働省 賃金構造基本統計調査（一般労働者・勤続年数別）",
      },
      { id: "maff-agriculture-output", name: "農林水産省 生産農業所得統計" },
      { id: "mhlw-minimum-wage", name: "厚生労働省 地域別最低賃金" },
    ];
    return {
      contents: [
        {
          uri: UI_URIS.attribution,
          mimeType: "application/json",
          text: JSON.stringify({ sources, generatedAt: new Date().toISOString() }, null, 2),
        },
      ],
    };
  };
}
