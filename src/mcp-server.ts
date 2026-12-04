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
import {
  DATA_SOURCE_REGISTRY,
  EDITION_METADATA,
  InMemoryCache,
  IntelEngine,
  type McpEdition,
  resolveMcpEdition,
  TieredCacheStore,
} from "./core/index.js";
import type { PublicMcpJpClient } from "./utils/public-mcp-jp-client.js";
import { RESOURCE_MIME_TYPE, registerAppResource } from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { MinimumWageBundledCsvFetcher } from "./adapters/minimum-wage-bundled-csv-fetcher.js";
import type { NationalityResidentFetcher } from "./adapters/nationality-resident-fetcher.js";
import { ManualProductionStatsFetcher } from "./adapters/production-stats-fetcher.js";
import { SupportOrgRegistryFetcherImpl } from "./adapters/support-org-registry-fetcher.js";
import { WageBundledCsvFetcher } from "./adapters/wage-bundled-csv-fetcher.js";
import { IntelLogger } from "./logging/intel-logger.js";
import { registerWorkforcePrompts } from "./prompts/workforce-prompts.js";
import { registerA2uiResources } from "./resources/a2ui-resources.js";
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
import { registerGenerateSalesPitchPack } from "./tools/generate-sales-pitch-pack.js";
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
import { registerOptimizeDispatchRelay } from "./tools/optimize-dispatch-relay.js";
import { registerPlanRecruitmentLeadtime } from "./tools/plan-recruitment-leadtime.js";
import { registerRecommendTargetRegions } from "./tools/recommend-target-regions.js";
import {
  registerEngineDataFetcher,
  setServerEdition,
} from "./tools/register-standard-tool.js";
import { registerSimulateDispatchUnitEconomics } from "./tools/simulate-dispatch-unit-economics.js";
import { registerValidateHypothesis } from "./tools/validate-hypothesis.js";

const UI_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "ui");

export const UI_URIS = {
  marketMap: "ui://ssw-workforce-intel-mcp/market-map.html",
  gapDashboard: "ui://ssw-workforce-intel-mcp/gap-dashboard.html",
  statsTable: "ui://ssw-workforce-intel-mcp/stats-table.html",
  intelCommand: "ui://ssw-workforce-intel-mcp/intel-command.html",
  pricingSimulator: "ui://ssw-workforce-intel-mcp/pricing-simulator.html",
  attribution: "attribution://ssw-workforce-intel-mcp/sources",
} as const;

export const __testing = {
  uiResourceHandlers: {} as Record<string, () => Promise<unknown>>,
};

export interface CreateMcpServerOptions {
  /** CSV フォールバック中か / Whether CSV fallback is active */
  isCsvFallback: boolean;
  /** サーバーエディション ("sugukuru" | "public") / Active server edition */
  edition?: McpEdition;
}

function createDefaultWageInsightsFetcher(): WageInsightsFetcher | undefined {
  try {
    return new WageBundledCsvFetcher();
  } catch {
    return undefined;
  }
}

function createDefaultMinimumWageFetcher(): MinimumWageBundledCsvFetcher | null {
  try {
    return new MinimumWageBundledCsvFetcher();
  } catch {
    return null;
  }
}

function createDefaultProductionFetcher(): ProductionStatsFetcher | null {
  try {
    return new ManualProductionStatsFetcher();
  } catch {
    return null;
  }
}

function createDefaultSupportOrgFetcher(): SupportOrgRegistryFetcher | undefined {
  try {
    return new SupportOrgRegistryFetcherImpl();
  } catch {
    return undefined;
  }
}

/**
 * Workforce Intel MCP サーバーを構築する（全 29 ツールを無条件登録）。
 */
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
  const edition: McpEdition = options?.edition ?? resolveMcpEdition();
  const server = new McpServer({
    name: EDITION_METADATA[edition].serverName,
    version: "1.0.0",
  });
  setServerEdition(server, edition);

  const l1 = new InMemoryCache({ maxEntries: 500 });
  const cache: CacheStore = l2Cache ? new TieredCacheStore(l1, l2Cache) : l1;

  const resolvedWageFetcher =
    wageInsightsFetcher === undefined ? createDefaultWageInsightsFetcher() : (wageInsightsFetcher ?? undefined);
  const resolvedMinWageFetcher =
    minimumWageFetcher === undefined ? createDefaultMinimumWageFetcher() : minimumWageFetcher;
  const resolvedProductionFetcher =
    productionStatsFetcher === undefined
      ? (dataFetchers?.production ?? createDefaultProductionFetcher())
      : (productionStatsFetcher ?? dataFetchers?.production ?? null);
  const resolvedSupportOrgFetcher =
    supportOrgRegistryFetcher === undefined
      ? createDefaultSupportOrgFetcher()
      : (supportOrgRegistryFetcher ?? undefined);

  const engine = new IntelEngine({
    dataFetcher,
    cache,
    cacheTtlMs: 24 * 60 * 60 * 1000,
    dataFetchers: dataFetchers ?? undefined,
    wageInsightsFetcher: resolvedWageFetcher,
    supportOrgRegistryFetcher: resolvedSupportOrgFetcher,
  });

  registerEngineDataFetcher(engine, dataFetcher);

  const isCsvFallback = options?.isCsvFallback ?? false;

  // 既存 25 ツール登録（すべて無条件登録）
  registerGetSswStats(server, engine, isCsvFallback);
  registerFindUnderservedRegions(server, engine, isCsvFallback);
  registerComparePrefectures(server, engine, isCsvFallback);
  registerGetIndustryGrowth(server, engine, isCsvFallback);
  registerRecommendTargetRegions(server, engine, isCsvFallback);
  registerGetCompetitionDensity(server, engine, isCsvFallback);
  registerGetQuotaStatus(server, engine, isCsvFallback);
  registerFindBranchCandidates(server, engine, isCsvFallback);
  registerFindBranchCandidatesV2(server, engine, isCsvFallback, edition);
  registerForecastSswDemand(server, engine, isCsvFallback);
  registerGenerateInsightArticle(server, engine, isCsvFallback, edition);
  registerGetIndonesianSupply(server, engine, nationalityFetcher);
  registerGetSendingOrgCapacity(server, engine, undefined, edition);
  registerGetRegionalDashboard(server, engine);
  registerCompareKyushuPrefectures(server, engine);
  registerFindBusinessOpportunities(server, engine, gatewayClient);
  registerValidateHypothesis(server, engine);
  registerCompetitorIntel(server, engine, gatewayClient);
  registerGetDecisionBrief(server, engine, resolvedMinWageFetcher, resolvedProductionFetcher);
  registerGetWageByVisaStatus(server, engine);
  registerGetWageByIndustry(server, engine);
  registerGetWageByIndustryTenure(server, engine);
  registerGetAgriculturalOutput(server, engine, resolvedProductionFetcher);
  registerGetMinimumWagePremium(server, engine, resolvedMinWageFetcher);
  registerFindSubsidiesForEmployer(server, engine, gatewayClient);

  // 実務 v2 新規 4 ツール登録（合計 29 ツール）
  registerSimulateDispatchUnitEconomics(server, engine, resolvedMinWageFetcher);
  registerGenerateSalesPitchPack(server, engine, edition);
  registerOptimizeDispatchRelay(server, engine, edition);
  registerPlanRecruitmentLeadtime(server, engine, edition);

  const logger = new IntelLogger(server);
  logger.info({ event: "server_init", version: "1.0.0", toolCount: 29, edition });

  registerWorkforcePrompts(server, edition);
  registerIntelResources(server, engine);
  registerA2uiResources(server, edition);
  registerUiResources(server, edition);

  return server;
}

function registerUiResources(server: McpServer, edition: McpEdition = "sugukuru"): void {
  registerAppResource(
    server,
    "市場マップ / Market Map / Peta Pasar",
    UI_URIS.marketMap,
    {
      _meta: {
        ui: {
          csp: {},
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

  registerAppResource(
    server,
    "Gap ダッシュボード / Gap Dashboard / Dasbor Gap",
    UI_URIS.gapDashboard,
    {
      _meta: {
        ui: {
          csp: {},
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

  // 統計テーブル — インラインフォールバック対応のため csp: {} を維持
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

  registerAppResource(
    server,
    "Intel Command / 戦略ダッシュボード / Dasbor Strategi",
    UI_URIS.intelCommand,
    {
      _meta: {
        ui: {
          csp: {},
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

  registerAppResource(
    server,
    "単価・収支シミュレーター / Pricing Simulator / Simulator Harga",
    UI_URIS.pricingSimulator,
    {
      _meta: {
        ui: {
          csp: {},
          prefersBorder: false,
        },
      },
    },
    async () => {
      const html = await readFile(path.join(UI_DIR, "pricing-simulator.html"), "utf-8");
      return {
        contents: [{ uri: UI_URIS.pricingSimulator, mimeType: RESOURCE_MIME_TYPE, text: html }],
      };
    },
  );
  __testing.uiResourceHandlers.pricingSimulator = async () => {
    const html = await readFile(path.join(UI_DIR, "pricing-simulator.html"), "utf-8");
    return {
      contents: [{ uri: UI_URIS.pricingSimulator, mimeType: RESOURCE_MIME_TYPE, text: html }],
    };
  };

  const buildAttributionPayload = () => {
    const sources = DATA_SOURCE_REGISTRY.filter(
      (s) => edition === "sugukuru" || s.id !== "workforce-internal-ops",
    ).map((s) => ({
      id: s.id,
      name: s.nameJa,
      nameEn: s.nameEn,
      provider: s.provider,
      url: s.url || null,
      license: s.license,
      publishedAt: s.publishedAt,
      retrievedAt: s.retrievedAt,
      note: s.notes ?? "",
    }));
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

  server.registerResource(
    "データ帰属情報 / Data Attribution / Atribusi Data",
    UI_URIS.attribution,
    {
      mimeType: "application/json",
      description:
        "Workforce Intel が使用する全2026年公式データソースの帰属情報。Attribution for all official data sources.",
    },
    async () => buildAttributionPayload(),
  );
  __testing.uiResourceHandlers.attribution = async () => buildAttributionPayload();
}
