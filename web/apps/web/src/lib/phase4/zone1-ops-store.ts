/**
 * Phase 4 Zone 1 Internal Ops Store, Effective Standby Detector & JST Visa Radar
 * (`src/lib/phase4/zone1-ops-store.ts`).
 *
 * Zone 1 SSOT Rules:
 * - Holds internal Sugukuru staff, visa cases, and open deal demands (contains PII).
 * - NEVER exposes raw `residence_card_number` or `passport_number` even to Zone 1 UI
 *   (always masked via `maskResidenceCard` / `maskPassport`).
 * - NEVER crosses into Zone 2 (`ssw-workforce-intel-mcp`) directly — all outbound
 *   analytical payloads MUST pass through `airlock-aggregator.ts`.
 * - Persisted on `globalThis.__sugukuruPhase4OpsStore` so Next.js App Router handlers
 *   and Vitest suites share state deterministically.
 */

import { randomUUID } from "node:crypto";
import {
  EFFECTIVE_STANDBY_COMPANY_SENTINEL,
  type EffectiveStandbyItem,
  type EffectiveStandbySummary,
  type OpsRole,
  PHASE4_VISA_CASE_STEPS,
  PHASE4_VISA_STEP_RANK,
  type Phase4VisaCaseStep,
  type VisaRadarItem,
  type VisaRadarSeverity,
  type VisaRadarSummary,
  type Zone1OpenDealDemand,
  type Zone1StaffRecord,
  type Zone1StaffUiView,
  type Zone1VisaCaseRecord,
} from "./types";

// ============================================================================
// Domain Errors
// ============================================================================

export class Phase4NotFoundError extends Error {
  readonly code = "PHASE4_NOT_FOUND" as const;
  readonly httpStatus = 404 as const;

  constructor(message: string) {
    super(message);
    this.name = "Phase4NotFoundError";
  }
}

export class Phase4ConflictError extends Error {
  readonly code = "PHASE4_CONFLICT" as const;
  readonly httpStatus = 409 as const;

  constructor(message: string) {
    super(message);
    this.name = "Phase4ConflictError";
  }
}

export class Phase4ValidationError extends Error {
  readonly code = "PHASE4_VALIDATION_ERROR" as const;
  readonly httpStatus = 400 as const;

  constructor(message: string) {
    super(message);
    this.name = "Phase4ValidationError";
  }
}

// ============================================================================
// JST Date & Calendar Helpers
// ============================================================================

const JST_YMD_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Tokyo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const JST_TIME_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Tokyo",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

/**
 * Returns today's calendar date in JST (`Asia/Tokyo`) formatted as `YYYY-MM-DD`.
 */
export function getTodayJstYmd(now: Date = new Date()): string {
  return JST_YMD_FORMATTER.format(now);
}

/**
 * Returns an ISO-8601 timestamp anchored to `+09:00` (JST).
 */
export function getNowJstTimestamp(now: Date = new Date()): string {
  const ymd = JST_YMD_FORMATTER.format(now);
  const hms = JST_TIME_FORMATTER.format(now);
  return `${ymd}T${hms}+09:00`;
}

function parseYmdUtc(ymd: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!match) {
    throw new Phase4ValidationError(`無効な日付形式です（YYYY-MM-DD必須）: ${ymd}`);
  }
  return {
    year: Number.parseInt(match[1]!, 10),
    month: Number.parseInt(match[2]!, 10),
    day: Number.parseInt(match[3]!, 10),
  };
}

export function addCalendarDaysYmd(ymd: string, deltaDays: number): string {
  const { year, month, day } = parseYmdUtc(ymd);
  const dt = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return dt.toISOString().slice(0, 10);
}

/**
 * Adds `deltaMonths` calendar months with safe end-of-month clamping
 * (e.g. `2026-12-31 + 2 months -> 2027-02-28`, used for 入管 特例期間 +2か月).
 */
export function addCalendarMonthsYmd(ymd: string, deltaMonths: number): string {
  const { year, month, day } = parseYmdUtc(ymd);
  const zeroBasedMonth = month - 1 + deltaMonths;
  const targetYear = year + Math.floor(zeroBasedMonth / 12);
  const targetMonthZero = ((zeroBasedMonth % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(
    Date.UTC(targetYear, targetMonthZero + 1, 0),
  ).getUTCDate();
  const clampedDay = Math.min(day, lastDayOfTargetMonth);
  const dt = new Date(Date.UTC(targetYear, targetMonthZero, clampedDay));
  return dt.toISOString().slice(0, 10);
}

export function diffCalendarDaysYmd(fromYmd: string, toYmd: string): number {
  const a = parseYmdUtc(fromYmd);
  const b = parseYmdUtc(toYmd);
  const msA = Date.UTC(a.year, a.month - 1, a.day);
  const msB = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((msB - msA) / 86_400_000);
}

// ============================================================================
// PII Masking Helpers (Strict Zone 1 UI Protection)
// ============================================================================

/**
 * Masks a 12-character residence card number so raw values NEVER reach the UI:
 * `"AB12345678CD"` -> `"********78CD"`.
 */
export function maskResidenceCard(raw: string): string {
  const cleaned = raw.trim();
  if (cleaned.length <= 4) {
    return "********";
  }
  return `********${cleaned.slice(-4)}`;
}

/**
 * Masks a passport number so raw values NEVER reach the UI:
 * `"C1234567"` -> `"*****4567"`.
 */
export function maskPassport(raw: string): string {
  const cleaned = raw.trim();
  if (cleaned.length <= 4) {
    return "*****";
  }
  return `*****${cleaned.slice(-4)}`;
}

/**
 * Masks a staff member's full name for compact visa radar tables.
 */
export function maskStaffName(fullName: string): string {
  const cleaned = fullName.trim();
  if (cleaned.length <= 1) return "***";
  return `${cleaned.slice(0, 1)}***${cleaned.slice(-1)}`;
}

// ============================================================================
// Statutory 休業手当 Calculator (Labor Standards Act Art. 12 & Art. 26)
// ============================================================================

const STANDARD_MONTHLY_HOURS = 168; // 21 days * 8h
const MONTHLY_STANDBY_DAYS = 21;
const EMPLOYER_SI_RATE = 0.155;

/**
 * Calculates daily and full-month 休業手当 (Labor Standards Act Art. 12 & Art. 26)
 * including employer statutory social insurance burden (`1 + 0.155`), aligned 100%
 * with Phase 1/2 unit economics formulas.
 */
export function calculateStandbyKyugyoTeate(
  hourlyRateYen: number,
  standbyDays = MONTHLY_STANDBY_DAYS,
): { dailyKyugyoTeateYen: number; monthlyKyugyoTeateYen: number } {
  const monthlyScheduled = Math.max(0, hourlyRateYen) * STANDARD_MONTHLY_HOURS;
  const avgDailyWage = Math.max(monthlyScheduled / 30.4, 0.6 * (monthlyScheduled / 21));
  const dailyRaw = 0.6 * avgDailyWage * (1 + EMPLOYER_SI_RATE);
  return {
    dailyKyugyoTeateYen: Math.round(dailyRaw),
    monthlyKyugyoTeateYen: Math.round(dailyRaw * standbyDays),
  };
}

// ============================================================================
// Effective Standby Detector (`稼働中 × 配属先検討中` + `待機中`)
// ============================================================================

export function toZone1StaffUiView(staff: Zone1StaffRecord): Zone1StaffUiView {
  const isExplicitStandby = staff.current_status === "待機中";
  const isHiddenEffectiveStandby =
    staff.current_status === "稼働中" &&
    staff.current_company.trim() === EFFECTIVE_STANDBY_COMPANY_SENTINEL;
  const isEffectiveStandby = isExplicitStandby || isHiddenEffectiveStandby;

  const standbyCategory = isExplicitStandby
    ? "explicit_standby"
    : isHiddenEffectiveStandby
      ? "effective_standby"
      : "active";

  const standbyReason = isExplicitStandby
    ? "明示的待機ステータス（待機中）"
    : isHiddenEffectiveStandby
      ? "実質待機検知：ステータス「稼働中」かつ派遣先「配属先検討中」"
      : null;

  const kyugyo = isEffectiveStandby
    ? calculateStandbyKyugyoTeate(staff.hourly_rate_yen).monthlyKyugyoTeateYen
    : 0;

  return {
    id: staff.id,
    full_name: staff.full_name,
    nationality: staff.nationality,
    residence_card_masked: maskResidenceCard(staff.residence_card_number),
    passport_masked: maskPassport(staff.passport_number),
    visa_type: staff.visa_type,
    visa_expiry_date: staff.visa_expiry_date,
    current_status: staff.current_status,
    current_company: staff.current_company,
    prefecture: staff.prefecture,
    municipality: staff.municipality,
    crop_types: [...staff.crop_types],
    hourly_rate_yen: staff.hourly_rate_yen,
    billing_rate_yen: staff.billing_rate_yen,
    assignment_end_date: staff.assignment_end_date,
    standby_category: standbyCategory,
    is_effective_standby: isEffectiveStandby,
    standby_reason: standbyReason,
    monthly_kyugyo_teate_risk_yen: kyugyo,
  };
}

/**
 * Detects BOTH explicit `待機中` staff AND disguised/effective standby staff
 * (`current_status === "稼働中"` AND `current_company === "配属先検討中"`),
 * computing per-staff and total monthly 休業手当 burn risk (LSA Art. 12/26).
 */
export function detectEffectiveStandby(
  staffList: readonly Zone1StaffRecord[],
): EffectiveStandbySummary {
  const items: EffectiveStandbyItem[] = [];
  let explicitStandbyCount = 0;
  let effectiveHiddenStandbyCount = 0;
  let activeAssignedCount = 0;
  let totalMonthlyKyugyoTeateBurnYen = 0;

  for (const record of staffList) {
    const view = toZone1StaffUiView(record);
    if (view.standby_category === "explicit_standby") {
      explicitStandbyCount += 1;
      const calc = calculateStandbyKyugyoTeate(record.hourly_rate_yen);
      totalMonthlyKyugyoTeateBurnYen += calc.monthlyKyugyoTeateYen;
      items.push({
        staff: view,
        category: "explicit_standby",
        reason: view.standby_reason ?? "明示的待機ステータス（待機中）",
        dailyKyugyoTeateYen: calc.dailyKyugyoTeateYen,
        monthlyKyugyoTeateYen: calc.monthlyKyugyoTeateYen,
      });
    } else if (view.standby_category === "effective_standby") {
      effectiveHiddenStandbyCount += 1;
      const calc = calculateStandbyKyugyoTeate(record.hourly_rate_yen);
      totalMonthlyKyugyoTeateBurnYen += calc.monthlyKyugyoTeateYen;
      items.push({
        staff: view,
        category: "effective_standby",
        reason:
          view.standby_reason ??
          "実質待機検知：ステータス「稼働中」かつ派遣先「配属先検討中」",
        dailyKyugyoTeateYen: calc.dailyKyugyoTeateYen,
        monthlyKyugyoTeateYen: calc.monthlyKyugyoTeateYen,
      });
    } else if (record.current_status === "稼働中") {
      activeAssignedCount += 1;
    }
  }

  return {
    totalStaffCount: staffList.length,
    activeAssignedCount,
    totalStandbyCount: items.length,
    explicitStandbyCount,
    effectiveHiddenStandbyCount,
    totalMonthlyKyugyoTeateBurnYen,
    items,
  };
}

// ============================================================================
// Visa Special-Period & 14-Day Radar (JST-Aware)
// ============================================================================

const SEVERITY_ORDER: Record<VisaRadarSeverity, number> = {
  critical: 0,
  warning: 1,
  ok: 2,
};

function getAllowedNextSteps(current: Phase4VisaCaseStep): Phase4VisaCaseStep[] {
  const rank = PHASE4_VISA_STEP_RANK[current];
  return PHASE4_VISA_CASE_STEPS.filter((step) => PHASE4_VISA_STEP_RANK[step] > rank);
}

function minYmd(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return a <= b ? a : b;
}

/**
 * Evaluates a single visa case against JST calendar date.
 */
export function evaluateSingleVisaCase(
  visaCase: Zone1VisaCaseRecord,
  todayJst: string = getTodayJstYmd(),
): VisaRadarItem {
  const alerts: string[] = [];
  const isCompleted = visaCase.step === "COMPLETED";

  const specialPeriodUntil =
    visaCase.special_period_until ??
    (visaCase.case_type === "renewal" &&
    visaCase.step === "SUBMITTED" &&
    visaCase.visa_expiry_date
      ? addCalendarMonthsYmd(visaCase.visa_expiry_date, 2)
      : null);

  const inSpecialPeriod =
    !isCompleted &&
    visaCase.case_type === "renewal" &&
    visaCase.step === "SUBMITTED" &&
    visaCase.visa_expiry_date !== null &&
    todayJst > visaCase.visa_expiry_date &&
    specialPeriodUntil !== null &&
    todayJst <= specialPeriodUntil;

  let effectiveDeadline: string | null = null;
  let missingDeadlineAlert = false;

  if (visaCase.case_type === "dispatch_change") {
    const triggerPlus14 = visaCase.trigger_date
      ? addCalendarDaysYmd(visaCase.trigger_date, 14)
      : null;
    effectiveDeadline = minYmd(visaCase.deadline, triggerPlus14);

    if (!isCompleted && visaCase.deadline === null) {
      missingDeadlineAlert = true;
      alerts.push(
        "【期限未入力警告】dispatch_change 随時届出の deadline が未設定です（入管法第19条の18：異動後14日以内）。",
      );
    }
  } else if (visaCase.case_type === "renewal") {
    effectiveDeadline = inSpecialPeriod
      ? specialPeriodUntil
      : minYmd(visaCase.deadline, visaCase.visa_expiry_date);
  } else {
    effectiveDeadline = visaCase.deadline ?? visaCase.visa_expiry_date;
  }

  const daysRemaining = effectiveDeadline
    ? diffCalendarDaysYmd(todayJst, effectiveDeadline)
    : null;

  if (inSpecialPeriod && specialPeriodUntil) {
    alerts.push(
      `【特例期間稼働中】在留期間満了日(${visaCase.visa_expiry_date})経過済み・申請中特例期限 ${specialPeriodUntil} まで合法就労可（残り${daysRemaining ?? 0}日）。`,
    );
  }

  let severity: VisaRadarSeverity = "ok";

  if (isCompleted) {
    severity = "ok";
  } else if (visaCase.case_type === "dispatch_change") {
    if (daysRemaining !== null && daysRemaining < 0) {
      severity = "critical";
      alerts.push(
        `【法令違反リスク】dispatch_change 届出期限(${effectiveDeadline})を${Math.abs(daysRemaining)}日超過しています！`,
      );
    } else if (missingDeadlineAlert) {
      severity = daysRemaining === null || daysRemaining <= 7 ? "critical" : "warning";
    } else if (daysRemaining !== null && daysRemaining <= 5) {
      severity = "critical";
      alerts.push(
        `【緊急届出】dispatch_change 随時届出まで残り${daysRemaining}日（期限: ${effectiveDeadline}）。`,
      );
    } else if (daysRemaining !== null && daysRemaining <= 10) {
      severity = "warning";
      alerts.push(
        `dispatch_change 随時届出の期限が近づいています（残り${daysRemaining}日）。`,
      );
    }
  } else if (visaCase.case_type === "renewal") {
    if (inSpecialPeriod) {
      severity = daysRemaining !== null && daysRemaining <= 14 ? "critical" : "warning";
    } else if (daysRemaining !== null && daysRemaining < 0) {
      severity = "critical";
      alerts.push(
        `【不法残留リスク】在留期間満了日(${effectiveDeadline})を${Math.abs(daysRemaining)}日超過・未申請です！`,
      );
    } else if (daysRemaining !== null && daysRemaining <= 30) {
      severity = "critical";
      alerts.push(
        `【緊急更新】在留期間満了まで残り${daysRemaining}日（30日以内）。至急入管申請を完了してください。`,
      );
    } else if (daysRemaining !== null && daysRemaining <= 60) {
      severity = "warning";
      alerts.push(`在留期間更新の準備期間です（満了まで残り${daysRemaining}日）。`);
    }
  } else {
    // transfer / coe
    if (daysRemaining !== null && daysRemaining <= 14) {
      severity = "critical";
      alerts.push(`申請期限まで残り${daysRemaining}日です（期限: ${effectiveDeadline}）。`);
    } else if (daysRemaining !== null && daysRemaining <= 35) {
      severity = "warning";
      alerts.push(`申請進捗を確認してください（期限まで残り${daysRemaining}日）。`);
    }
  }

  return {
    visaCase: {
      ...visaCase,
      special_period_until: specialPeriodUntil,
    },
    daysRemaining,
    inSpecialPeriod,
    severity,
    effectiveDeadline,
    missingDeadlineAlert,
    alerts,
    allowedNextSteps: getAllowedNextSteps(visaCase.step),
  };
}

/**
 * Evaluates all Zone 1 visa cases using JST (`Asia/Tokyo`) and returns sorted radar items.
 */
export function evaluateVisaRadar(
  visaCases: readonly Zone1VisaCaseRecord[],
  todayJst: string = getTodayJstYmd(),
): VisaRadarSummary {
  const items = visaCases
    .map((vc) => evaluateSingleVisaCase(vc, todayJst))
    .sort((a, b) => {
      const sevDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
      if (sevDiff !== 0) return sevDiff;
      const dA = a.daysRemaining ?? 9999;
      const dB = b.daysRemaining ?? 9999;
      return dA - dB;
    });

  let criticalCount = 0;
  let warningCount = 0;
  let okCount = 0;
  let inSpecialPeriodCount = 0;
  let missingDeadlineCount = 0;

  for (const item of items) {
    if (item.severity === "critical") criticalCount += 1;
    else if (item.severity === "warning") warningCount += 1;
    else okCount += 1;

    if (item.inSpecialPeriod) inSpecialPeriodCount += 1;
    if (item.missingDeadlineAlert) missingDeadlineCount += 1;
  }

  return {
    todayJst,
    totalCases: items.length,
    criticalCount,
    warningCount,
    okCount,
    inSpecialPeriodCount,
    missingDeadlineCount,
    items,
  };
}

// ============================================================================
// Process-Level Zone 1 Ops Store State (`globalThis.__sugukuruPhase4OpsStore`)
// ============================================================================

export interface Zone1OpsStoreState {
  staff: Map<string, Zone1StaffRecord>;
  visaCases: Map<string, Zone1VisaCaseRecord>;
  openDeals: Map<string, Zone1OpenDealDemand>;
}

declare global {
  // eslint-disable-next-line no-var
  var __sugukuruPhase4OpsStore: Zone1OpsStoreState | undefined;
}

function createInitialZone1OpsStore(todayJst: string = getTodayJstYmd()): Zone1OpsStoreState {
  const staffList: Zone1StaffRecord[] = [
    // --- 3 Effective Standby Staff (`稼働中` × `配属先検討中` = 実質待機) ---
    {
      id: "staff_km_01",
      full_name: "ブディ・サントソ",
      nationality: "インドネシア",
      residence_card_number: "AB12345678CD",
      passport_number: "C4829101",
      visa_type: "SSW1_AGRI",
      visa_expiry_date: addCalendarDaysYmd(todayJst, 16), // <30d critical renewal!
      current_status: "稼働中",
      current_company: EFFECTIVE_STANDBY_COMPANY_SENTINEL,
      prefecture: "熊本県",
      municipality: "八代市",
      crop_types: ["施設園芸", "トマト"],
      hourly_rate_yen: 1200,
      billing_rate_yen: 0,
      assignment_end_date: addCalendarDaysYmd(todayJst, -3),
    },
    {
      id: "staff_km_02",
      full_name: "アグス・プラタマ",
      nationality: "インドネシア",
      residence_card_number: "EF23456789GH",
      passport_number: "C4829102",
      visa_type: "SSW1_AGRI",
      visa_expiry_date: addCalendarDaysYmd(todayJst, 210),
      current_status: "稼働中",
      current_company: EFFECTIVE_STANDBY_COMPANY_SENTINEL,
      prefecture: "熊本県",
      municipality: "阿蘇市",
      crop_types: ["トマト", "いちご"],
      hourly_rate_yen: 1180,
      billing_rate_yen: 0,
      assignment_end_date: addCalendarDaysYmd(todayJst, -1),
    },
    {
      id: "staff_mz_01",
      full_name: "リズキ・ハキム",
      nationality: "インドネシア",
      residence_card_number: "IJ34567890KL",
      passport_number: "C4829103",
      visa_type: "SSW1_AGRI",
      visa_expiry_date: addCalendarDaysYmd(todayJst, 165),
      current_status: "稼働中",
      current_company: EFFECTIVE_STANDBY_COMPANY_SENTINEL,
      prefecture: "宮崎県",
      municipality: "西都市",
      crop_types: ["ピーマン", "施設園芸"],
      hourly_rate_yen: 1150,
      billing_rate_yen: 0,
      assignment_end_date: addCalendarDaysYmd(todayJst, -5),
    },

    // --- 1 Explicit Standby Staff (`待機中`) ---
    {
      id: "staff_mz_02",
      full_name: "デウィ・サリ",
      nationality: "インドネシア",
      residence_card_number: "MN45678901OP",
      passport_number: "C4829104",
      visa_type: "SSW1_AGRI",
      visa_expiry_date: addCalendarDaysYmd(todayJst, 240),
      current_status: "待機中",
      current_company: EFFECTIVE_STANDBY_COMPANY_SENTINEL,
      prefecture: "宮崎県",
      municipality: "都城市",
      crop_types: ["ピーマン", "きゅうり"],
      hourly_rate_yen: 1160,
      billing_rate_yen: 0,
      assignment_end_date: addCalendarDaysYmd(todayJst, -7),
    },

    // --- Active Cohorts across Kumamoto, Miyazaki, Ibaraki, Hokkaido, Gunma ---
    {
      id: "staff_km_03",
      full_name: "アフマド・ファウジ",
      nationality: "インドネシア",
      residence_card_number: "QR56789012ST",
      passport_number: "C4829105",
      visa_type: "SSW1_AGRI",
      visa_expiry_date: addCalendarDaysYmd(todayJst, -12), // SUBMITTED 特例期間 active!
      current_status: "稼働中",
      current_company: "株式会社くまもとグリーンファーム",
      prefecture: "熊本県",
      municipality: "八代市",
      crop_types: ["施設園芸", "トマト"],
      hourly_rate_yen: 1210,
      billing_rate_yen: 1920,
      assignment_end_date: addCalendarDaysYmd(todayJst, 45),
    },
    {
      id: "staff_km_04",
      full_name: "シティ・ラフマ",
      nationality: "インドネシア",
      residence_card_number: "UV67890123WX",
      passport_number: "C4829106",
      visa_type: "SSW1_AGRI",
      visa_expiry_date: addCalendarDaysYmd(todayJst, 290),
      current_status: "稼働中",
      current_company: "株式会社くまもとグリーンファーム",
      prefecture: "熊本県",
      municipality: "八代市",
      crop_types: ["施設園芸", "トマト"],
      hourly_rate_yen: 1210,
      billing_rate_yen: 1920,
      assignment_end_date: addCalendarDaysYmd(todayJst, 45),
    },
    {
      id: "staff_mz_03",
      full_name: "ヘンドラ・ウィジャヤ",
      nationality: "インドネシア",
      residence_card_number: "YZ78901234AB",
      passport_number: "C4829107",
      visa_type: "SSW1_AGRI",
      visa_expiry_date: addCalendarDaysYmd(todayJst, 48), // Warning renewal
      current_status: "稼働中",
      current_company: "みやざきサンシャイン農園株式会社",
      prefecture: "宮崎県",
      municipality: "西都市",
      crop_types: ["ピーマン", "露地野菜"],
      hourly_rate_yen: 1180,
      billing_rate_yen: 1860,
      assignment_end_date: addCalendarDaysYmd(todayJst, 35),
    },
    {
      id: "staff_mz_04",
      full_name: "プトゥ・マヘンドラ",
      nationality: "インドネシア",
      residence_card_number: "CD89012345EF",
      passport_number: "C4829108",
      visa_type: "SSW1_AGRI",
      visa_expiry_date: addCalendarDaysYmd(todayJst, 310),
      current_status: "稼働中",
      current_company: "みやざきサンシャイン農園株式会社",
      prefecture: "宮崎県",
      municipality: "西都市",
      crop_types: ["ピーマン", "露地野菜"],
      hourly_rate_yen: 1180,
      billing_rate_yen: 1860,
      assignment_end_date: addCalendarDaysYmd(todayJst, 35),
    },
    {
      id: "staff_ib_01",
      full_name: "ユスフ・ラマダン",
      nationality: "インドネシア",
      residence_card_number: "GH90123456IJ",
      passport_number: "C4829109",
      visa_type: "SSW1_AGRI",
      visa_expiry_date: addCalendarDaysYmd(todayJst, 275),
      current_status: "稼働中",
      current_company: "茨城ほこた野菜生産組合",
      prefecture: "茨城県",
      municipality: "鉾田市",
      crop_types: ["レタス", "露地野菜"],
      hourly_rate_yen: 1240,
      billing_rate_yen: 1980,
      assignment_end_date: addCalendarDaysYmd(todayJst, 150),
    },
    {
      id: "staff_ib_02",
      full_name: "イルファン・ヌグロホ",
      nationality: "インドネシア",
      residence_card_number: "KL01234567MN",
      passport_number: "C4829110",
      visa_type: "SSW1_AGRI",
      visa_expiry_date: addCalendarDaysYmd(todayJst, 225),
      current_status: "稼働中",
      current_company: "茨城ほこた野菜生産組合",
      prefecture: "茨城県",
      municipality: "鉾田市",
      crop_types: ["レタス", "露地野菜"],
      hourly_rate_yen: 1240,
      billing_rate_yen: 1980,
      assignment_end_date: addCalendarDaysYmd(todayJst, 150),
    },
    {
      id: "staff_hk_01",
      full_name: "ダルマ・サプトラ",
      nationality: "インドネシア",
      residence_card_number: "OP12345678QR",
      passport_number: "C4829111",
      visa_type: "SSW1_AGRI",
      visa_expiry_date: addCalendarDaysYmd(todayJst, 330),
      current_status: "稼働中",
      current_company: "とかち大草原酪農株式会社",
      prefecture: "北海道",
      municipality: "帯広市",
      crop_types: ["酪農", "畜産"],
      hourly_rate_yen: 1250,
      billing_rate_yen: 2020,
      assignment_end_date: addCalendarDaysYmd(todayJst, 300),
    },
    {
      id: "staff_hk_02",
      full_name: "ファジャール・セティアワン",
      nationality: "インドネシア",
      residence_card_number: "ST23456789UV",
      passport_number: "C4829112",
      visa_type: "SSW1_AGRI",
      visa_expiry_date: addCalendarDaysYmd(todayJst, 340),
      current_status: "稼働中",
      current_company: "とかち大草原酪農株式会社",
      prefecture: "北海道",
      municipality: "帯広市",
      crop_types: ["酪農", "畜産"],
      hourly_rate_yen: 1250,
      billing_rate_yen: 2020,
      assignment_end_date: addCalendarDaysYmd(todayJst, 300),
    },
    {
      id: "staff_gn_01",
      full_name: "エコ・プルノモ",
      nationality: "インドネシア",
      residence_card_number: "WX34567890YZ",
      passport_number: "C4829113",
      visa_type: "SSW1_AGRI",
      visa_expiry_date: addCalendarDaysYmd(todayJst, 260),
      current_status: "稼働中",
      current_company: "嬬恋高原キャベツ農場株式会社",
      prefecture: "群馬県",
      municipality: "嬬恋村",
      crop_types: ["キャベツ", "露地野菜"],
      hourly_rate_yen: 1200,
      billing_rate_yen: 1930,
      assignment_end_date: addCalendarDaysYmd(todayJst, 120),
    },
    {
      id: "staff_gn_02",
      full_name: "山田 健太郎（受入調整）",
      nationality: "インドネシア",
      residence_card_number: "ZA45678901BC",
      passport_number: "C4829114",
      visa_type: "SSW1_AGRI",
      visa_expiry_date: addCalendarDaysYmd(todayJst, 285),
      current_status: "稼働中",
      current_company: "嬬恋高原キャベツ農場株式会社",
      prefecture: "群馬県",
      municipality: "嬬恋村",
      crop_types: ["キャベツ", "露地野菜"],
      hourly_rate_yen: 1200,
      billing_rate_yen: 1930,
      assignment_end_date: addCalendarDaysYmd(todayJst, 120),
    },
  ];

  const specialExpiry = addCalendarDaysYmd(todayJst, -12);
  const visaCasesList: Zone1VisaCaseRecord[] = [
    // 1. <30d critical renewal
    {
      id: "visa_renewal_critical_01",
      staff_id: "staff_km_01",
      staff_name: "ブディ・サントソ",
      staff_name_masked: maskStaffName("ブディ・サントソ"),
      case_type: "renewal",
      step: "DOCS_COLLECTING",
      prefecture: "熊本県",
      company_name: EFFECTIVE_STANDBY_COMPANY_SENTINEL,
      visa_expiry_date: addCalendarDaysYmd(todayJst, 16),
      trigger_date: null,
      deadline: addCalendarDaysYmd(todayJst, 16),
      special_period_until: null,
      notes: "在留期間更新（満了まで16日）。住民税課税証明書回収待ち。",
    },
    // 2. SUBMITTED 特例期間 active (expiry passed, within +2 months)
    {
      id: "visa_renewal_special_02",
      staff_id: "staff_km_03",
      staff_name: "アフマド・ファウジ",
      staff_name_masked: maskStaffName("アフマド・ファウジ"),
      case_type: "renewal",
      step: "SUBMITTED",
      prefecture: "熊本県",
      company_name: "株式会社くまもとグリーンファーム",
      visa_expiry_date: specialExpiry,
      trigger_date: addCalendarDaysYmd(todayJst, -25),
      deadline: specialExpiry,
      special_period_until: addCalendarMonthsYmd(specialExpiry, 2),
      notes: "福岡出入国在留管理局へオンライン申請済。特例期間内で合法就労継続中。",
    },
    // 3. Urgent dispatch_change (+14d rule, deadline in 3 days)
    {
      id: "visa_dc_urgent_03",
      staff_id: "staff_ib_01",
      staff_name: "ユスフ・ラマダン",
      staff_name_masked: maskStaffName("ユスフ・ラマダン"),
      case_type: "dispatch_change",
      step: "PENDING",
      prefecture: "茨城県",
      company_name: "茨城ほこた野菜生産組合",
      visa_expiry_date: addCalendarDaysYmd(todayJst, 275),
      trigger_date: addCalendarDaysYmd(todayJst, -11),
      deadline: addCalendarDaysYmd(todayJst, 3),
      special_period_until: null,
      notes: "九州→茨城リレー異動に伴う派遣先変更随時届出（入管法第19条の18・14日以内）。",
    },
    // 4. Critical dispatch_change with deadline === null alert!
    {
      id: "visa_dc_nulldeadline_04",
      staff_id: "staff_gn_01",
      staff_name: "エコ・プルノモ",
      staff_name_masked: maskStaffName("エコ・プルノモ"),
      case_type: "dispatch_change",
      step: "DOCS_COLLECTING",
      prefecture: "群馬県",
      company_name: "嬬恋高原キャベツ農場株式会社",
      visa_expiry_date: addCalendarDaysYmd(todayJst, 260),
      trigger_date: addCalendarDaysYmd(todayJst, -9),
      deadline: null,
      special_period_until: null,
      notes: "群馬リレー配置転換済みだが期限欄(deadline)未入力。trigger_date+14日で自動監視中。",
    },
    // 5. Upcoming renewal warning (~48 days)
    {
      id: "visa_renewal_warn_05",
      staff_id: "staff_mz_03",
      staff_name: "ヘンドラ・ウィジャヤ",
      staff_name_masked: maskStaffName("ヘンドラ・ウィジャヤ"),
      case_type: "renewal",
      step: "PENDING",
      prefecture: "宮崎県",
      company_name: "みやざきサンシャイン農園株式会社",
      visa_expiry_date: addCalendarDaysYmd(todayJst, 48),
      trigger_date: null,
      deadline: addCalendarDaysYmd(todayJst, 48),
      special_period_until: null,
      notes: "次回更新案件。西都市契約延長確認後に必要書類回収を開始予定。",
    },
    // 6. On-track COE/transfer case
    {
      id: "visa_coe_ontrack_06",
      staff_id: "staff_hk_01",
      staff_name: "ダルマ・サプトラ",
      staff_name_masked: maskStaffName("ダルマ・サプトラ"),
      case_type: "coe",
      step: "SUBMITTED_READY",
      prefecture: "北海道",
      company_name: "とかち大草原酪農株式会社",
      visa_expiry_date: addCalendarDaysYmd(todayJst, 330),
      trigger_date: addCalendarDaysYmd(todayJst, -10),
      deadline: addCalendarDaysYmd(todayJst, 85),
      special_period_until: null,
      notes: "帯広酪農増員枠のロンボクLPKコホートCOE申請準備完了。",
    },
  ];

  const openDealsList: Zone1OpenDealDemand[] = [
    {
      deal_id: "deal_ib_hokota_01",
      company_name: "茨城常総フレッシュファーム株式会社",
      prefecture: "茨城県",
      municipality: "鉾田市",
      crop_types: ["レタス", "露地野菜"],
      requested_count: 4,
      target_start_date: addCalendarDaysYmd(todayJst, 35),
      offered_hourly_rate_yen: 1240,
      stage: "negotiation",
    },
    {
      deal_id: "deal_hk_obihiro_02",
      company_name: "帯広フロンティア牧場株式会社",
      prefecture: "北海道",
      municipality: "帯広市",
      crop_types: ["酪農", "畜産"],
      requested_count: 3,
      target_start_date: addCalendarDaysYmd(todayJst, 195),
      offered_hourly_rate_yen: 1260,
      stage: "agreement",
    },
    {
      deal_id: "deal_km_yatsushiro_03",
      company_name: "熊本阿蘇ベジタブルズ株式会社",
      prefecture: "熊本県",
      municipality: "八代市",
      crop_types: ["施設園芸", "トマト"],
      requested_count: 3,
      target_start_date: addCalendarDaysYmd(todayJst, 110),
      offered_hourly_rate_yen: 1210,
      stage: "proposal",
    },
    {
      deal_id: "deal_gn_tsumagoi_04",
      company_name: "浅間山麓高原野菜農園株式会社",
      prefecture: "群馬県",
      municipality: "嬬恋村",
      crop_types: ["キャベツ", "露地野菜"],
      requested_count: 4,
      target_start_date: addCalendarDaysYmd(todayJst, 50),
      offered_hourly_rate_yen: 1210,
      stage: "preparation",
    },
    {
      deal_id: "deal_mz_saito_05",
      company_name: "宮崎さいとピーマン農園株式会社",
      prefecture: "宮崎県",
      municipality: "西都市",
      crop_types: ["ピーマン", "施設園芸"],
      requested_count: 2,
      target_start_date: addCalendarDaysYmd(todayJst, 220),
      offered_hourly_rate_yen: 1180,
      stage: "negotiation",
    },
  ];

  return {
    staff: new Map(staffList.map((s) => [s.id, s])),
    visaCases: new Map(visaCasesList.map((v) => [v.id, v])),
    openDeals: new Map(openDealsList.map((d) => [d.deal_id, d])),
  };
}

function getOrInitStore(): Zone1OpsStoreState {
  if (!globalThis.__sugukuruPhase4OpsStore) {
    globalThis.__sugukuruPhase4OpsStore = createInitialZone1OpsStore();
  }
  return globalThis.__sugukuruPhase4OpsStore;
}

/**
 * Resets the Zone 1 Phase 4 Ops store to clean seeded state (for Vitest suites).
 */
export function resetPhase4OpsStoreForTesting(todayJst?: string): void {
  globalThis.__sugukuruPhase4OpsStore = createInitialZone1OpsStore(todayJst);
}

/**
 * Returns the live internal Zone 1 store state (server-side only; NEVER serialize
 * raw `staff` records directly to HTTP responses — use `getZone1OpsDashboardSnapshot`).
 */
export function getZone1OpsStoreState(): Zone1OpsStoreState {
  return getOrInitStore();
}

export interface Zone1OpsDashboardSnapshot {
  todayJst: string;
  generatedAtJst: string;
  staff: Zone1StaffUiView[];
  standby: EffectiveStandbySummary;
  visaRadar: VisaRadarSummary;
  openDeals: Zone1OpenDealDemand[];
}

/**
 * Builds a complete UI-safe Zone 1 operational dashboard snapshot.
 * Raw residence card numbers and passport numbers are ALWAYS stripped & masked.
 */
export function getZone1OpsDashboardSnapshot(
  todayJst: string = getTodayJstYmd(),
): Zone1OpsDashboardSnapshot {
  const store = getOrInitStore();
  const rawStaff = [...store.staff.values()];
  const rawVisaCases = [...store.visaCases.values()];
  const rawDeals = [...store.openDeals.values()].map((d) => ({
    ...d,
    crop_types: [...d.crop_types],
  }));

  return {
    todayJst,
    generatedAtJst: getNowJstTimestamp(),
    staff: rawStaff.map(toZone1StaffUiView),
    standby: detectEffectiveStandby(rawStaff),
    visaRadar: evaluateVisaRadar(rawVisaCases, todayJst),
    openDeals: rawDeals,
  };
}

// ============================================================================
// Zone 1 Mutations (Monotonic Visa Steps & Standby Relay Reassignment)
// ============================================================================

export interface AdvanceVisaCaseResult {
  visaCase: Zone1VisaCaseRecord;
  radarItem: VisaRadarItem;
  previousStep: Phase4VisaCaseStep;
  specialPeriodAutoComputed: boolean;
}

/**
 * Advances a Zone 1 visa case along strict monotonic forward-only progression:
 * `PENDING -> DOCS_COLLECTING -> SUBMITTED_READY -> SUBMITTED -> APPROVED -> COMPLETED`.
 *
 * - Rejects edits on already-`COMPLETED` cases with HTTP `409` (`Phase4ConflictError`).
 * - Rejects backward or same-step transitions with HTTP `409` (`Phase4ConflictError`).
 * - Automatically computes `special_period_until` (`visa_expiry_date + 2 months`)
 *   when a `renewal` transitions to `SUBMITTED`.
 */
export function advanceVisaCaseStep(
  caseId: string,
  nextStep: Phase4VisaCaseStep,
  note?: string,
  operatorRole: OpsRole = "ops_admin",
  todayJst: string = getTodayJstYmd(),
): AdvanceVisaCaseResult {
  const store = getOrInitStore();
  const existing = store.visaCases.get(caseId.trim());
  if (!existing) {
    throw new Phase4NotFoundError(`ビザ案件「${caseId}」が見つかりません。`);
  }

  if (existing.step === "COMPLETED") {
    throw new Phase4ConflictError(
      `ビザ案件「${caseId}」は既に COMPLETED 済みのため変更できません（409 Conflict）。`,
    );
  }

  const currentRank = PHASE4_VISA_STEP_RANK[existing.step];
  const nextRank = PHASE4_VISA_STEP_RANK[nextStep];
  if (nextRank <= currentRank) {
    throw new Phase4ConflictError(
      `ビザ進捗の逆戻り・同一ステップ更新は禁止されています（現在: ${existing.step} → 指定: ${nextStep}）。`,
    );
  }

  const previousStep = existing.step;
  let specialPeriodAutoComputed = false;
  let updatedSpecialPeriod = existing.special_period_until;

  if (
    existing.case_type === "renewal" &&
    nextStep === "SUBMITTED" &&
    existing.visa_expiry_date
  ) {
    updatedSpecialPeriod = addCalendarMonthsYmd(existing.visa_expiry_date, 2);
    specialPeriodAutoComputed = true;
  }

  const timestampJst = getNowJstTimestamp();
  const auditLine = `[${timestampJst} / ${operatorRole}] ${previousStep} → ${nextStep}${
    note && note.trim() ? `: ${note.trim()}` : ""
  }`;
  const updatedNotes = existing.notes
    ? `${existing.notes}\n${auditLine}`
    : auditLine;

  const updated: Zone1VisaCaseRecord = {
    ...existing,
    step: nextStep,
    special_period_until: updatedSpecialPeriod,
    notes: updatedNotes,
  };

  store.visaCases.set(updated.id, updated);

  return {
    visaCase: { ...updated },
    radarItem: evaluateSingleVisaCase(updated, todayJst),
    previousStep,
    specialPeriodAutoComputed,
  };
}

export interface ReassignStandbyOptions {
  targetMunicipality?: string;
  cropTypes?: string[];
  transferDate?: string;
  assignmentEndDate?: string | null;
}

export interface ReassignStandbyResult {
  staff: Zone1StaffUiView;
  createdVisaCase: Zone1VisaCaseRecord;
  createdRadarItem: VisaRadarItem;
  transferDate: string;
  filingDeadline: string;
}

/**
 * Transitions an effective-standby (or explicit-standby) staff member into a planned
 * relay cohort (`current_status = "稼働中"`, `current_company = targetCompany`,
 * `prefecture = targetPrefecture`) and automatically creates a tracked `dispatch_change`
 * (+14 days JST) filing record so statutory Immigration Control Act Art. 19-18 deadlines
 * never fall through the cracks.
 */
export function assignStandbyStaffToRelayCohort(
  staffId: string,
  targetPrefecture: string,
  targetCompany: string,
  operatorRole: OpsRole = "ops_admin",
  options?: ReassignStandbyOptions,
): ReassignStandbyResult {
  const store = getOrInitStore();
  const existing = store.staff.get(staffId.trim());
  if (!existing) {
    throw new Phase4NotFoundError(`スタッフ「${staffId}」が見つかりません。`);
  }

  const preView = toZone1StaffUiView(existing);
  if (!preView.is_effective_standby) {
    throw new Phase4ConflictError(
      `スタッフ「${staffId}」は待機中・実質待機状態ではないためリレー再配置できません（現在: ${existing.current_status} / ${existing.current_company}）。`,
    );
  }

  const trimmedPref = targetPrefecture.trim();
  const trimmedCompany = targetCompany.trim();
  if (!trimmedPref || !trimmedCompany) {
    throw new Phase4ValidationError("配属先都道府県と受入企業名を指定してください。");
  }
  if (trimmedCompany === EFFECTIVE_STANDBY_COMPANY_SENTINEL) {
    throw new Phase4ValidationError(
      `受入企業名に「${EFFECTIVE_STANDBY_COMPANY_SENTINEL}」は指定できません。`,
    );
  }

  const todayJst = getTodayJstYmd();
  const transferDate = options?.transferDate?.trim() || todayJst;
  const filingDeadline = addCalendarDaysYmd(transferDate, 14);
  const nextAssignmentEnd =
    options?.assignmentEndDate !== undefined
      ? options.assignmentEndDate
      : addCalendarDaysYmd(transferDate, 150);

  const updatedStaff: Zone1StaffRecord = {
    ...existing,
    current_status: "稼働中",
    current_company: trimmedCompany,
    prefecture: trimmedPref,
    municipality: options?.targetMunicipality?.trim() || existing.municipality,
    crop_types:
      options?.cropTypes && options.cropTypes.length > 0
        ? [...options.cropTypes]
        : [...existing.crop_types],
    billing_rate_yen:
      existing.billing_rate_yen > 0
        ? existing.billing_rate_yen
        : Math.ceil((existing.hourly_rate_yen * 1.58) / 10) * 10,
    assignment_end_date: nextAssignmentEnd,
  };

  store.staff.set(updatedStaff.id, updatedStaff);

  const newCaseId = `visa_dc_auto_${randomUUID().slice(0, 8)}`;
  const timestampJst = getNowJstTimestamp();
  const createdVisaCase: Zone1VisaCaseRecord = {
    id: newCaseId,
    staff_id: updatedStaff.id,
    staff_name: updatedStaff.full_name,
    staff_name_masked: maskStaffName(updatedStaff.full_name),
    case_type: "dispatch_change",
    step: "PENDING",
    prefecture: trimmedPref,
    company_name: trimmedCompany,
    visa_expiry_date: updatedStaff.visa_expiry_date,
    trigger_date: transferDate,
    deadline: filingDeadline,
    special_period_until: null,
    notes: `[${timestampJst} / ${operatorRole}] リレー再配置（${existing.prefecture} → ${trimmedPref}）に伴い自動起票。異動日 ${transferDate} から14日以内（期限: ${filingDeadline}）に随時届出を実施。`,
  };

  store.visaCases.set(createdVisaCase.id, createdVisaCase);

  return {
    staff: toZone1StaffUiView(updatedStaff),
    createdVisaCase: { ...createdVisaCase },
    createdRadarItem: evaluateSingleVisaCase(createdVisaCase, todayJst),
    transferDate,
    filingDeadline,
  };
}
