/**
 * Monthly Overtime, Margin Rate & Timecard Drift Billing Engine
 * (`src/lib/phase3/overtime-billing-engine.ts`).
 *
 * Implements Sugukuru Data Dictionary §2.8 (`company_attendance_rules`) and
 * §6.4 (`新保農園パターン` — timecard vs submitted report drift detection):
 *
 * - Compares BOTH `"1日8時間超"` (daily > 8h) AND `"週40時間超"` (weekly > 40h)
 *   overtime rules across a realistic 4-week agricultural harvest shift pattern.
 * - Computes late-night hours (`22:00–05:00`, `+25%`) and overtime premium (`+25%`)
 *   under Labor Standards Act Art. 37.
 * - Computes Worker Dispatch Act Art. 23(5) disclosed margin rate:
 *   `(billingRateYen - hourlyRateYen) / billingRateYen`.
 * - Detects timecard vs client-reported hours drift (`>= 1.0h/person/month`)
 *   to prevent freee invoicing discrepancies before billing close.
 */

import type { CompanyAttendanceRule, OvertimeCalculation } from "./types";

export interface OvertimeBillingSimulationParams {
  billingRateYen: number;
  hourlyRateYen: number;
  headcount: number;
  attendanceRule: Pick<
    CompanyAttendanceRule,
    | "overtime_calculation"
    | "standard_start"
    | "standard_end"
    | "standard_break"
    | "standard_days_per_week"
    | "night_premium_start"
    | "night_premium_end"
  > &
    Partial<CompanyAttendanceRule>;
  /**
   * Optional per-day worked hours for one representative week (e.g. `[9.5, 9.0, 8.5, 7.0, 7.0, 5.0, 0]`).
   * If omitted, derived deterministically from `attendanceRule` with realistic harvest-day variance.
   */
  sampleWeeklyShiftHours?: number[];
  /**
   * Optional explicit monthly late-night hours per person (22:00–05:00).
   * If omitted, derived from `standard_start`/`standard_end` overlap with `night_premium_start`/`night_premium_end`.
   */
  nightHoursPerPersonMonthly?: number;
  /** Number of weeks per billing cycle (default: 4 weeks = 28-day standard comparison) */
  weeksPerMonth?: number;
  /**
   * Client-submitted monthly hours per person (e.g. from FAX/Excel report).
   * Compared against raw timecard calculated hours to detect >= 1.0h drift.
   */
  reportedMonthlyHoursPerPerson?: number;
}

export interface OvertimeRuleBreakdown {
  method: OvertimeCalculation;
  regularHoursMonthlyPerPerson: number;
  overtimeHoursMonthlyPerPerson: number;
  nightHoursMonthlyPerPerson: number;
  totalHoursMonthlyPerPerson: number;
  regularBillingPerWorkerYen: number;
  overtimeBillingPerWorkerYen: number;
  nightPremiumBillingPerWorkerYen: number;
  totalMonthlyInvoicePerWorkerYen: number;
  totalMonthlyInvoiceAllWorkersYen: number;
  totalMonthlyWagePerWorkerYen: number;
  totalMonthlyWageAllWorkersYen: number;
}

export interface OvertimeRuleComparison {
  dailyOvertimeHoursMonthly: number;
  weeklyOvertimeHoursMonthly: number;
  overtimeHoursDeltaMonthly: number;
  monthlyInvoiceDeltaPerWorkerYen: number;
  monthlyInvoiceDeltaTotalYen: number;
  absMonthlyInvoiceDeltaTotalYen: number;
  higherCostMethod: OvertimeCalculation | "equal";
  legalNote: string;
}

export interface TimecardDriftWarning {
  detected: boolean;
  thresholdHours: number;
  rawTimecardHoursPerPerson: number;
  reportedMonthlyHoursPerPerson: number | null;
  diffHoursPerPerson: number;
  absDiffHoursPerPerson: number;
  monthlyBillingRiskYen: number;
  guidance: string;
}

export interface OvertimeBillingSimulationResult {
  headcount: number;
  billingRateYen: number;
  hourlyRateYen: number;
  weeksPerMonth: number;
  weeklyShiftHours: number[];
  selectedMethod: OvertimeCalculation;
  overtimePremiumRate: number;
  nightPremiumRate: number;
  /** Worker Dispatch Act Art. 23(5) disclosed margin ratio (0..1, clamped >= 0) */
  disclosedMarginRate: number;
  /** Worker Dispatch Act Art. 23(5) disclosed margin percentage (e.g. 36.5) */
  disclosedMarginPercent: number;
  /** True when billingRateYen < hourlyRateYen (inverse margin / loss-making rate) */
  negativeMarginDetected: boolean;
  /** Selected rule convenience fields (matching `attendanceRule.overtime_calculation`) */
  regularHoursMonthlyPerPerson: number;
  overtimeHoursMonthlyPerPerson: number;
  nightHoursMonthlyPerPerson: number;
  totalHoursMonthlyPerPerson: number;
  totalMonthlyInvoicePerWorkerYen: number;
  totalMonthlyInvoiceAllWorkersYen: number;
  totalMonthlyWagePerWorkerYen: number;
  totalMonthlyWageAllWorkersYen: number;
  /** Side-by-side comparison of both statutory calculation styles */
  dailyRuleBreakdown: OvertimeRuleBreakdown;
  weeklyRuleBreakdown: OvertimeRuleBreakdown;
  selectedRuleBreakdown: OvertimeRuleBreakdown;
  ruleComparison: OvertimeRuleComparison;
  /** Timecard vs reported hours drift detector (Data Dict §2.8 & §6.4) */
  driftWarning: TimecardDriftWarning;
}

const DAILY_STATUTORY_LIMIT_HOURS = 8;
const WEEKLY_STATUTORY_LIMIT_HOURS = 40;
const OVERTIME_PREMIUM_RATE = 0.25;
const NIGHT_PREMIUM_RATE = 0.25;
const DRIFT_THRESHOLD_HOURS = 1.0;

function parseTimeToMinutes(hhmm: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return 0;
  const h = Number(match[1]);
  const m = Number(match[2]);
  return Math.max(0, Math.min(24 * 60, h * 60 + m));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Computes how many hours a work window `[workStart, workEnd]` overlaps with a
 * night premium window `[nightStart, nightEnd]` (supporting overnight wrap like `22:00`–`05:00`).
 */
export function computeNightOverlapHoursPerShift(
  workStartHhMm: string,
  workEndHhMm: string,
  nightStartHhMm = "22:00",
  nightEndHhMm = "05:00",
): number {
  const ws = parseTimeToMinutes(workStartHhMm);
  let we = parseTimeToMinutes(workEndHhMm);
  if (we === ws) {
    return 0;
  }
  if (we < ws) {
    we += 24 * 60;
  }

  const ns = parseTimeToMinutes(nightStartHhMm);
  const ne = parseTimeToMinutes(nightEndHhMm);

  // Build night intervals across [0, 48h] to cover overnight shifts cleanly
  const nightIntervals: Array<[number, number]> = [];
  if (ns > ne) {
    // Wraps midnight, e.g. 22:00 - 05:00 -> [0, 300], [1320, 1740], [2760, 3180]
    nightIntervals.push([0, ne], [ns, 24 * 60 + ne], [24 * 60 + ns, 48 * 60]);
  } else if (ns < ne) {
    nightIntervals.push([ns, ne], [24 * 60 + ns, 24 * 60 + ne]);
  }

  let overlapMinutes = 0;
  for (const [a, b] of nightIntervals) {
    const start = Math.max(ws, a);
    const end = Math.min(we, b);
    if (end > start) {
      overlapMinutes += end - start;
    }
  }
  return round2(overlapMinutes / 60);
}

/**
 * Builds a realistic 7-day agricultural shift pattern reflecting harvest-day variance
 * (peak harvest/shipping days above 8h + rain/sorting days below 8h) so that
 * `"1日8時間超"` and `"週40時間超"` show concrete operational differences.
 */
function buildDefaultWeeklyShiftPattern(
  rule: OvertimeBillingSimulationParams["attendanceRule"],
): number[] {
  const startMin = parseTimeToMinutes(rule.standard_start || "08:00");
  let endMin = parseTimeToMinutes(rule.standard_end || "17:00");
  if (endMin <= startMin) {
    endMin += 24 * 60;
  }
  const scheduledDailyHours = Math.max(
    4,
    round2((endMin - startMin - (rule.standard_break ?? 60)) / 60),
  );
  const days = Math.max(1, Math.min(7, Math.round(rule.standard_days_per_week || 5)));

  // Realistic agricultural day-by-day variance offsets around scheduled daily hours
  // (e.g., Mon/Tue harvest push +1.5h/+1.0h, Wed +0.5h, Thu/Fri sorting -1.0h, Sat short shipping)
  const varianceByDayCount: Record<number, number[]> = {
    1: [1.5],
    2: [1.5, 0.5],
    3: [1.5, 1.0, -0.5],
    4: [1.5, 1.0, 0.5, -1.0],
    5: [1.5, 1.0, 0.5, -1.0, -1.0],
    6: [1.5, 1.0, 0.5, -1.0, -1.0, -3.0],
    7: [1.5, 1.0, 0.5, -1.0, -1.0, -2.5, -3.5],
  };

  const offsets = varianceByDayCount[days] ?? varianceByDayCount[5];
  const pattern: number[] = [];
  for (let i = 0; i < 7; i++) {
    if (i < offsets.length) {
      const h = Math.max(0, round2(scheduledDailyHours + offsets[i]));
      pattern.push(h);
    } else {
      pattern.push(0);
    }
  }
  return pattern;
}

function computeBreakdown(params: {
  method: OvertimeCalculation;
  weeklyShiftHours: number[];
  weeksPerMonth: number;
  nightHoursMonthlyPerPerson: number;
  billingRateYen: number;
  hourlyRateYen: number;
  headcount: number;
}): OvertimeRuleBreakdown {
  const {
    method,
    weeklyShiftHours,
    weeksPerMonth,
    nightHoursMonthlyPerPerson,
    billingRateYen,
    hourlyRateYen,
    headcount,
  } = params;

  const weeklyTotal = weeklyShiftHours.reduce((acc, h) => acc + Math.max(0, h), 0);
  let weeklyOvertime = 0;

  if (method === "1日8時間超") {
    // Labor Standards Act Art. 32 cumulative statutory overtime:
    // 1) Daily OT: sum(max(0, day - 8))
    // 2) Weekly OT excluding already-counted daily OT: max(0, (weeklyTotal - dailyOT) - 40)
    // 3) Total statutory OT = dailyOT + weeklyOT
    let dailyOvertime = 0;
    for (const dayHours of weeklyShiftHours) {
      if (dayHours > DAILY_STATUTORY_LIMIT_HOURS) {
        dailyOvertime += dayHours - DAILY_STATUTORY_LIMIT_HOURS;
      }
    }
    const additionalWeeklyOvertime = Math.max(
      0,
      weeklyTotal - dailyOvertime - WEEKLY_STATUTORY_LIMIT_HOURS,
    );
    weeklyOvertime = dailyOvertime + additionalWeeklyOvertime;
  } else {
    // 週40時間超方式（変形労働時間制・労基法第32条の2等、または農林水産業適用除外・労基法第41条第1号前提）
    weeklyOvertime = Math.max(0, weeklyTotal - WEEKLY_STATUTORY_LIMIT_HOURS);
  }

  const weeklyRegular = Math.max(0, weeklyTotal - weeklyOvertime);

  const regularHoursMonthlyPerPerson = round2(weeklyRegular * weeksPerMonth);
  const overtimeHoursMonthlyPerPerson = round2(weeklyOvertime * weeksPerMonth);
  const totalHoursMonthlyPerPerson = round2(weeklyTotal * weeksPerMonth);
  const clampedNightHours = round2(
    Math.min(totalHoursMonthlyPerPerson, Math.max(0, nightHoursMonthlyPerPerson)),
  );

  // Under Labor Standards Act Art. 37:
  // Regular = 1.00x, Overtime = 1.25x, Late-night surcharge = +0.25x (making OT+Night = 1.50x)
  const regularBillingPerWorkerYen = Math.round(
    regularHoursMonthlyPerPerson * billingRateYen,
  );
  const overtimeBillingPerWorkerYen = Math.round(
    overtimeHoursMonthlyPerPerson * billingRateYen * (1 + OVERTIME_PREMIUM_RATE),
  );
  const nightPremiumBillingPerWorkerYen = Math.round(
    clampedNightHours * billingRateYen * NIGHT_PREMIUM_RATE,
  );
  const totalMonthlyInvoicePerWorkerYen =
    regularBillingPerWorkerYen +
    overtimeBillingPerWorkerYen +
    nightPremiumBillingPerWorkerYen;
  const totalMonthlyInvoiceAllWorkersYen = totalMonthlyInvoicePerWorkerYen * headcount;

  const regularWagePerWorkerYen = Math.round(
    regularHoursMonthlyPerPerson * hourlyRateYen,
  );
  const overtimeWagePerWorkerYen = Math.round(
    overtimeHoursMonthlyPerPerson * hourlyRateYen * (1 + OVERTIME_PREMIUM_RATE),
  );
  const nightPremiumWagePerWorkerYen = Math.round(
    clampedNightHours * hourlyRateYen * NIGHT_PREMIUM_RATE,
  );
  const totalMonthlyWagePerWorkerYen =
    regularWagePerWorkerYen + overtimeWagePerWorkerYen + nightPremiumWagePerWorkerYen;
  const totalMonthlyWageAllWorkersYen = totalMonthlyWagePerWorkerYen * headcount;

  return {
    method,
    regularHoursMonthlyPerPerson,
    overtimeHoursMonthlyPerPerson,
    nightHoursMonthlyPerPerson: clampedNightHours,
    totalHoursMonthlyPerPerson,
    regularBillingPerWorkerYen,
    overtimeBillingPerWorkerYen,
    nightPremiumBillingPerWorkerYen,
    totalMonthlyInvoicePerWorkerYen,
    totalMonthlyInvoiceAllWorkersYen,
    totalMonthlyWagePerWorkerYen,
    totalMonthlyWageAllWorkersYen,
  };
}

/**
 * Simulates monthly regular/overtime/late-night hours, Worker Dispatch Act Art. 23(5)
 * margin rate, `"1日8時間超"` vs `"週40時間超"` yen delta, and timecard-vs-report drift.
 */
export function simulateMonthlyOvertimeAndBilling(
  params: OvertimeBillingSimulationParams,
): OvertimeBillingSimulationResult {
  if (params.reportedMonthlyHoursPerPerson !== undefined) {
    if (
      !Number.isFinite(params.reportedMonthlyHoursPerPerson) ||
      params.reportedMonthlyHoursPerPerson < 0
    ) {
      throw new RangeError(
        "提出勤怠表の月間報告時間（reportedMonthlyHoursPerPerson）は0以上の数値で指定してください。",
      );
    }
  }

  const headcount = Math.max(1, Math.round(params.headcount));
  const billingRateYen = Math.max(0, params.billingRateYen);
  const hourlyRateYen = Math.max(0, params.hourlyRateYen);
  const weeksPerMonth =
    params.weeksPerMonth !== undefined && params.weeksPerMonth > 0
      ? params.weeksPerMonth
      : 4;

  const weeklyShiftHours =
    params.sampleWeeklyShiftHours && params.sampleWeeklyShiftHours.length > 0
      ? params.sampleWeeklyShiftHours.map((h) => Math.max(0, round2(h)))
      : buildDefaultWeeklyShiftPattern(params.attendanceRule);

  const workingDaysPerWeek = weeklyShiftHours.filter((h) => h > 0).length;
  const derivedNightHoursPerShift = computeNightOverlapHoursPerShift(
    params.attendanceRule.standard_start || "08:00",
    params.attendanceRule.standard_end || "17:00",
    params.attendanceRule.night_premium_start || "22:00",
    params.attendanceRule.night_premium_end || "05:00",
  );
  const nightHoursMonthlyPerPerson =
    params.nightHoursPerPersonMonthly !== undefined
      ? Math.max(0, round2(params.nightHoursPerPersonMonthly))
      : round2(derivedNightHoursPerShift * workingDaysPerWeek * weeksPerMonth);

  const dailyRuleBreakdown = computeBreakdown({
    method: "1日8時間超",
    weeklyShiftHours,
    weeksPerMonth,
    nightHoursMonthlyPerPerson,
    billingRateYen,
    hourlyRateYen,
    headcount,
  });

  const weeklyRuleBreakdown = computeBreakdown({
    method: "週40時間超",
    weeklyShiftHours,
    weeksPerMonth,
    nightHoursMonthlyPerPerson,
    billingRateYen,
    hourlyRateYen,
    headcount,
  });

  const selectedMethod = params.attendanceRule.overtime_calculation;
  const selectedRuleBreakdown =
    selectedMethod === "1日8時間超" ? dailyRuleBreakdown : weeklyRuleBreakdown;

  // Worker Dispatch Act Art. 23(5) Disclosed Margin Rate (clamped >= 0; flags inverse margin)
  const negativeMarginDetected = billingRateYen > 0 && hourlyRateYen > billingRateYen;
  const rawMarginRate =
    billingRateYen > 0 ? (billingRateYen - hourlyRateYen) / billingRateYen : 0;
  const disclosedMarginRate = Number(Math.max(0, rawMarginRate).toFixed(4));
  const disclosedMarginPercent = Number((disclosedMarginRate * 100).toFixed(1));

  const overtimeHoursDeltaMonthly = round2(
    dailyRuleBreakdown.overtimeHoursMonthlyPerPerson -
      weeklyRuleBreakdown.overtimeHoursMonthlyPerPerson,
  );
  const monthlyInvoiceDeltaPerWorkerYen =
    dailyRuleBreakdown.totalMonthlyInvoicePerWorkerYen -
    weeklyRuleBreakdown.totalMonthlyInvoicePerWorkerYen;
  const monthlyInvoiceDeltaTotalYen =
    dailyRuleBreakdown.totalMonthlyInvoiceAllWorkersYen -
    weeklyRuleBreakdown.totalMonthlyInvoiceAllWorkersYen;

  const higherCostMethod: OvertimeCalculation | "equal" =
    monthlyInvoiceDeltaTotalYen > 0
      ? "1日8時間超"
      : monthlyInvoiceDeltaTotalYen < 0
        ? "週40時間超"
        : "equal";

  const ruleComparison: OvertimeRuleComparison = {
    dailyOvertimeHoursMonthly: dailyRuleBreakdown.overtimeHoursMonthlyPerPerson,
    weeklyOvertimeHoursMonthly: weeklyRuleBreakdown.overtimeHoursMonthlyPerPerson,
    overtimeHoursDeltaMonthly,
    monthlyInvoiceDeltaPerWorkerYen,
    monthlyInvoiceDeltaTotalYen,
    absMonthlyInvoiceDeltaTotalYen: Math.abs(monthlyInvoiceDeltaTotalYen),
    higherCostMethod,
    legalNote:
      "労働基準法第32条・第37条に基づき、「1日8時間超」は日次8時間超と週40時間超（重複除外）の法定合算で算出し、「週40時間超」は変形労働時間制（労基法第32条の2等）または農林水産業適用除外（労基法第41条第1号）を前提とした集計方式です。農業派遣では天候・収穫期による日次変動が大きいため、契約前に適用根拠・集計ルール・打刻原票の照合方式を合意することが必須です。",
  };

  // Timecard vs Reported Hours Drift Detector (Data Dict §2.8 & §6.4)
  const rawTimecardHoursPerPerson = selectedRuleBreakdown.totalHoursMonthlyPerPerson;
  let driftWarning: TimecardDriftWarning;

  if (
    params.reportedMonthlyHoursPerPerson !== undefined &&
    Number.isFinite(params.reportedMonthlyHoursPerPerson)
  ) {
    const reported = round2(params.reportedMonthlyHoursPerPerson);
    const diffHoursPerPerson = round2(reported - rawTimecardHoursPerPerson);
    const absDiffHoursPerPerson = round2(Math.abs(diffHoursPerPerson));
    const detected = absDiffHoursPerPerson >= DRIFT_THRESHOLD_HOURS;
    // Value drift exposure at 1.25x overtime billing rate (LSA Art. 37 worst-case marginal exposure)
    const monthlyBillingRiskYen = Math.round(
      absDiffHoursPerPerson * billingRateYen * (1 + OVERTIME_PREMIUM_RATE) * headcount,
    );

    const directionLabel =
      diffHoursPerPerson > 0
        ? `報告時間が打刻集計より +${absDiffHoursPerPerson}時間/人 多い`
        : `報告時間が打刻集計より -${absDiffHoursPerPerson}時間/人 少ない`;

    driftWarning = {
      detected,
      thresholdHours: DRIFT_THRESHOLD_HOURS,
      rawTimecardHoursPerPerson,
      reportedMonthlyHoursPerPerson: reported,
      diffHoursPerPerson,
      absDiffHoursPerPerson,
      monthlyBillingRiskYen,
      guidance: detected
        ? `【請求ズレ警告・打刻照合必須】${directionLabel}状態です（残業1.25倍換算の月間請求差異リスク 約${monthlyBillingRiskYen.toLocaleString("ja-JP")}円 / ${headcount}名）。freee請求書確定前にCybozu・タイムカード写真原票と提出勤怠表の差異を照合してください（新保農園パターン再発防止）。`
        : `打刻集計時間（${rawTimecardHoursPerPerson}h/人）と提出報告時間（${reported}h/人）の差異は ${absDiffHoursPerPerson}h で許容範囲内（1.0h未満）です。`,
    };
  } else {
    driftWarning = {
      detected: false,
      thresholdHours: DRIFT_THRESHOLD_HOURS,
      rawTimecardHoursPerPerson,
      reportedMonthlyHoursPerPerson: null,
      diffHoursPerPerson: 0,
      absDiffHoursPerPerson: 0,
      monthlyBillingRiskYen: 0,
      guidance:
        "タイムカード原票集計時間と提出勤怠表の照合待機中です（提出月次時間を入力すると1.0時間以上の請求ズレを自動検知します）。",
    };
  }

  return {
    headcount,
    billingRateYen,
    hourlyRateYen,
    weeksPerMonth,
    weeklyShiftHours,
    selectedMethod,
    overtimePremiumRate: OVERTIME_PREMIUM_RATE,
    nightPremiumRate: NIGHT_PREMIUM_RATE,
    disclosedMarginRate,
    disclosedMarginPercent,
    negativeMarginDetected,
    regularHoursMonthlyPerPerson: selectedRuleBreakdown.regularHoursMonthlyPerPerson,
    overtimeHoursMonthlyPerPerson: selectedRuleBreakdown.overtimeHoursMonthlyPerPerson,
    nightHoursMonthlyPerPerson: selectedRuleBreakdown.nightHoursMonthlyPerPerson,
    totalHoursMonthlyPerPerson: selectedRuleBreakdown.totalHoursMonthlyPerPerson,
    totalMonthlyInvoicePerWorkerYen:
      selectedRuleBreakdown.totalMonthlyInvoicePerWorkerYen,
    totalMonthlyInvoiceAllWorkersYen:
      selectedRuleBreakdown.totalMonthlyInvoiceAllWorkersYen,
    totalMonthlyWagePerWorkerYen:
      selectedRuleBreakdown.totalMonthlyWagePerWorkerYen,
    totalMonthlyWageAllWorkersYen:
      selectedRuleBreakdown.totalMonthlyWageAllWorkersYen,
    dailyRuleBreakdown,
    weeklyRuleBreakdown,
    selectedRuleBreakdown,
    ruleComparison,
    driftWarning,
  };
}
