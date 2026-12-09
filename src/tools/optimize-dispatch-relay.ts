/**
 * intel_optimize_dispatch_relay — 待機ゼロ化（リレー派遣）最適化・12か月稼働率予測・随時届出期限算出ツール。
 */

import { type IntelEngine, type McpEdition, normalizePrefecture } from "../core/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  type MonthlyUtilizationPoint,
  OptimizeDispatchRelayInputSchema,
  OptimizeDispatchRelayOutputSchema,
  type RelayPair,
} from "../types/intel.js";
import { registerStandardTool } from "./register-standard-tool.js";

const WORKING_DAYS_PER_MONTH = 21;
const STANDARD_MONTHLY_HOURS = 168;
const EMPLOYER_SI_RATE = 0.155;

const YEAR_ROUND_CROPS = [
  "畜産",
  "養鶏",
  "酪農",
  "豚",
  "肉用牛",
  "乳用牛",
  "ブロイラー",
  "鶏",
  "ハウス",
  "施設園芸",
  "通年",
];

const KYUSHU_WARM_PREFECTURES = new Set([
  "福岡県",
  "佐賀県",
  "長崎県",
  "熊本県",
  "大分県",
  "宮崎県",
  "鹿児島県",
  "沖縄県",
  "高知県",
]);

// 12-month labor intensity profiles (index 0 = Jan, 11 = Dec)
const YEAR_ROUND_INTENSITY = [0.92, 0.92, 0.95, 0.95, 1.0, 1.0, 1.0, 1.0, 0.95, 0.95, 0.92, 0.92];
const NORTHERN_SPRING_AUTUMN_INTENSITY = [
  0.15, 0.2, 0.45, 0.85, 0.95, 1.0, 1.0, 1.0, 1.0, 0.95, 0.75, 0.25,
];
const KYUSHU_WINTER_SPRING_INTENSITY = [
  0.95, 0.95, 1.0, 1.0, 0.9, 0.55, 0.35, 0.35, 0.5, 0.7, 0.9, 0.95,
];

function getIntensityProfile(prefecture: string, cropTypes: string[]): number[] {
  const isYearRound = cropTypes.some((c) =>
    YEAR_ROUND_CROPS.some((yc) => c.includes(yc)),
  );
  if (isYearRound) return YEAR_ROUND_INTENSITY;
  if (KYUSHU_WARM_PREFECTURES.has(prefecture)) return KYUSHU_WINTER_SPRING_INTENSITY;
  return NORTHERN_SPRING_AUTUMN_INTENSITY;
}

function isYearRoundCohort(cropTypes: string[]): boolean {
  return cropTypes.some((c) => YEAR_ROUND_CROPS.some((yc) => c.includes(yc)));
}

function parseYearMonth(ym: string): { year: number; month: number; index: number } {
  const [yStr, mStr] = ym.split("-");
  const year = Number.parseInt(yStr ?? "2026", 10);
  const month = Number.parseInt(mStr ?? "1", 10);
  return { year, month, index: year * 12 + (month - 1) };
}

function formatYearMonth(index: number): string {
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return `${year}-${String(month).padStart(2, "0")}`;
}

function addDaysToMonthStart(ym: string, days: number): string {
  const [yStr, mStr] = ym.split("-");
  const d = new Date(
    Date.UTC(Number.parseInt(yStr ?? "2026", 10), Number.parseInt(mStr ?? "1", 10) - 1, 1 + days),
  );
  return d.toISOString().slice(0, 10);
}

export function registerOptimizeDispatchRelay(
  server: Pick<McpServer, "registerTool">,
  _engine: IntelEngine,
  edition: McpEdition = "sugukuru",
): void {
  const isPublic = edition === "public";
  registerStandardTool(server, {
    name: "intel_optimize_dispatch_relay",
    title: isPublic
      ? "季節派遣の配置案・待機費用試算 / Seasonal Dispatch Roster & Standby Saver"
      : "待機ゼロ化・季節リレー派遣最適化 / Seasonal Dispatch Relay Optimizer",
    description:
      "通年型と季節型の12か月労働強度マトリクスに基づき、待機中・契約満了コホートと新規需要をマッチングし、削減可能な休業手当と14日以内随時届出期限を算出する。" +
      " Optimize seasonal dispatch allocation and 14-day ISA notification deadlines.",
    inputSchema: OptimizeDispatchRelayInputSchema,
    outputSchema: OptimizeDispatchRelayOutputSchema,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    spanName: "optimize_dispatch_relay",
    spanAttributes: (args) => ({
      standbyHeadcount: args.standbyHeadcount,
      cohortsCount: args.activeSiteCohorts.length,
      dealsCount: args.openDealDemands.length,
    }),
    handler: async (args) => {
      const normalizedCohorts: typeof args.activeSiteCohorts = [];
      for (const c of args.activeSiteCohorts) {
        const prefNorm = normalizePrefecture(c.prefecture);
        if (!prefNorm.ok) {
          return {
            isError: true as const,
            error: `activeSiteCohorts[${c.siteKey}]: ${prefNorm.error}`,
          };
        }
        normalizedCohorts.push({ ...c, prefecture: prefNorm.value });
      }

      const normalizedDemands: typeof args.openDealDemands = [];
      for (const d of args.openDealDemands) {
        const prefNorm = normalizePrefecture(d.prefecture);
        if (!prefNorm.ok) {
          return {
            isError: true as const,
            error: `openDealDemands[${d.dealKey}]: ${prefNorm.error}`,
          };
        }
        normalizedDemands.push({ ...d, prefecture: prefNorm.value });
      }

      const {
        standbyHeadcount,
        avgHourlyRateYen,
        dailyHousingSupportFixedYen,
      } = args;
      const activeSiteCohorts = normalizedCohorts;
      const openDealDemands = normalizedDemands;

      // 労基法第12条/第26条に基づく1日あたり休業手当 + 固定社宅支援日額コスト
      const monthlyScheduled = avgHourlyRateYen * STANDARD_MONTHLY_HOURS;
      const avgDailyWage = Math.max(monthlyScheduled / 30.4, 0.6 * (monthlyScheduled / 21));
      const dailyStandbyCostPerPerson =
        0.6 * avgDailyWage * (1 + EMPLOYER_SI_RATE) + dailyHousingSupportFixedYen;

      // Supply pool: immediate standby + cohorts sorted by contractEndMonth ascending
      const baseMonthIndex =
        openDealDemands.length > 0
          ? Math.min(...openDealDemands.map((d) => parseYearMonth(d.startMonth).index))
          : parseYearMonth(new Date().toISOString().slice(0, 7)).index;

      interface SupplySlot {
        siteKey: string;
        prefecture: string;
        cropTypes: string[];
        availableFromIndex: number;
        remainingCount: number;
        isImmediateStandby: boolean;
      }

      const supplies: SupplySlot[] = [];
      if (standbyHeadcount > 0) {
        supplies.push({
          siteKey: "STANDBY-POOL",
          prefecture: "待機プール",
          cropTypes: ["汎用農業"],
          availableFromIndex: baseMonthIndex,
          availableFrom: formatYearMonth(baseMonthIndex),
          remainingCount: standbyHeadcount,
          isImmediateStandby: true,
        } as SupplySlot & { availableFrom: string });
      }

      for (const c of [...activeSiteCohorts].sort(
        (a, b) =>
          parseYearMonth(a.contractEndMonth).index - parseYearMonth(b.contractEndMonth).index,
      )) {
        supplies.push({
          siteKey: c.siteKey,
          prefecture: c.prefecture,
          cropTypes: c.cropTypes,
          availableFromIndex: parseYearMonth(c.contractEndMonth).index + 1,
          remainingCount: c.staffCount,
          isImmediateStandby: false,
        });
      }

      const sortedDeals = [...openDealDemands].sort(
        (a, b) => parseYearMonth(a.startMonth).index - parseYearMonth(b.startMonth).index,
      );

      const relayPairs: RelayPair[] = [];
      const complianceActions: {
        caseType: "dispatch_change";
        headcount: number;
        transferMonth: string;
        filingRule: string;
      }[] = [];

      const remainingDemand = new Map(sortedDeals.map((d) => [d.dealKey, d.requestedCount]));

      for (const deal of sortedDeals) {
        const dealStartIdx = parseYearMonth(deal.startMonth).index;
        const dealEndIdx = parseYearMonth(deal.endMonth).index;
        const dealDurationMonths = Math.max(1, dealEndIdx - dealStartIdx + 1);
        const dealIntensity = getIntensityProfile(deal.prefecture, deal.cropTypes);
        const dealPeakMonthIdx = parseYearMonth(deal.startMonth).month - 1;
        const intensityScore = dealIntensity[dealPeakMonthIdx] ?? 0.85;

        for (const sup of supplies) {
          const needed = remainingDemand.get(deal.dealKey) ?? 0;
          if (needed <= 0) break;
          if (sup.remainingCount <= 0) continue;
          // Cohort can relay if available on or before deal end (prefer <= dealStart + 1m)
          if (sup.availableFromIndex > dealEndIdx) continue;

          const matched = Math.min(needed, sup.remainingCount);
          const transferIdx = Math.max(sup.availableFromIndex, dealStartIdx);
          const transferMonth = formatYearMonth(transferIdx);
          const activeMonthsCovered = Math.max(1, dealEndIdx - transferIdx + 1);
          // Cap standby savings estimate per relay to realistic seasonal window (max 3 months / 63 days per worker)
          const savedMonthsPerWorker = Math.min(3, Math.min(dealDurationMonths, activeMonthsCovered));
          const estimatedStandbyDaysSaved = Math.round(
            matched * savedMonthsPerWorker * WORKING_DAYS_PER_MONTH * intensityScore,
          );
          const savedKyugyoTeateYen = Math.round(
            estimatedStandbyDaysSaved * dailyStandbyCostPerPerson,
          );

          relayPairs.push({
            fromSiteKey: sup.siteKey,
            fromPrefecture: sup.prefecture,
            toDealKey: deal.dealKey,
            toPrefecture: deal.prefecture,
            headcount: matched,
            transferMonth,
            estimatedStandbyDaysSaved,
            savedKyugyoTeateYen,
            rationale: sup.isImmediateStandby
              ? `待機プール ${matched}名を ${deal.prefecture}（${deal.cropTypes.join("・")}）へ即時配置し月間労働強度 ${(intensityScore * 100).toFixed(0)}% を確保`
              : `${sup.prefecture}（${sup.siteKey}）満了コホート ${matched}名を ${deal.prefecture}（${deal.cropTypes.join("・")}）へシームレスリレー接続`,
          });

          const deadlineExample = addDaysToMonthStart(transferMonth, 14);
          complianceActions.push({
            caseType: "dispatch_change",
            headcount: matched,
            transferMonth,
            filingRule: `【随時届出必須】特定技能所属機関（派遣元）は、実際の配属開始日（transferDate、例: ${transferMonth}-01 の場合 ${deadlineExample} まで）から14日以内に管轄出入国在留管理局へ「派遣先の変更（dispatch_change）」の随時届出を提出すること。事前許可不要だが遅延は届出義務違反となる。`,
          });

          sup.remainingCount -= matched;
          remainingDemand.set(deal.dealKey, needed - matched);
        }
      }

      const totalActiveStaff =
        standbyHeadcount + activeSiteCohorts.reduce((s, c) => s + c.staffCount, 0);

      // 12-month utilization forecast (before vs after relay)
      const monthlyUtilizationForecast: MonthlyUtilizationPoint[] = [];
      for (let m = 1; m <= 12; m++) {
        const idx = m - 1;
        if (totalActiveStaff === 0) {
          monthlyUtilizationForecast.push({
            month: m,
            utilizationBefore: 0,
            utilizationAfter: 0,
            standbyBefore: 0,
            standbyAfter: 0,
          });
          continue;
        }

        let weightedUtilBefore = 0;
        for (const c of activeSiteCohorts) {
          const prof = getIntensityProfile(c.prefecture, c.cropTypes);
          const endM = parseYearMonth(c.contractEndMonth).month;
          const activeFlag = m <= endM ? 1 : 0.25;
          weightedUtilBefore += c.staffCount * (prof[idx] ?? 0.85) * activeFlag;
        }

        const utilBefore = Math.min(1, Math.max(0, weightedUtilBefore / totalActiveStaff));
        const standbyBeforeCount = Math.max(
          0,
          Math.round(totalActiveStaff * (1 - utilBefore)),
        );

        const relayedStaff = relayPairs
          .filter((p) => parseYearMonth(p.transferMonth).month <= m)
          .reduce((s, p) => s + p.headcount, 0);
        const recoveredUnits = Math.min(standbyBeforeCount, relayedStaff);
        const standbyAfterCount = Math.max(0, standbyBeforeCount - recoveredUnits);
        const utilAfter = Math.min(
          1,
          Math.max(utilBefore, (totalActiveStaff - standbyAfterCount) / totalActiveStaff),
        );

        monthlyUtilizationForecast.push({
          month: m,
          utilizationBefore: Number(utilBefore.toFixed(3)),
          utilizationAfter: Number(utilAfter.toFixed(3)),
          standbyBefore: standbyBeforeCount,
          standbyAfter: standbyAfterCount,
        });
      }

      const totalEstimatedStandbyDaysSaved = relayPairs.reduce(
        (s, p) => s + p.estimatedStandbyDaysSaved,
        0,
      );
      const totalSavedKyugyoTeateYen = relayPairs.reduce(
        (s, p) => s + p.savedKyugyoTeateYen,
        0,
      );

      // Portfolio balance check vs 65-70% year-round base / 30-35% seasonal relay target
      const yearRoundStaff = activeSiteCohorts
        .filter((c) => isYearRoundCohort(c.cropTypes))
        .reduce((s, c) => s + c.staffCount, 0);
      const baseShare = totalActiveStaff > 0 ? yearRoundStaff / totalActiveStaff : 0;
      const basePct = (baseShare * 100).toFixed(1);
      const portfolioMixRecommendation =
        totalActiveStaff === 0
          ? "目標ポートフォリオ指針: 通年型ベース（畜産・養鶏・通年ハウス）65〜70% ＋ 季節リレー型（九州冬春 ↔ 関東・北日本春夏秋）30〜35% を維持し、年間待機日数を最小化してください。"
          : baseShare >= 0.65 && baseShare <= 0.75
            ? `最適バランス: 現在の通年型ベース比率は ${basePct}%（推奨目標 65〜70% 範囲内）。残余 ${((1 - baseShare) * 100).toFixed(1)}% の季節リレー枠で九州冬春↔関東・北日本春夏秋の循環運用が機能しています。`
            : baseShare < 0.65
              ? `通年ベース不足: 現在の通年型比率は ${basePct}%（推奨 65〜70% 未満）。冬期（12〜2月）待機リスク低減のため、畜産・養鶏・通年ハウス案件の比率引き上げを推奨します。`
              : `通年偏重・成長機会: 現在の通年型比率は ${basePct}%（推奨 65〜70% 超過）。高単価な季節ピーク（春夏秋露地・九州冬春）のリレー案件を 30〜35% まで組込むことで売上単価向上が見込めます。`;

      const degradedReasons: string[] = [];
      if (openDealDemands.length === 0) {
        degradedReasons.push("新規受け入れ案件（openDealDemands）が未入力のためリレー候補 0 件");
      }
      if (totalActiveStaff === 0) {
        degradedReasons.push("稼働中コホート・待機人員が 0 名のため稼働率予測はゼロ基準");
      }

      return {
        relayPairs,
        monthlyUtilizationForecast,
        totalEstimatedStandbyDaysSaved,
        totalSavedKyugyoTeateYen,
        complianceActions,
        portfolioMixRecommendation,
        degraded: degradedReasons.length > 0,
        degradedReasons,
        attribution: {
          source: isPublic
            ? "登録支援機関・派遣元事業者向け 12か月品目別労働強度モデル + 労働基準法第26条（休業手当）+ 出入国管理及び難民認定法第19条の18（随時届出）"
            : "スグクル 12か月品目別労働強度モデル + 労働基準法第26条（休業手当）+ 出入国管理及び難民認定法第19条の18（随時届出）",
          license: isPublic
            ? "政府標準利用規約 第2.0版"
            : "Proprietary + 政府標準利用規約 第2.0版",
          asOf: new Date().toISOString().slice(0, 10),
          note: "dispatch_change 随時届出は変更日（transferDate）から14日以内の提出が法定要件です。",
        },
        confidence: {
          overall: degradedReasons.length > 0 ? ("degraded" as const) : ("estimated" as const),
          perField: {
            relayPairs: openDealDemands.length > 0 ? ("estimated" as const) : ("missing" as const),
            monthlyUtilizationForecast: totalActiveStaff > 0 ? ("estimated" as const) : ("missing" as const),
            complianceActions: "actual" as const,
          },
          methodology:
            "通年型（畜産/養鶏/ハウス 0.92–1.0）と季節型（関東・北日本春夏秋 Apr–Nov / 九州冬春 Nov–May）の12か月強度表でリレー接続と休業手当削減額を推計。",
        },
      };
    },
  });
}
