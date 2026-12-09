/**
 * intel_plan_recruitment_leadtime — ロンボクLPK・国内転職・社内リレーの3トラック逆算スケジュール設計ツール。
 */

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { type IntelEngine, type McpEdition, normalizePrefecture } from "../core/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { MunicipalityAgriFetcher } from "../adapters/municipality-agri-fetcher.js";
import {
  type LeadtimeMilestone,
  PlanRecruitmentLeadtimeInputSchema,
  PlanRecruitmentLeadtimeOutputSchema,
  type TrackLeadtimePlan,
} from "../types/intel.js";
import { registerStandardTool } from "./register-standard-tool.js";

const CONTRACTS_PATH = resolve(import.meta.dirname ?? ".", "../data/sending-orgs/sugukuru-contracts.json");

interface ContractsFile {
  channelSummary?: {
    lombok_lpk?: { monthlyCohortSlots?: number; annualCapacity?: number };
    domestic_transfer?: { monthlyCohortSlots?: number; annualCapacity?: number };
  };
}

function addDays(dateStr: string, deltaDays: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

function diffDays(fromDate: string, toDate: string): number {
  const ms = Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

function overlapsFebAprPeak(startDate: string, endDate: string): boolean {
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  if (end < start) return false;
  const startYear = start.getUTCFullYear();
  const endYear = end.getUTCFullYear();
  for (let y = startYear; y <= endYear; y++) {
    const peakStart = new Date(Date.UTC(y, 1, 1)); // Feb 1
    const peakEnd = new Date(Date.UTC(y, 3, 30)); // Apr 30
    if (start <= peakEnd && end >= peakStart) {
      return true;
    }
  }
  return false;
}

function buildReverseMilestones(
  targetStartDate: string,
  steps: Array<{ step: string; durationDays: number }>,
): { milestones: LeadtimeMilestone[]; latestStartBy: string; totalLeadDays: number } {
  const totalLeadDays = steps.reduce((s, st) => s + st.durationDays, 0);
  let cursor = targetStartDate;
  const reversed: LeadtimeMilestone[] = [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const st = steps[i]!;
    const endDate = cursor;
    const startDate = addDays(endDate, -st.durationDays);
    reversed.push({
      step: st.step,
      startDate,
      endDate,
      durationDays: st.durationDays,
    });
    cursor = startDate;
  }
  return {
    milestones: reversed.reverse(),
    latestStartBy: cursor,
    totalLeadDays,
  };
}

export function registerPlanRecruitmentLeadtime(
  server: Pick<McpServer, "registerTool">,
  _engine: IntelEngine,
  edition: McpEdition = "sugukuru",
): void {
  const muniFetcher = new MunicipalityAgriFetcher();
  const isPublic = edition === "public";

  registerStandardTool(server, {
    name: "intel_plan_recruitment_leadtime",
    title: "採用・在留申請リードタイム逆算 / Recruitment & Visa Leadtime Planner",
    description: isPublic
      ? "希望稼働開始日から逆算し、海外教育訓練機関育成・国内転職（許可前就労不可）・既存スタッフ配置転換（14日以内事後届出）の実現可否と地方入管局別COE審査日数を算出する。" +
        " Reverse-schedule overseas training, domestic transfer, and relay tracks using regional ISA COE days."
      : "希望稼働開始日から逆算し、ロンボクLPK・国内転職（許可前就労不可）・社内リレー（14日以内事後届出）の実現可否、地方入管局別COE日数、LPK枠、代替トラック推奨を出力する。" +
        " Reverse-schedule Lombok LPK, domestic transfer, and internal relay tracks using regional ISA COE days.",
    inputSchema: PlanRecruitmentLeadtimeInputSchema,
    outputSchema: PlanRecruitmentLeadtimeOutputSchema,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    spanName: "plan_recruitment_leadtime",
    spanAttributes: (args) => ({
      prefecture: args.prefecture,
      track: args.track,
      requestedCount: args.requestedCount,
    }),
    handler: async (args) => {
      const prefNorm = normalizePrefecture(args.prefecture);
      if (!prefNorm.ok) {
        return {
          isError: true as const,
          error: `${prefNorm.error} 候補例: ${prefNorm.candidates.slice(0, 10).join("、")}…`,
        };
      }
      const prefecture = prefNorm.value;
      const {
        targetStartDate,
        currentDate: currentDateArg,
        requestedCount,
        track,
        entryJapaneseLevel,
        asatPassed,
      } = args;

      const currentDate = currentDateArg ?? new Date().toISOString().slice(0, 10);
      const availableDaysUntilTarget = diffDays(currentDate, targetStartDate);
      const bureau = muniFetcher.getBureauForPrefecture(prefecture);

      let lpkMonthlySlots = 15;
      let lpkAnnualCapacity = 180;
      let contractFallback = false;
      if (!isPublic) {
        try {
          const raw = await readFile(CONTRACTS_PATH, "utf-8");
          const parsed = JSON.parse(raw) as ContractsFile;
          lpkMonthlySlots = parsed.channelSummary?.lombok_lpk?.monthlyCohortSlots ?? 15;
          lpkAnnualCapacity = parsed.channelSummary?.lombok_lpk?.annualCapacity ?? 180;
        } catch {
          contractFallback = true;
        }
      }

      const selectedTracks: Array<"lombok_lpk" | "domestic_transfer" | "internal_relay"> =
        track === "all"
          ? ["lombok_lpk", "domestic_transfer", "internal_relay"]
          : [track];

      const plans: TrackLeadtimePlan[] = [];
      const overseasTrackLabel = isPublic ? "海外教育訓練機関（LPK等）" : "ロンボクLPK";

      // 1. lombok_lpk (~165-245 days)
      if (selectedTracks.includes("lombok_lpk")) {
        const trainingDays =
          entryJapaneseLevel === "none"
            ? asatPassed
              ? 75
              : 105
            : entryJapaneseLevel === "N5"
              ? asatPassed
                ? 45
                : 70
              : asatPassed
                ? 14
                : 35;
        const kp2miDays = 21;
        const councilDays = 14;
        const slotQueueMonths = Math.max(0, Math.ceil(requestedCount / Math.max(1, lpkMonthlySlots)) - 1);
        const queueDays = slotQueueMonths * 30;
        const approxAppStart = addDays(targetStartDate, -(bureau.coeAvgDays + 25));
        const peakApplied = overlapsFebAprPeak(approxAppStart, targetStartDate);
        const coeDays = bureau.coeAvgDays + (peakApplied ? bureau.febAprPeakBufferDays : 0);
        const arrivalAndOrientationDays = 21;

        const steps = [
          ...(queueDays > 0
            ? [{ step: `${overseasTrackLabel}コホート順番待ち（月${lpkMonthlySlots}名枠）`, durationDays: queueDays }]
            : []),
          {
            step: isPublic
              ? `海外教育訓練機関（LPK等）育成トラック（日本語${entryJapaneseLevel}→JFT-Basic・ASAT1号）`
              : `ロンボクLPK育成（日本語${entryJapaneseLevel}→JFT-Basic・ASAT1号）`,
            durationDays: trainingDays,
          },
          { step: "農業特定技能協議会 事前加入・受入要件確認", durationDays: councilDays },
          { step: "KP2MI / SISKOP2MI 送出承認・雇用契約締結", durationDays: kp2miDays },
          {
            step: `COE在留資格認定審査（${bureau.officialName}${peakApplied ? "＋2〜4月繁忙期+15日" : ""}）`,
            durationDays: coeDays,
          },
          { step: "査証発給・渡航・入国後生活オリエンテーション", durationDays: arrivalAndOrientationDays },
        ];

        const { milestones, latestStartBy, totalLeadDays } = buildReverseMilestones(
          targetStartDate,
          steps,
        );
        const feasible = availableDaysUntilTarget >= totalLeadDays;

        plans.push({
          track: "lombok_lpk",
          feasible,
          totalLeadDays,
          availableDaysUntilTarget,
          latestStartBy,
          projectedReadyDate: addDays(currentDate, totalLeadDays),
          bureauJurisdiction: bureau.officialName,
          isaReviewDays: coeDays,
          milestones,
          notes: [
            `標準リードタイム目安: 165〜245日（今回試算 ${totalLeadDays}日）。`,
            peakApplied
              ? `2〜4月入管繁忙期と重複するため+${bureau.febAprPeakBufferDays}日の安全バッファを加算済み。`
              : "非繁忙期ベースで算出（2〜4月申請時は+15日を推奨）。",
            requestedCount > lpkMonthlySlots
              ? `要請人数 ${requestedCount}名 が月間${overseasTrackLabel}コホート枠（${lpkMonthlySlots}名/月）を超過しているため +${queueDays}日 の枠待ちを加算。`
              : `月間${overseasTrackLabel}コホート枠（${lpkMonthlySlots}名/月）内で手配可能。`,
          ],
        });
      }

      // 2. domestic_transfer (~75-95 days)
      if (selectedTracks.includes("domestic_transfer")) {
        const matchingDays = 14;
        const approxAppStart = addDays(targetStartDate, -(bureau.statusChangeAvgDays + 10));
        const peakApplied = overlapsFebAprPeak(approxAppStart, targetStartDate);
        const changeDays =
          bureau.statusChangeAvgDays + (peakApplied ? bureau.febAprPeakBufferDays : 0);
        const onboardingDays = 7;

        const steps = [
          { step: "国内転職人材マッチング・面接・労働条件合意・協議会確認", durationDays: matchingDays },
          {
            step: `在留資格変更許可申請審査（${bureau.officialName}${peakApplied ? "＋2〜4月繁忙期+15日" : ""}）`,
            durationDays: changeDays,
          },
          { step: "許可取得・社宅転居・就労開始準備", durationDays: onboardingDays },
        ];

        const { milestones, latestStartBy, totalLeadDays } = buildReverseMilestones(
          targetStartDate,
          steps,
        );
        const feasible = availableDaysUntilTarget >= totalLeadDays;

        plans.push({
          track: "domestic_transfer",
          feasible,
          totalLeadDays,
          availableDaysUntilTarget,
          latestStartBy,
          projectedReadyDate: addDays(currentDate, totalLeadDays),
          bureauJurisdiction: bureau.officialName,
          isaReviewDays: changeDays,
          milestones,
          notes: [
            `標準リードタイム目安: 75〜95日（今回試算 ${totalLeadDays}日）。`,
            "【重要コンプライアンス】在留資格変更許可申請の審査中は新派遣先での就労不可（work prohibited until ISA approval）。必ず変更許可カード受領後に稼働開始すること。",
            peakApplied
              ? `2〜4月入管繁忙期バッファ+${bureau.febAprPeakBufferDays}日を加算済み。`
              : "通常期の標準変更審査日数を適用。",
          ],
        });
      }

      // 3. internal_relay (~7-14 days)
      if (selectedTracks.includes("internal_relay")) {
        const prepDays = requestedCount > 5 ? 14 : 10;
        const steps = [
          {
            step: isPublic
              ? "在籍待機・契約満了予定スタッフ選定・社宅/送迎ルート手配"
              : "社内待機・契約満了コホート選定・社宅/送迎ルート手配",
            durationDays: prepDays,
          },
        ];

        const { milestones, latestStartBy, totalLeadDays } = buildReverseMilestones(
          targetStartDate,
          steps,
        );
        const feasible = availableDaysUntilTarget >= totalLeadDays;
        const filingDeadlineAfterStart = addDays(targetStartDate, 14);

        plans.push({
          track: "internal_relay",
          feasible,
          totalLeadDays,
          availableDaysUntilTarget,
          latestStartBy,
          projectedReadyDate: addDays(currentDate, totalLeadDays),
          bureauJurisdiction: bureau.officialName,
          isaReviewDays: 0,
          milestones,
          notes: [
            `標準リードタイム目安: 7〜14日（今回試算 ${totalLeadDays}日）。事前許可不要のため最短で稼働可能。`,
            `【重要コンプライアンス】稼働開始日（${targetStartDate}）の後14日以内（${filingDeadlineAfterStart} 期限）に${bureau.officialName}へ「dispatch_change（派遣先変更）」随時届出を必ず提出すること。`,
          ],
        });
      }

      // Recommend best feasible track
      const preferredOrder: Array<"lombok_lpk" | "domestic_transfer" | "internal_relay"> = [
        "lombok_lpk",
        "domestic_transfer",
        "internal_relay",
      ];
      let recommendedTrack: "lombok_lpk" | "domestic_transfer" | "internal_relay" | null = null;
      for (const candidate of preferredOrder) {
        const found = plans.find((p) => p.track === candidate && p.feasible);
        if (found) {
          if (candidate === "lombok_lpk" && requestedCount > lpkAnnualCapacity) {
            continue;
          }
          recommendedTrack = found.track;
          break;
        }
      }

      const sufficientForRequest = requestedCount <= lpkAnnualCapacity;
      const degradedReasons: string[] = [];
      if (contractFallback) {
        degradedReasons.push("sugukuru-contracts.json 読込失敗のため既定スロット容量（15名/月・180名/年）を使用");
      }
      if (recommendedTrack === null) {
        degradedReasons.push(
          isPublic
            ? `指定希望日（${targetStartDate}、残余 ${availableDaysUntilTarget}日）までに選択トラックでの配属が間に合いません（国内転職・在籍者配置転換・開始日延期を検討してください）`
            : `指定希望日（${targetStartDate}、残余 ${availableDaysUntilTarget}日）までに選択トラックでの配属が間に合いません（国内転職または社内リレー・開始日延期を検討してください）`,
        );
      }

      return {
        targetStartDate,
        currentDate,
        prefecture,
        requestedCount,
        tracks: plans,
        recommendedTrack,
        lpkCapacityStatus: {
          availableAnnualCapacity: lpkAnnualCapacity,
          sufficientForRequest,
          note: sufficientForRequest
            ? `${overseasTrackLabel}標準年間枠 ${lpkAnnualCapacity}名（月${lpkMonthlySlots}名コホート）に対し、要請 ${requestedCount}名 は収容可能。`
            : `要請 ${requestedCount}名 が${overseasTrackLabel}標準年間枠 ${lpkAnnualCapacity}名 を超過しています。国内転職・複数送出機関併用が必要です。`,
        },
        degraded: degradedReasons.length > 0,
        degradedReasons,
        attribution: {
          source: isPublic
            ? "出入国在留管理庁「在留審査処理期間（2026-09）」+ KP2MI / 海外教育訓練機関（LPK等）標準リードタイムモデル"
            : "出入国在留管理庁「在留審査処理期間（2026-09）」+ スグクル送出契約枠（sugukuru-contracts.json）",
          sourceUrl: "https://www.moj.go.jp/isa/applications/resources/nyuukokukanri07_00140.html",
          license: isPublic
            ? "政府標準利用規約 第2.0版（CC BY 4.0 互換）"
            : "政府標準利用規約 第2.0版（CC BY 4.0 互換）+ Proprietary",
          asOf: new Date().toISOString().slice(0, 10),
          note: "地方局別の審査日数は全国平均からの運用調整値を含みます。",
        },
        confidence: {
          overall: contractFallback ? ("degraded" as const) : ("mixed" as const),
          perField: {
            isaReviewDays: bureau.isEstimatedRegionalAdjustment
              ? ("estimated" as const)
              : ("actual" as const),
            lpkCapacityStatus: isPublic || contractFallback ? ("estimated" as const) : ("actual" as const),
            milestones: "estimated" as const,
          },
          methodology: isPublic
            ? "targetStartDate から各トラック工程（LPK等育成・KP2MI・地方入管局COE/変更＋2〜4月+15日バッファ・配置転換14日以内事後届出）を逆算。"
            : "targetStartDate から各トラック工程（LPK等育成・KP2MI・地方入管局COE/変更＋2〜4月+15日バッファ・社内リレー14日以内事後届出）を逆算。",
        },
      };
    },
  });
}
