import {
  type IntelEngine,
  SSW_INDUSTRIES,
  SSW_PRIORITY_INDUSTRIES,
  SSW_QUOTA_CABINET_DECISION_DATE,
  SSW_QUOTA_PERIOD,
  SSW_TOTAL_FIVE_YEAR_QUOTA,
} from "../core/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { MinimumWageBundledCsvFetcher } from "../adapters/minimum-wage-bundled-csv-fetcher.js";
import { getRegionalImmigrationBureau } from "../adapters/municipality-agri-fetcher.js";
import { freshnessTracker } from "../freshness-tracker.js";
import {
  loadAgriCensus2025,
  loadPrefecturePopulationMap,
} from "../tools/official-data-cache.js";

const PREFECTURE_CODES: readonly { code: string; name: string }[] = [
  { code: "01", name: "北海道" },
  { code: "02", name: "青森県" },
  { code: "03", name: "岩手県" },
  { code: "04", name: "宮城県" },
  { code: "05", name: "秋田県" },
  { code: "06", name: "山形県" },
  { code: "07", name: "福島県" },
  { code: "08", name: "茨城県" },
  { code: "09", name: "栃木県" },
  { code: "10", name: "群馬県" },
  { code: "11", name: "埼玉県" },
  { code: "12", name: "千葉県" },
  { code: "13", name: "東京都" },
  { code: "14", name: "神奈川県" },
  { code: "15", name: "新潟県" },
  { code: "16", name: "富山県" },
  { code: "17", name: "石川県" },
  { code: "18", name: "福井県" },
  { code: "19", name: "山梨県" },
  { code: "20", name: "長野県" },
  { code: "21", name: "岐阜県" },
  { code: "22", name: "静岡県" },
  { code: "23", name: "愛知県" },
  { code: "24", name: "三重県" },
  { code: "25", name: "滋賀県" },
  { code: "26", name: "京都府" },
  { code: "27", name: "大阪府" },
  { code: "28", name: "兵庫県" },
  { code: "29", name: "奈良県" },
  { code: "30", name: "和歌山県" },
  { code: "31", name: "鳥取県" },
  { code: "32", name: "島根県" },
  { code: "33", name: "岡山県" },
  { code: "34", name: "広島県" },
  { code: "35", name: "山口県" },
  { code: "36", name: "徳島県" },
  { code: "37", name: "香川県" },
  { code: "38", name: "愛媛県" },
  { code: "39", name: "高知県" },
  { code: "40", name: "福岡県" },
  { code: "41", name: "佐賀県" },
  { code: "42", name: "長崎県" },
  { code: "43", name: "熊本県" },
  { code: "44", name: "大分県" },
  { code: "45", name: "宮崎県" },
  { code: "46", name: "鹿児島県" },
  { code: "47", name: "沖縄県" },
];

function safeGetMinWage(prefecture: string) {
  try {
    const fetcher = new MinimumWageBundledCsvFetcher();
    return fetcher.getByPrefecture(prefecture)[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Intel Resource Templates + ライブ/キャッシュ済みサマリー JSON リソースを登録する。
 */
export function registerIntelResources(server: McpServer, engine?: IntelEngine): void {
  // 1. 都道府県別 SSW・センサス・最賃・入管局サマリー — Resource Template
  server.registerResource(
    "intel-workforce-prefecture",
    new ResourceTemplate("intel://workforce/prefecture/{prefCode}", {
      list: () => ({
        resources: PREFECTURE_CODES.map(({ code, name }) => ({
          uri: `intel://workforce/prefecture/${code}`,
          name: `${name} — SSW・農業センサス・最賃・入管審査サマリー`,
          mimeType: "application/json",
        })),
      }),
      complete: {
        prefCode: () => PREFECTURE_CODES.map(({ code }) => code),
      },
    }),
    {
      description:
        "都道府県コードに対応するライブ/キャッシュ済み SSW 在留者数・登録支援機関数・2025年農林業センサス・FY2026最低賃金・管轄入管局サマリー JSON を返す。",
      mimeType: "application/json",
    },
    async (_uri, variables) => {
      const prefCode = variables.prefCode as string;
      const pref = PREFECTURE_CODES.find((p) => p.code === prefCode);
      const uri = `intel://workforce/prefecture/${prefCode}`;
      if (!pref) {
        return {
          contents: [
            {
              uri,
              mimeType: "application/json",
              text: JSON.stringify({ error: `Unknown prefecture code: ${prefCode}` }),
            },
          ],
        };
      }

      const census = loadAgriCensus2025();
      const censusPref = census?.byPrefecture.get(pref.name) ?? null;
      const population = loadPrefecturePopulationMap().get(pref.name)?.population ?? null;
      const minWage = safeGetMinWage(pref.name);
      const bureau = getRegionalImmigrationBureau(pref.name);

      let sswAgriCount: number | null = null;
      let supportOrgsCount: number | null = null;
      if (engine) {
        try {
          const [ssw, comp] = await Promise.all([
            engine.getSswStats({ industry: "農業", prefecture: pref.name }),
            engine.getCompetitionDensity({ industry: "農業", prefecture: pref.name }),
          ]);
          sswAgriCount = ssw.rows.reduce((s, r) => s + r.count, 0);
          supportOrgsCount = comp.rows.find((r) => r.prefecture === pref.name)?.supportOrgsCount ?? null;
        } catch {
          // Graceful fallback to static datasets
        }
      }

      return {
        contents: [
          {
            uri,
            mimeType: "application/json",
            text: JSON.stringify(
              {
                prefCode,
                prefName: pref.name,
                population2025: population,
                sswAgricultureCount: sswAgriCount,
                supportOrgsCount,
                agriCensus2025: censusPref
                  ? {
                      coreAgriWorkers2025: censusPref.coreAgriWorkers2025,
                      coreAgriWorkersChangePct: censusPref.coreAgriWorkersChangePct,
                      averageAgeCoreAgri: censusPref.averageAgeCoreAgri,
                      age65PlusRate: censusPref.age65PlusRate,
                      managementEntities2025: censusPref.managementEntities2025,
                    }
                  : null,
                minimumWageFy2026: minWage,
                regionalImmigrationBureau: {
                  bureau: bureau.bureau,
                  officialName: bureau.officialName,
                  coeAvgDays: bureau.coeAvgDays,
                  statusChangeAvgDays: bureau.statusChangeAvgDays,
                  febAprPeakBufferDays: bureau.febAprPeakBufferDays,
                },
                freshness: freshnessTracker.getAllStatuses(),
                generatedAt: new Date().toISOString(),
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  // 2. 業界別メタデータ + ライブ/キャッシュ枠消化状況 — Resource Template
  server.registerResource(
    "intel-workforce-industry",
    new ResourceTemplate("intel://workforce/industry/{industryCode}", {
      list: () => ({
        resources: SSW_INDUSTRIES.map((ind) => ({
          uri: `intel://workforce/industry/${ind.estatCode}`,
          name: `${ind.nameJa} — ${ind.nameEn}${ind.priority ? " ★" : ""}`,
          mimeType: "application/json",
        })),
      }),
      complete: {
        industryCode: () => SSW_INDUSTRIES.map((ind) => ind.estatCode),
      },
    }),
    {
      description:
        "業界コード（全19分野）に対応する SSW 分野メタデータ・2026年1月23日閣議決定枠・ライブ枠消化状況を返す。",
      mimeType: "application/json",
    },
    async (_uri, variables) => {
      const industryCode = variables.industryCode as string;
      const industry = SSW_INDUSTRIES.find((ind) => ind.estatCode === industryCode);
      const uri = `intel://workforce/industry/${industryCode}`;
      if (!industry) {
        return {
          contents: [
            {
              uri,
              mimeType: "application/json",
              text: JSON.stringify({ error: `Unknown industry code: ${industryCode}` }),
            },
          ],
        };
      }

      let quotaStatusRow = null;
      if (engine) {
        try {
          const qs = await engine.getQuotaStatus({
            industry: industry.nameJa,
            includeNew2024: true,
          });
          quotaStatusRow = qs.rows[0] ?? null;
        } catch {
          // Graceful fallback
        }
      }

      return {
        contents: [
          {
            uri,
            mimeType: "application/json",
            text: JSON.stringify(
              {
                ...industry,
                cabinetDecisionDate: SSW_QUOTA_CABINET_DECISION_DATE,
                quotaPeriod: SSW_QUOTA_PERIOD,
                totalFiveYearQuotaAll19Fields: SSW_TOTAL_FIVE_YEAR_QUOTA,
                liveQuotaStatus: quotaStatusRow,
                priorityIndustries: SSW_PRIORITY_INDUSTRIES.map((p) => p.nameJa),
                freshness: freshnessTracker.getAllStatuses(),
                generatedAt: new Date().toISOString(),
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  // 3. 全体サマリーリソース（鮮度・19分野枠・2025センサス全国要約）
  server.registerResource(
    "intel-workforce-summary",
    "intel://workforce/summary",
    {
      mimeType: "application/json",
      description:
        "Workforce Intel 全体のデータ鮮度・2026年1月23日閣議決定（19分野・805,700人）・2025年農林業センサス全国サマリー JSON。",
    },
    async () => {
      const census = loadAgriCensus2025();
      let quotaSummary = null;
      if (engine) {
        try {
          const qs = await engine.getQuotaStatus({ includeNew2024: true });
          quotaSummary = {
            totalQuota: qs.totalQuota,
            totalCurrent: qs.totalCurrent,
            totalUtilizationRate: qs.totalUtilizationRate,
            industryCount: qs.rows.length,
            asOf: qs.asOf,
          };
        } catch {
          // Fallback to static quota total
        }
      }

      return {
        contents: [
          {
            uri: "intel://workforce/summary",
            mimeType: "application/json",
            text: JSON.stringify(
              {
                cabinetDecisionDate: SSW_QUOTA_CABINET_DECISION_DATE,
                quotaPeriod: SSW_QUOTA_PERIOD,
                totalFiveYearQuota: SSW_TOTAL_FIVE_YEAR_QUOTA,
                industriesCount: SSW_INDUSTRIES.length,
                liveQuotaSummary: quotaSummary,
                agriCensus2025National: census?.national ?? null,
                freshness: freshnessTracker.getAllStatuses(),
                generatedAt: new Date().toISOString(),
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );
}
