/**
 * Statutory Compliance Guards, FY2026 Minimum Wage Table, and Curated Surface A Presets.
 *
 * Statutory references enforced here:
 * - 社会保険労務士法 / 行政書士法: Mandatory non-removable `FY2026_SUBSIDY_DISCLAIMER`
 * - 労働者派遣法第30条の4 / 第23条第5項: `ROSHI_KYOTEI_NOTICE` & disclosed margin rate
 * - 最低賃金法 / 厚生労働省 令和8年度（FY2026）地域別最低賃金: `evaluateMinWageCompliance`
 * - 入管法第19条の18: `DISPATCH_CHANGE_14D_NOTICE` (transferDate + 14 days) & `DOMESTIC_TRANSFER_PRE_APPROVAL_NOTICE`
 */

export const FY2026_SUBSIDY_DISCLAIMER =
  "【重要・法令遵守注記】補助金・助成金の個別申請代行は社会保険労務士法（厚労省雇用関係助成金）または行政書士法上の専管業務に該当する場合があります。本出力は令和8年度（FY2026）公募要領の概要参照情報であり、実際の申請前には必ず管轄労働局・農政局・各自治体の最新公募要領および社会保険労務士等の専門家にご確認ください。" as const;

export const ROSHI_KYOTEI_NOTICE =
  "【労使協定方式・最賃遵守注記】派遣労働者（特定技能）の賃金は、労働者派遣法第30条の4に基づく労使協定方式による同種業務一般賃金水準、および配属先都道府県の令和8年度（FY2026）地域別最低賃金を双方上回る必要があります。また、待機期間中は労働基準法第26条により平均賃金の60%以上の休業手当支払義務が発生し、労働者派遣法第23条第5項に基づくマージン率の情報公開が義務付けられています。" as const;

export const DISPATCH_CHANGE_14D_NOTICE =
  "異動開始日（transferDate / startDate）から14日以内に管轄出入国在留管理局へ「派遣先の変更（dispatch_change）」随時届出の提出が必須です（事前許可不要・遅延は入管法上の届出義務違反）。" as const;

export const DOMESTIC_TRANSFER_PRE_APPROVAL_NOTICE =
  "国内転籍（domestic_transfer）トラックでは、出入国在留管理庁による在留資格変更許可が下りるまで新受入先での就労は一切禁止されます。" as const;

/**
 * Official MHLW FY2026 (令和8年度) Prefectural Minimum Wages (JPY/hour).
 * Source: 厚生労働省「地域別最低賃金の全国一覧」（令和8年度・全国加重平均 1,177円）.
 */
export const FY2026_PREFECTURE_MIN_WAGES: Readonly<Record<string, number>> = {
  北海道: 1131,
  青森県: 1090,
  岩手県: 1090,
  宮城県: 1098,
  秋田県: 1090,
  山形県: 1092,
  福島県: 1094,
  茨城県: 1136,
  栃木県: 1125,
  群馬県: 1120,
  埼玉県: 1196,
  千葉県: 1195,
  東京都: 1280,
  神奈川県: 1279,
  新潟県: 1108,
  富山県: 1119,
  石川県: 1113,
  福井県: 1112,
  山梨県: 1113,
  長野県: 1117,
  岐阜県: 1121,
  静岡県: 1154,
  愛知県: 1195,
  三重県: 1143,
  滋賀県: 1136,
  京都府: 1180,
  大阪府: 1231,
  兵庫県: 1172,
  奈良県: 1107,
  和歌山県: 1101,
  鳥取県: 1090,
  島根県: 1092,
  岡山県: 1104,
  広島県: 1141,
  山口県: 1101,
  徳島県: 1103,
  香川県: 1092,
  愛媛県: 1093,
  高知県: 1086,
  福岡県: 1114,
  佐賀県: 1095,
  長崎県: 1087,
  熊本県: 1092,
  大分県: 1096,
  宮崎県: 1085,
  鹿児島県: 1090,
  沖縄県: 1086,
} as const;

export const ALL_47_PREFECTURES = Object.keys(FY2026_PREFECTURE_MIN_WAGES) as readonly string[];

/**
 * Official MHLW FY2026 (令和8年度) Prefectural Minimum Wage Effective Dates (`YYYY-MM-DD`).
 * Source: 厚生労働省「地域別最低賃金の全国一覧」（令和8年度）.
 */
export const FY2026_PREFECTURE_MIN_WAGE_EFFECTIVE_FROM: Readonly<Record<string, string>> = {
  北海道: "2026-10-01",
  青森県: "2026-10-29",
  岩手県: "2026-12-01",
  宮城県: "2026-10-01",
  秋田県: "2026-10-14",
  山形県: "2026-10-30",
  福島県: "2026-10-16",
  茨城県: "2026-10-18",
  栃木県: "2026-10-01",
  群馬県: "2026-10-03",
  埼玉県: "2026-10-01",
  千葉県: "2026-10-01",
  東京都: "2026-10-01",
  神奈川県: "2026-10-01",
  新潟県: "2026-10-01",
  富山県: "2026-10-01",
  石川県: "2026-10-03",
  福井県: "2026-10-04",
  山梨県: "2026-11-01",
  長野県: "2026-10-02",
  岐阜県: "2026-10-01",
  静岡県: "2026-10-15",
  愛知県: "2026-10-01",
  三重県: "2026-10-01",
  滋賀県: "2026-10-03",
  京都府: "2026-11-16",
  大阪府: "2026-10-01",
  兵庫県: "2026-10-01",
  奈良県: "2026-10-04",
  和歌山県: "2026-10-03",
  鳥取県: "2026-10-03",
  島根県: "2026-10-10",
  岡山県: "2026-10-02",
  広島県: "2026-10-11",
  山口県: "2026-10-08",
  徳島県: "2026-11-01",
  香川県: "2026-10-01",
  愛媛県: "2026-11-01",
  高知県: "2026-10-29",
  福岡県: "2026-10-04",
  佐賀県: "2026-11-15",
  長崎県: "2026-11-02",
  熊本県: "2026-12-01",
  大分県: "2026-11-01",
  宮崎県: "2026-10-24",
  鹿児島県: "2026-10-25",
  沖縄県: "2026-12-02",
} as const;

/**
 * Returns today's calendar date in Japan Standard Time (Asia/Tokyo, UTC+9) as `YYYY-MM-DD`.
 * Accepts an optional `now` override for deterministic testing.
 */
export function getTodayJstIso(now: Date = new Date()): string {
  const jstMs = now.getTime() + 9 * 60 * 60 * 1000;
  const jst = new Date(jstMs);
  const year = jst.getUTCFullYear();
  const month = String(jst.getUTCMonth() + 1).padStart(2, "0");
  const day = String(jst.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function resolveCanonicalPrefectureKey(prefecture: string): string | null {
  const trimmed = prefecture.trim();
  if (!trimmed) return null;
  if (trimmed in FY2026_PREFECTURE_MIN_WAGES) {
    return trimmed;
  }
  if (trimmed === "北海道") return "北海道";
  if (trimmed === "東京") return "東京都";
  if (trimmed === "大阪" || trimmed === "京都") {
    return `${trimmed}府`;
  }
  const withKen = `${trimmed}県`;
  return withKen in FY2026_PREFECTURE_MIN_WAGES ? withKen : null;
}

/**
 * Looks up the FY2026 regional minimum wage (JPY/hour) for a Japanese prefecture.
 * Accepts full names (`"熊本県"`, `"東京都"`) or bare stems (`"熊本"`, `"東京"`).
 */
export function getPrefectureMinWage2026(prefecture: string): number | null {
  const canonical = resolveCanonicalPrefectureKey(prefecture);
  return canonical ? (FY2026_PREFECTURE_MIN_WAGES[canonical] ?? null) : null;
}

/**
 * Looks up the FY2026 regional minimum wage effective date (`YYYY-MM-DD`) for a Japanese prefecture.
 */
export function getPrefectureMinWageEffectiveFrom2026(prefecture: string): string | null {
  const canonical = resolveCanonicalPrefectureKey(prefecture);
  return canonical ? (FY2026_PREFECTURE_MIN_WAGE_EFFECTIVE_FROM[canonical] ?? null) : null;
}

export interface MinWageComplianceAssessment {
  hourlyRateYen: number;
  minWage2026Yen: number;
  minWageViolation: boolean;
  compliant: boolean;
  deltaYen: number;
  shortfallYen: number;
  recommendedAutoFixYen: number;
  quoteActionDisabled: boolean;
  statusLabel: string;
  roshiKyoteiNotice: string;
}

/**
 * Evaluates whether `hourlyRateYen` satisfies the FY2026 statutory regional minimum wage.
 */
export function evaluateMinWageCompliance(
  hourlyRateYen: number,
  minWage2026Yen: number,
): MinWageComplianceAssessment {
  const safeHourly = Number.isFinite(hourlyRateYen) ? hourlyRateYen : 0;
  const safeMinWage = Number.isFinite(minWage2026Yen) && minWage2026Yen > 0 ? minWage2026Yen : 0;
  const minWageViolation = safeHourly <= 0 || safeHourly < safeMinWage;
  const deltaYen = Math.round(safeHourly - safeMinWage);
  const shortfallYen = minWageViolation ? Math.max(0, Math.ceil(safeMinWage - safeHourly)) : 0;
  const recommendedAutoFixYen = Math.ceil(Math.max(safeHourly, safeMinWage, 1));

  const statusLabel = minWageViolation
    ? `【最賃違反警告】指定時給 ${safeHourly.toLocaleString("ja-JP")}円/時 は令和8年度地域別最低賃金 ${safeMinWage.toLocaleString("ja-JP")}円/時 を ${shortfallYen.toLocaleString("ja-JP")}円 下回っています（見積確定・相談送信不可）`
    : `最賃適合: 令和8年度地域別最低賃金 ${safeMinWage.toLocaleString("ja-JP")}円/時 を +${deltaYen.toLocaleString("ja-JP")}円 上回っています`;

  return {
    hourlyRateYen: safeHourly,
    minWage2026Yen: safeMinWage,
    minWageViolation,
    compliant: !minWageViolation,
    deltaYen,
    shortfallYen,
    recommendedAutoFixYen,
    quoteActionDisabled: minWageViolation,
    statusLabel,
    roshiKyoteiNotice: ROSHI_KYOTEI_NOTICE,
  };
}

// ==========================================================================
// 5 Curated Agricultural Dispatch Experience Presets (Surface A)
// ==========================================================================

export type WorkforcePresetId =
  | "pricing_roi"
  | "agri_crisis_map"
  | "seasonal_relay"
  | "harvest_leadtime"
  | "fy2026_subsidies";

export type WorkforcePresetToolName =
  | "intel_simulate_dispatch_unit_economics"
  | "intel_find_underserved_regions"
  | "intel_optimize_dispatch_relay"
  | "intel_plan_recruitment_leadtime"
  | "intel_find_subsidies_for_employer";

export interface WorkforceExperiencePreset {
  id: WorkforcePresetId;
  toolName: WorkforcePresetToolName;
  surfaceId: string;
  defaultActionName:
    | "recalculate_economics"
    | "auto_fix_min_wage"
    | "optimize_relay"
    | "plan_leadtime"
    | "refresh_tool";
  titleJa: string;
  shortLabelJa: string;
  subtitleJa: string;
  badgeJa: string;
  requiresSubsidyDisclaimer: boolean;
  defaultArguments: Readonly<Record<string, unknown>>;
}

export const WORKFORCE_EXPERIENCE_PRESETS: Readonly<
  Record<WorkforcePresetId, WorkforceExperiencePreset>
> = {
  pricing_roi: {
    id: "pricing_roi",
    toolName: "intel_simulate_dispatch_unit_economics",
    surfaceId: "workforce-simulate-dispatch-unit-economics",
    defaultActionName: "recalculate_economics",
    titleJa: "派遣単価・農家ROI試算",
    shortLabelJa: "単価・ROI試算",
    subtitleJa:
      "D_work=252日・派遣法第23条第5項マージン率・労基法第26条休業手当・令和8年度最低賃金チェック",
    badgeJa: "労使協定・最賃チェック付",
    requiresSubsidyDisclaimer: false,
    defaultArguments: {
      prefecture: "熊本県",
      cropTypes: ["施設園芸", "トマト"],
      hourlyRateYen: 1200,
      targetNetMarginRate: 0.18,
      monthlyScheduledHours: 168,
      overtimeHoursMonthly: 20,
      expectedAnnualStandbyDays: 12,
      farmerAlternativeCostMonthlyYen: 360000,
      expectedAvoidedCropLossYenMonthly: 120000,
    },
  },
  agri_crisis_map: {
    id: "agri_crisis_map",
    toolName: "intel_find_underserved_regions",
    surfaceId: "workforce-find-underserved-regions",
    defaultActionName: "refresh_tool",
    titleJa: "47都道府県 人手不足マップ",
    shortLabelJa: "47都道府県マップ",
    subtitleJa:
      "2025年農林業センサス基幹的農業従事者 × 特定技能在留統計 × 登録支援機関密度クロス分析",
    badgeJa: "2025農林業センサス",
    requiresSubsidyDisclaimer: false,
    defaultArguments: {
      industry: "農業",
    },
  },
  seasonal_relay: {
    id: "seasonal_relay",
    toolName: "intel_optimize_dispatch_relay",
    surfaceId: "workforce-optimize-dispatch-relay",
    defaultActionName: "optimize_relay",
    titleJa: "12ヶ月 季節リレー最適化",
    shortLabelJa: "季節リレー最適化",
    subtitleJa:
      "九州冬春（ピーマン・トマト）× 関東・高冷地夏秋（レタス・高原野菜）接続による待機ゼロ化",
    badgeJa: "dispatch_change +14日管理",
    requiresSubsidyDisclaimer: false,
    defaultArguments: {
      standbyHeadcount: 4,
      avgHourlyRateYen: 1200,
      dailyHousingSupportFixedYen: 1500,
      activeSiteCohorts: [
        {
          siteKey: "miyazaki-winter-bellpepper",
          prefecture: "宮崎県",
          cropTypes: ["ピーマン", "露地野菜"],
          staffCount: 4,
          contractEndMonth: "2027-05",
        },
        {
          siteKey: "kumamoto-winter-tomato",
          prefecture: "熊本県",
          cropTypes: ["トマト", "露地野菜"],
          staffCount: 3,
          contractEndMonth: "2027-05",
        },
      ],
      openDealDemands: [
        {
          dealKey: "ibaraki-summer-leafy",
          prefecture: "茨城県",
          cropTypes: ["レタス", "露地野菜"],
          requestedCount: 4,
          startMonth: "2027-05",
          endMonth: "2027-10",
        },
        {
          dealKey: "nagano-highland-veg",
          prefecture: "長野県",
          cropTypes: ["高原野菜", "キャベツ"],
          requestedCount: 3,
          startMonth: "2027-05",
          endMonth: "2027-10",
        },
      ],
    },
  },
  harvest_leadtime: {
    id: "harvest_leadtime",
    toolName: "intel_plan_recruitment_leadtime",
    surfaceId: "workforce-plan-recruitment-leadtime",
    defaultActionName: "plan_leadtime",
    titleJa: "収穫期逆算リードタイム",
    shortLabelJa: "逆算リードタイム",
    subtitleJa:
      "ロンボクLPK育成・国内転籍・社内リレー3トラック逆算（地方入管COE審査日数・2〜4月繁忙期考慮）",
    badgeJa: "入管審査・繁忙期+15日考慮",
    requiresSubsidyDisclaimer: false,
    defaultArguments: {
      targetStartDate: "2027-10-01",
      get currentDate(): string {
        return getTodayJstIso();
      },
      prefecture: "宮崎県",
      requestedCount: 4,
      track: "all",
      entryJapaneseLevel: "N4_JFT_passed",
      asatPassed: true,
    },
  },
  fy2026_subsidies: {
    id: "fy2026_subsidies",
    toolName: "intel_find_subsidies_for_employer",
    surfaceId: "workforce-find-subsidies-for-employer",
    defaultActionName: "refresh_tool",
    titleJa: "令和8年度 補助金チェッカー",
    shortLabelJa: "FY2026補助金",
    subtitleJa:
      "農水省「雇用就農資金」・厚労省助成金公式カタログ + J-Grants ライブ照会（社労士法遵守注記付）",
    badgeJa: "社労士法遵守注記ロック",
    requiresSubsidyDisclaimer: true,
    defaultArguments: {
      prefecture: "熊本県",
      industry: "農業",
      includeClosedSubsidies: false,
    },
  },
} as const;

export const WORKFORCE_PRESET_LIST: readonly WorkforceExperiencePreset[] = [
  WORKFORCE_EXPERIENCE_PRESETS.pricing_roi,
  WORKFORCE_EXPERIENCE_PRESETS.agri_crisis_map,
  WORKFORCE_EXPERIENCE_PRESETS.seasonal_relay,
  WORKFORCE_EXPERIENCE_PRESETS.harvest_leadtime,
  WORKFORCE_EXPERIENCE_PRESETS.fy2026_subsidies,
] as const;

/**
 * Builds fresh default arguments for `intel_plan_recruitment_leadtime` with `currentDate`
 * computed dynamically in JST (or overridden explicitly for deterministic tests).
 */
export function createHarvestLeadtimeDefaultArguments(
  currentDateOverride?: string,
): Record<string, unknown> {
  return {
    ...WORKFORCE_EXPERIENCE_PRESETS.harvest_leadtime.defaultArguments,
    currentDate:
      typeof currentDateOverride === "string" && currentDateOverride.trim().length > 0
        ? currentDateOverride.trim()
        : getTodayJstIso(),
  };
}

/**
 * Resolves a preset by either `WorkforcePresetId` (`"pricing_roi"`) or MCP `toolName`
 * (`"intel_simulate_dispatch_unit_economics"`).
 */
export function getWorkforcePreset(idOrToolName: string): WorkforceExperiencePreset | undefined {
  if (idOrToolName in WORKFORCE_EXPERIENCE_PRESETS) {
    return WORKFORCE_EXPERIENCE_PRESETS[idOrToolName as WorkforcePresetId];
  }
  return WORKFORCE_PRESET_LIST.find((p) => p.toolName === idOrToolName);
}
