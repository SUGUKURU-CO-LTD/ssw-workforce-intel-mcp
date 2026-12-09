/**
 * Statutory Dispatch 3-Docs Generator & Compliance Calendar Engine
 * (`src/lib/phase3/compliance-calendar.ts`).
 *
 * Implements:
 * 1. `buildDispatchThreeDocsPreview`: Deterministically constructs structured previews
 *    for **派遣3点セット**:
 *    - ① 労働者派遣個別契約書（労働者派遣法第26条）
 *    - ② 派遣先管理台帳（労働者派遣法第42条）
 *    - ③ 派遣先通知書（労働者派遣法第35条・特定技能1号・社保加入・労使協定対象明記）
 *    plus a missing-field completeness scorecard (`0–100%`).
 * 2. `evaluateComplianceCalendar`: Evaluates:
 *    - `dispatch_change` / `zuiji` (+14 days statutory deadline under 入管法第19条の18)
 *    - `renewal` (<90 days warning, <30 days urgent compliance risk)
 *    - Missing deadlines (`deadline === null` on `dispatch_change` / `zuiji`)
 *    - Monthly mandatory patrol visit (`月1回巡回訪問`) compliance status.
 */

import {
  DISPATCH_CHANGE_14D_NOTICE,
  ROSHI_KYOTEI_NOTICE,
} from "@sugukuru/workforce-a2ui-core";
import { validateCorporateNumber } from "./corporate-number";
import {
  isValidCalendarYmd,
  type CompanyAttendanceRule,
  type CompanyRecord,
  type DealRecord,
  type DispatchSiteRecord,
  type PatrolVisitRecord,
  type VisaCaseStep,
  type VisaFilingDeadlineRecord,
} from "./types";

// ============================================================================
// 1. 派遣3点セット (Dispatch Three Documents) Preview & Completeness Scorecard
// ============================================================================

export interface DispatchDocFieldPreview {
  key: string;
  label: string;
  value: string;
  required: boolean;
  present: boolean;
}

export interface DispatchDocPreviewBlock {
  id: "individual_contract" | "client_ledger" | "dispatch_notice";
  title: string;
  statutoryBasis: string;
  summary: string;
  completenessPercent: number;
  roshiKyoteiClause: string;
  fields: DispatchDocFieldPreview[];
}

export interface MissingDispatchDocField {
  key: string;
  label: string;
  documentId: DispatchDocPreviewBlock["id"];
  documentTitle: string;
  statutoryBasis: string;
}

export interface DispatchThreeDocsPreview {
  completenessScore: number;
  readyToIssue: boolean;
  filledFieldCount: number;
  totalFieldCount: number;
  missingFields: MissingDispatchDocField[];
  documents: [
    DispatchDocPreviewBlock,
    DispatchDocPreviewBlock,
    DispatchDocPreviewBlock,
  ];
  individualContract: DispatchDocPreviewBlock;
  clientLedger: DispatchDocPreviewBlock;
  dispatchNotice: DispatchDocPreviewBlock;
  roshiKyoteiNotice: string;
}

function isFilled(value: string | null | undefined): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

function formatOrMissing(value: string | null | undefined, fallback = "（未入力）"): string {
  return isFilled(value) ? (value as string).trim() : fallback;
}

const ATTENDANCE_METHOD_LABELS: Record<CompanyAttendanceRule["method"], string> = {
  timecard: "タイムカード打刻",
  app: "勤怠管理アプリ",
  fax: "FAX報告",
  other: "その他方式",
};

/**
 * Builds deterministic previews for 派遣3点セット and calculates a 0–100% completeness scorecard.
 */
export function buildDispatchThreeDocsPreview(params: {
  company: CompanyRecord;
  site: DispatchSiteRecord;
  rule: CompanyAttendanceRule;
  deal: DealRecord;
}): DispatchThreeDocsPreview {
  const { company, site, rule, deal } = params;

  const corpValidation = validateCorporateNumber(company.corporate_number);
  const disclosedMarginPercent =
    company.billing_rate > 0
      ? Number(
          (
            Math.max(0, (company.billing_rate - company.hourly_rate) / company.billing_rate) * 100
          ).toFixed(1),
        )
      : 0;

  const hasWorkingHours =
    isFilled(site.working_hours?.start) && isFilled(site.working_hours?.end);
  const workingHoursLabel = hasWorkingHours
    ? `${site.working_hours.start}〜${site.working_hours.end}（休憩 ${site.working_hours.break_minutes}分）`
    : "（未入力）";

  // ① 個別契約書 (労働者派遣法第26条)
  const individualContractFields: DispatchDocFieldPreview[] = [
    {
      key: "company.name",
      label: "派遣先企業名",
      value: formatOrMissing(company.name),
      required: true,
      present: isFilled(company.name),
    },
    {
      key: "company.corporate_number",
      label: "法人番号（13桁）",
      value: corpValidation.valid
        ? `${corpValidation.normalized}（国税庁チェックデジット適合）`
        : `${formatOrMissing(company.corporate_number)}（要確認）`,
      required: true,
      present: corpValidation.valid,
    },
    {
      key: "site.site_name",
      label: "派遣先事業所名・所在地",
      value:
        isFilled(site.site_name) && isFilled(site.address)
          ? `${site.site_name}（${site.address}）`
          : formatOrMissing(site.site_name || site.address),
      required: true,
      present: isFilled(site.site_name) && isFilled(site.address),
    },
    {
      key: "site.work_description",
      label: "業務内容",
      value: formatOrMissing(site.work_description),
      required: true,
      present: isFilled(site.work_description),
    },
    {
      key: "site.working_hours",
      label: "就業時間・休憩",
      value: workingHoursLabel,
      required: true,
      present: hasWorkingHours,
    },
    {
      key: "site.working_days",
      label: "就業日",
      value: formatOrMissing(site.working_days),
      required: true,
      present: isFilled(site.working_days),
    },
    {
      key: "site.overtime",
      label: "時間外労働・残業計算方式",
      value: `想定残業 ${site.overtime_expected_hours}時間/月（計算方式: ${rule.overtime_calculation}）`,
      required: true,
      present:
        Number.isFinite(site.overtime_expected_hours) &&
        isFilled(rule.overtime_calculation),
    },
    {
      key: "site.supervisor_name",
      label: "指揮命令者（派遣法必須）",
      value:
        isFilled(site.supervisor_name) && isFilled(site.supervisor_contact)
          ? `${site.supervisor_name}（連絡先: ${site.supervisor_contact}）`
          : formatOrMissing(site.supervisor_name),
      required: true,
      present: isFilled(site.supervisor_name) && isFilled(site.supervisor_contact),
    },
    {
      key: "site.complaint_handler_name",
      label: "苦情申出先（派遣法必須）",
      value: formatOrMissing(site.complaint_handler_name),
      required: true,
      present: isFilled(site.complaint_handler_name),
    },
    {
      key: "deal.terms",
      label: "派遣人数・派遣料金・支払条件",
      value: `${deal.requested_count}名 / ${company.billing_rate.toLocaleString("ja-JP")}円/時（開示マージン率 ${disclosedMarginPercent}%）・${formatOrMissing(company.payment_terms)}`,
      required: true,
      present:
        deal.requested_count > 0 &&
        company.billing_rate > 0 &&
        isFilled(company.payment_terms),
    },
    {
      key: "statutory.roshi_kyotei",
      label: "労使協定方式の適用有無（第26条第1項第11号）",
      value:
        "労働者派遣法第30条の4第1項の協定の対象となる派遣労働者に限定する（労使協定方式適用）",
      required: true,
      present: true,
    },
  ];

  // ② 派遣先管理台帳 (労働者派遣法第42条)
  const clientLedgerFields: DispatchDocFieldPreview[] = [
    {
      key: "ledger.dispatch_agency",
      label: "派遣元事業主",
      value: "スグクル株式会社（労働者派遣事業 派46-300262・登録支援機関提携・労使協定方式締結済）",
      required: true,
      present: true,
    },
    {
      key: "ledger.site_info",
      label: "派遣就業の場所（事業所）",
      value:
        isFilled(site.site_name) && isFilled(site.address)
          ? `${site.site_name} / ${site.address}`
          : "（未入力）",
      required: true,
      present: isFilled(site.site_name) && isFilled(site.address),
    },
    {
      key: "ledger.supervisor",
      label: "派遣先責任者・指揮命令者",
      value: formatOrMissing(site.supervisor_name),
      required: true,
      present: isFilled(site.supervisor_name),
    },
    {
      key: "ledger.complaint_handler",
      label: "苦情処理担当者",
      value: formatOrMissing(site.complaint_handler_name),
      required: true,
      present: isFilled(site.complaint_handler_name),
    },
    {
      key: "ledger.attendance_tracking",
      label: "勤怠記録・報告方法",
      value: `${ATTENDANCE_METHOD_LABELS[rule.method]}（${formatOrMissing(rule.method_details, "詳細未設定")}） / 報告: ${formatOrMissing(rule.report_method)} / 締切: ${formatOrMissing(rule.report_deadline)}`,
      required: true,
      present: isFilled(rule.report_method) && isFilled(rule.report_deadline),
    },
    {
      key: "ledger.roshi_kyotei",
      label: "協定対象派遣労働者である旨",
      value: "協定対象派遣労働者（労働者派遣法第30条の4第1項適用）",
      required: true,
      present: true,
    },
    {
      key: "ledger.patrol_clause",
      label: "月1回巡回訪問・安全衛生確認欄",
      value: "農業特定技能派遣特例に基づきスグクル担当者が月1回巡回訪問を実施・記録",
      required: true,
      present: true,
    },
  ];

  // ③ 派遣先通知書 (労働者派遣法第35条)
  const dispatchNoticeFields: DispatchDocFieldPreview[] = [
    {
      key: "notice.visa_status",
      label: "在留資格・特定技能区分",
      value: `特定技能1号（農業分野・${company.crop_types.join("・") || "農作業全般"}）`,
      required: true,
      present: true,
    },
    {
      key: "notice.headcount",
      label: "派遣労働者数",
      value: `${deal.requested_count}名（匿名コーホート管理・配属確定時に氏名通知）`,
      required: true,
      present: deal.requested_count > 0,
    },
    {
      key: "notice.social_insurance",
      label: "社会保険・労働保険加入状況",
      value: "健康保険・厚生年金保険・雇用保険・労災保険 全て加入済（freee人事労務連携）",
      required: true,
      present: true,
    },
    {
      key: "notice.employment_type",
      label: "雇用期間区分（無期／有期）",
      value: "有期雇用派遣労働者（または無期雇用派遣労働者・個別配属通知時に確定記載）",
      required: true,
      present: true,
    },
    {
      key: "notice.roshi_kyotei",
      label: "労使協定対象明記（第35条第1項第2号）",
      value: "労使協定対象派遣労働者である（労働者派遣法第30条の4適用・最低賃金法適合確認済）",
      required: true,
      present: true,
    },
    {
      key: "notice.company_rep",
      label: "通知宛先（代表者・所在地）",
      value:
        isFilled(company.representative) && isFilled(company.address)
          ? `${company.name} 代表取締役 ${company.representative} 殿（${company.address}）`
          : "（代表者または所在地が未入力）",
      required: true,
      present: isFilled(company.representative) && isFilled(company.address),
    },
  ];

  function finalizeDoc(
    id: DispatchDocPreviewBlock["id"],
    title: string,
    statutoryBasis: string,
    summary: string,
    roshiKyoteiClause: string,
    fields: DispatchDocFieldPreview[],
  ): DispatchDocPreviewBlock {
    const requiredFields = fields.filter((f) => f.required);
    const presentCount = requiredFields.filter((f) => f.present).length;
    const completenessPercent =
      requiredFields.length > 0
        ? Math.round((presentCount / requiredFields.length) * 100)
        : 100;
    return {
      id,
      title,
      statutoryBasis,
      summary,
      completenessPercent,
      roshiKyoteiClause,
      fields,
    };
  }

  const individualContract = finalizeDoc(
    "individual_contract",
    "① 労働者派遣個別契約書",
    "労働者派遣法第26条",
    "業務内容・就業時間・残業ルール・指揮命令者・苦情申出先・労使協定方式の適用を確定する法定契約書。",
    "本契約に基づく派遣労働者は、労働者派遣法第30条の4第1項の労使協定の対象となる者に限る。",
    individualContractFields,
  );

  const clientLedger = finalizeDoc(
    "client_ledger",
    "② 派遣先管理台帳",
    "労働者派遣法第42条",
    "派遣先事業所で3年間保存が義務付けられる就業実績・指揮命令・苦情処理・巡回記録台帳。",
    "協定対象派遣労働者である旨および月次勤怠・巡回訪問実績を記録する。",
    clientLedgerFields,
  );

  const dispatchNotice = finalizeDoc(
    "dispatch_notice",
    "③ 派遣先通知書",
    "労働者派遣法第35条",
    "派遣開始前に派遣元から派遣先へ通知する法定書面（特定技能1号・社会保険加入・無期/有期・労使協定対象を明記）。",
    "特定技能1号（農業）派遣労働者・社会保険完備・労働者派遣法第30条の4労使協定対象。",
    dispatchNoticeFields,
  );

  const documents: [
    DispatchDocPreviewBlock,
    DispatchDocPreviewBlock,
    DispatchDocPreviewBlock,
  ] = [individualContract, clientLedger, dispatchNotice];

  // Aggregate unique required checks for the overall 0-100% scorecard
  const missingFields: MissingDispatchDocField[] = [];
  let totalFieldCount = 0;
  let filledFieldCount = 0;

  for (const doc of documents) {
    for (const f of doc.fields) {
      if (!f.required) continue;
      totalFieldCount += 1;
      if (f.present) {
        filledFieldCount += 1;
      } else {
        missingFields.push({
          key: f.key,
          label: f.label,
          documentId: doc.id,
          documentTitle: doc.title,
          statutoryBasis: doc.statutoryBasis,
        });
      }
    }
  }

  const completenessScore =
    totalFieldCount > 0 ? Math.round((filledFieldCount / totalFieldCount) * 100) : 100;

  return {
    completenessScore,
    readyToIssue: missingFields.length === 0,
    filledFieldCount,
    totalFieldCount,
    missingFields,
    documents,
    individualContract,
    clientLedger,
    dispatchNotice,
    roshiKyoteiNotice: ROSHI_KYOTEI_NOTICE,
  };
}

// ============================================================================
// 2. Compliance Calendar (`dispatch_change` +14d, `renewal`, `月1回巡回訪問`)
// ============================================================================

export type FilingSeverity = "ok" | "warning" | "urgent" | "overdue" | "critical";

export interface FilingDeadlineEvaluation extends VisaFilingDeadlineRecord {
  isClosed: boolean;
  missingDeadline: boolean;
  computedStatutoryDeadline: string | null;
  effectiveDeadline: string | null;
  deadlineMismatch: boolean;
  daysRemaining: number | null;
  severity: FilingSeverity;
  alertCode:
    | "none"
    | "missing_deadline"
    | "deadline_mismatch_14d"
    | "overdue_14d"
    | "due_soon_14d"
    | "upcoming_14d"
    | "renewal_expired"
    | "renewal_under_30d"
    | "renewal_under_90d"
    | "general_overdue"
    | "general_due_soon";
  message: string;
}

export interface PatrolComplianceStatus {
  status: "compliant" | "due_soon" | "overdue";
  totalCompleted: number;
  lastVisitDate: string | null;
  nextVisitDue: string | null;
  daysSinceLastVisit: number | null;
  daysUntilNextDue: number | null;
  overdueCount: number;
  message: string;
}

export interface ComplianceAlertItem {
  id: string;
  category: "visa_filing" | "patrol_visit";
  severity: Exclude<FilingSeverity, "ok">;
  title: string;
  message: string;
  dueDate: string | null;
}

export interface ComplianceCalendarEvaluation {
  asOfDate: string;
  overallStatus: "critical" | "warning" | "compliant";
  patrolCompliance: PatrolComplianceStatus;
  filingEvaluations: FilingDeadlineEvaluation[];
  summary: {
    totalFilings: number;
    activeFilings: number;
    overdueCount: number;
    urgentCount: number;
    warningCount: number;
    missingDeadlineCount: number;
  };
  alerts: ComplianceAlertItem[];
  notices: {
    dispatchChange14dNotice: string;
  };
}

const CLOSED_STEPS = new Set<VisaCaseStep>(["APPROVED", "COMPLETED"]);

const JST_YMD_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Tokyo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/**
 * Returns today's calendar date in Asia/Tokyo (JST) formatted as `YYYY-MM-DD`.
 */
export function getTodayJstYmd(now: Date = new Date()): string {
  return JST_YMD_FORMATTER.format(now);
}

function parseUtcYmd(ymd: string): number {
  if (!isValidCalendarYmd(ymd)) {
    throw new RangeError(`無効なカレンダー日付です（YYYY-MM-DD形式で実在する日付を指定してください）: ${ymd}`);
  }
  const [y, m, d] = ymd.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

/**
 * Exact UTC calendar day difference (`toYmd - fromYmd`).
 */
export function diffCalendarDays(fromYmd: string, toYmd: string): number {
  const msPerDay = 24 * 60 * 60 * 1000;
  return Math.round((parseUtcYmd(toYmd) - parseUtcYmd(fromYmd)) / msPerDay);
}

/**
 * Adds `days` calendar days to a `YYYY-MM-DD` date string in UTC.
 */
export function addCalendarDays(ymd: string, days: number): string {
  const msPerDay = 24 * 60 * 60 * 1000;
  const dt = new Date(parseUtcYmd(ymd) + days * msPerDay);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Evaluates all visa filing deadlines (`dispatch_change` +14d, `zuiji` +14d, `renewal` <90d/<30d,
 * missing `deadline === null` alerts) and monthly patrol visit (`月1回巡回訪問`) compliance.
 */
export function evaluateComplianceCalendar(params: {
  patrolVisits: PatrolVisitRecord[];
  filings: VisaFilingDeadlineRecord[];
  asOfDate?: string;
}): ComplianceCalendarEvaluation {
  if (params.asOfDate !== undefined && !isValidCalendarYmd(params.asOfDate)) {
    throw new RangeError(
      `無効な基準日（asOfDate）です（実在する YYYY-MM-DD 日付を指定してください）: ${params.asOfDate}`,
    );
  }
  const asOfDate = params.asOfDate ?? getTodayJstYmd();

  const filingEvaluations: FilingDeadlineEvaluation[] = params.filings.map((filing) => {
    const isClosed = CLOSED_STEPS.has(filing.step);
    const is14DayFiling =
      filing.case_type === "dispatch_change" || filing.case_type === "zuiji";
    const computedStatutoryDeadline =
      is14DayFiling && filing.trigger_date && isValidCalendarYmd(filing.trigger_date)
        ? addCalendarDays(filing.trigger_date, 14)
        : filing.deadline;

    // Flag missing deadline on dispatch_change / zuiji (Data Dict §2.7)
    if (filing.deadline === null) {
      if (isClosed) {
        return {
          ...filing,
          isClosed,
          missingDeadline: false,
          computedStatutoryDeadline,
          effectiveDeadline: computedStatutoryDeadline,
          deadlineMismatch: false,
          daysRemaining: null,
          severity: "ok",
          alertCode: "none",
          message: `完了済み（${filing.step}）`,
        };
      }

      if (is14DayFiling) {
        return {
          ...filing,
          isClosed,
          missingDeadline: true,
          computedStatutoryDeadline,
          effectiveDeadline: computedStatutoryDeadline,
          deadlineMismatch: false,
          daysRemaining: computedStatutoryDeadline
            ? diffCalendarDays(asOfDate, computedStatutoryDeadline)
            : null,
          severity: "critical",
          alertCode: "missing_deadline",
          message: `【期限未設定アラート】${filing.cohort_label}（${filing.case_type}）の提出期限がNULLです。異動・事由発生日（${filing.trigger_date}）から14日以内（法定目安: ${computedStatutoryDeadline ?? "要確認"}）の届出が必要です。`,
        };
      }

      return {
        ...filing,
        isClosed,
        missingDeadline: true,
        computedStatutoryDeadline: null,
        effectiveDeadline: null,
        deadlineMismatch: false,
        daysRemaining: null,
        severity: "warning",
        alertCode: "missing_deadline",
        message: `【要期限設定】${filing.cohort_label}（${filing.case_type}）の提出期限が未設定です。`,
      };
    }

    // For 14-day statutory filings (`dispatch_change` / `zuiji`), NEVER trust a stored deadline
    // later than `trigger_date + 14d`: use effectiveDeadline = min(filing.deadline, computedStatutoryDeadline).
    const deadlineMismatch =
      is14DayFiling &&
      computedStatutoryDeadline !== null &&
      filing.deadline > computedStatutoryDeadline;
    const effectiveDeadline =
      deadlineMismatch && computedStatutoryDeadline !== null
        ? computedStatutoryDeadline
        : filing.deadline;

    const daysRemaining = diffCalendarDays(asOfDate, effectiveDeadline);

    if (isClosed) {
      return {
        ...filing,
        isClosed,
        missingDeadline: false,
        computedStatutoryDeadline,
        effectiveDeadline,
        deadlineMismatch: false,
        daysRemaining,
        severity: "ok",
        alertCode: "none",
        message: `${filing.cohort_label}: 届出完了（${filing.step}）`,
      };
    }

    if (is14DayFiling) {
      const mismatchNote = deadlineMismatch
        ? `（※登録期限 ${filing.deadline} が法定14日上限 ${computedStatutoryDeadline} を超過しているため、法定上限で判定中）`
        : "";
      if (daysRemaining < 0) {
        return {
          ...filing,
          isClosed,
          missingDeadline: false,
          computedStatutoryDeadline,
          effectiveDeadline,
          deadlineMismatch,
          daysRemaining,
          severity: "overdue",
          alertCode: "overdue_14d",
          message: `【14日届出期限超過】${filing.cohort_label}（${filing.case_type}）が法定提出期限（${effectiveDeadline}）を ${Math.abs(daysRemaining)}日 超過しています。至急、管轄出入国在留管理局へ提出してください（遅延は是正指導対象）。${mismatchNote}`,
        };
      }
      if (daysRemaining <= 3) {
        return {
          ...filing,
          isClosed,
          missingDeadline: false,
          computedStatutoryDeadline,
          effectiveDeadline,
          deadlineMismatch,
          daysRemaining,
          severity: "urgent",
          alertCode: "due_soon_14d",
          message: `【至急】${filing.cohort_label}（${filing.case_type}）の14日届出期限まで残り ${daysRemaining}日（${effectiveDeadline}）です。${mismatchNote}`,
        };
      }
      if (daysRemaining <= 7) {
        return {
          ...filing,
          isClosed,
          missingDeadline: false,
          computedStatutoryDeadline,
          effectiveDeadline,
          deadlineMismatch,
          daysRemaining,
          severity: "warning",
          alertCode: "upcoming_14d",
          message: `${filing.cohort_label}（${filing.case_type}）の14日届出期限まで残り ${daysRemaining}日（${effectiveDeadline}）です。${mismatchNote}`,
        };
      }
      if (deadlineMismatch) {
        return {
          ...filing,
          isClosed,
          missingDeadline: false,
          computedStatutoryDeadline,
          effectiveDeadline,
          deadlineMismatch: true,
          daysRemaining,
          severity: "warning",
          alertCode: "deadline_mismatch_14d",
          message: `【法定14日期限不整合】${filing.cohort_label}（${filing.case_type}）の登録期限（${filing.deadline}）が法定14日上限（${effectiveDeadline}）を超過しています。残り ${daysRemaining}日以内に提出し、期限設定を是正してください。`,
        };
      }
      return {
        ...filing,
        isClosed,
        missingDeadline: false,
        computedStatutoryDeadline,
        effectiveDeadline,
        deadlineMismatch: false,
        daysRemaining,
        severity: "ok",
        alertCode: "none",
        message: `${filing.cohort_label}: 期限まで残り ${daysRemaining}日（${effectiveDeadline}）`,
      };
    }

    if (filing.case_type === "renewal") {
      if (daysRemaining < 0) {
        return {
          ...filing,
          isClosed,
          missingDeadline: false,
          computedStatutoryDeadline,
          effectiveDeadline,
          deadlineMismatch: false,
          daysRemaining,
          severity: "overdue",
          alertCode: "renewal_expired",
          message: `【在留期限超過】${filing.cohort_label}の在留期限（${filing.deadline}）が ${Math.abs(daysRemaining)}日 経過しています。更新申請済みの特例期間該当可否を即時確認してください。`,
        };
      }
      if (daysRemaining < 30) {
        return {
          ...filing,
          isClosed,
          missingDeadline: false,
          computedStatutoryDeadline,
          effectiveDeadline,
          deadlineMismatch: false,
          daysRemaining,
          severity: "urgent",
          alertCode: "renewal_under_30d",
          message: `【コンプラ違反リスク・30日未満】${filing.cohort_label}の在留期間更新期限（${filing.deadline}）まで残り ${daysRemaining}日 です。即時申請を完了してください。`,
        };
      }
      if (daysRemaining < 90) {
        return {
          ...filing,
          isClosed,
          missingDeadline: false,
          computedStatutoryDeadline,
          effectiveDeadline,
          deadlineMismatch: false,
          daysRemaining,
          severity: "warning",
          alertCode: "renewal_under_90d",
          message: `【更新申請可能期間・90日未満】${filing.cohort_label}の在留期間更新期限（${filing.deadline}）まで残り ${daysRemaining}日 です。オンライン申請（OSAS）準備を開始してください。`,
        };
      }
      return {
        ...filing,
        isClosed,
        missingDeadline: false,
        computedStatutoryDeadline,
        effectiveDeadline,
        deadlineMismatch: false,
        daysRemaining,
        severity: "ok",
        alertCode: "none",
        message: `${filing.cohort_label}: 更新期限まで残り ${daysRemaining}日（${filing.deadline}）`,
      };
    }

    // coe / change
    if (daysRemaining < 0) {
      return {
        ...filing,
        isClosed,
        missingDeadline: false,
        computedStatutoryDeadline,
        effectiveDeadline,
        deadlineMismatch: false,
        daysRemaining,
        severity: "overdue",
        alertCode: "general_overdue",
        message: `【期限超過】${filing.cohort_label}（${filing.case_type}）が期限（${filing.deadline}）を ${Math.abs(daysRemaining)}日 超過しています。`,
      };
    }
    if (daysRemaining <= 14) {
      return {
        ...filing,
        isClosed,
        missingDeadline: false,
        computedStatutoryDeadline,
        effectiveDeadline,
        deadlineMismatch: false,
        daysRemaining,
        severity: "urgent",
        alertCode: "general_due_soon",
        message: `${filing.cohort_label}（${filing.case_type}）の期限まで残り ${daysRemaining}日（${filing.deadline}）です。`,
      };
    }
    return {
      ...filing,
      isClosed,
      missingDeadline: false,
      computedStatutoryDeadline,
      effectiveDeadline,
      deadlineMismatch: false,
      daysRemaining,
      severity: "ok",
      alertCode: "none",
      message: `${filing.cohort_label}: 期限まで残り ${daysRemaining}日（${filing.deadline}）`,
    };
  });

  // Monthly patrol visit compliance (`月1回巡回訪問`) — strict weak ordering via localeCompare
  const completedVisits = params.patrolVisits
    .filter((v) => v.status === "completed")
    .sort((a, b) => b.visit_date.localeCompare(a.visit_date));
  const scheduledVisits = params.patrolVisits
    .filter((v) => v.status === "scheduled")
    .sort((a, b) => a.visit_date.localeCompare(b.visit_date));
  const explicitOverdueCount = params.patrolVisits.filter(
    (v) => v.status === "overdue",
  ).length;

  const lastVisit = completedVisits[0] ?? null;
  const lastVisitDate = lastVisit?.visit_date ?? null;
  const nextVisitDue =
    lastVisit?.next_visit_due ?? scheduledVisits[0]?.visit_date ?? null;
  const daysSinceLastVisit = lastVisitDate
    ? diffCalendarDays(lastVisitDate, asOfDate)
    : null;
  const daysUntilNextDue = nextVisitDue
    ? diffCalendarDays(asOfDate, nextVisitDue)
    : null;

  let patrolStatus: PatrolComplianceStatus["status"] = "compliant";
  let patrolMessage = "";

  if (
    explicitOverdueCount > 0 ||
    (daysUntilNextDue !== null && daysUntilNextDue < 0) ||
    (daysSinceLastVisit !== null && daysSinceLastVisit > 31) ||
    (lastVisit === null && scheduledVisits.length === 0)
  ) {
    patrolStatus = "overdue";
    patrolMessage =
      lastVisit === null && scheduledVisits.length === 0
        ? "【月1回巡回未設定】巡回訪問実績・予定が登録されていません。農業特定技能派遣では月1回の巡回訪問が必須です。"
        : `【月1回巡回期限超過】前回訪問（${lastVisitDate ?? "なし"}）からの間隔または次回予定期限（${nextVisitDue ?? "未設定"}）を超過しています。至急巡回訪問を実施してください。`;
  } else if (daysUntilNextDue !== null && daysUntilNextDue <= 7) {
    patrolStatus = "due_soon";
    patrolMessage = `次回月1回巡回訪問の期限（${nextVisitDue}）まで残り ${daysUntilNextDue}日 です。訪問日程を確定してください。`;
  } else {
    patrolStatus = "compliant";
    patrolMessage = lastVisitDate
      ? `月1回巡回訪問 適合中（前回実施: ${lastVisitDate} / 次回期限: ${nextVisitDue ?? "調整中"}）`
      : `初回巡回訪問予定（${nextVisitDue}）が登録されています。`;
  }

  const patrolCompliance: PatrolComplianceStatus = {
    status: patrolStatus,
    totalCompleted: completedVisits.length,
    lastVisitDate,
    nextVisitDue,
    daysSinceLastVisit,
    daysUntilNextDue,
    overdueCount:
      explicitOverdueCount + (patrolStatus === "overdue" && explicitOverdueCount === 0 ? 1 : 0),
    message: patrolMessage,
  };

  // Summary & Alerts
  const activeFilings = filingEvaluations.filter((f) => !f.isClosed).length;
  const overdueCount = filingEvaluations.filter((f) => f.severity === "overdue").length;
  const urgentCount = filingEvaluations.filter((f) => f.severity === "urgent").length;
  const warningCount = filingEvaluations.filter((f) => f.severity === "warning").length;
  const missingDeadlineCount = filingEvaluations.filter(
    (f) => f.missingDeadline && !f.isClosed,
  ).length;

  const alerts: ComplianceAlertItem[] = [];
  for (const f of filingEvaluations) {
    if (f.severity !== "ok") {
      alerts.push({
        id: f.id,
        category: "visa_filing",
        severity: f.severity,
        title: `${f.cohort_label}（${f.case_type}）`,
        message: f.message,
        dueDate: f.effectiveDeadline ?? f.deadline ?? f.computedStatutoryDeadline,
      });
    }
  }
  if (patrolCompliance.status === "overdue") {
    alerts.push({
      id: "patrol-overdue",
      category: "patrol_visit",
      severity: "overdue",
      title: "月1回巡回訪問 期限超過",
      message: patrolCompliance.message,
      dueDate: patrolCompliance.nextVisitDue,
    });
  } else if (patrolCompliance.status === "due_soon") {
    alerts.push({
      id: "patrol-due-soon",
      category: "patrol_visit",
      severity: "warning",
      title: "月1回巡回訪問 期限接近",
      message: patrolCompliance.message,
      dueDate: patrolCompliance.nextVisitDue,
    });
  }

  const severityRank: Record<Exclude<FilingSeverity, "ok">, number> = {
    overdue: 0,
    critical: 1,
    urgent: 2,
    warning: 3,
  };
  alerts.sort((a, b) => severityRank[a.severity] - severityRank[b.severity]);

  const overallStatus: ComplianceCalendarEvaluation["overallStatus"] =
    overdueCount > 0 ||
    missingDeadlineCount > 0 ||
    urgentCount > 0 ||
    patrolCompliance.status === "overdue"
      ? "critical"
      : warningCount > 0 || patrolCompliance.status === "due_soon"
        ? "warning"
        : "compliant";

  return {
    asOfDate,
    overallStatus,
    patrolCompliance,
    filingEvaluations,
    summary: {
      totalFilings: filingEvaluations.length,
      activeFilings,
      overdueCount,
      urgentCount,
      warningCount,
      missingDeadlineCount,
    },
    alerts,
    notices: {
      dispatchChange14dNotice: DISPATCH_CHANGE_14D_NOTICE,
    },
  };
}
