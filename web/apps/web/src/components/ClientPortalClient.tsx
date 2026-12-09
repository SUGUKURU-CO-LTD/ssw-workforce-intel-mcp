"use client";

/**
 * Surface C: Client Onboarding Steps 1–6 & Active Dispatch Operations Portal
 * (`src/components/ClientPortalClient.tsx`).
 *
 * Features:
 * - Onboarding Progress Bar (`deals.portal_progress`: 0–100%) + 6-Step Stepper + 稼働後・法令運用ハブ tab
 * - Step 1: 13-digit Corporate Number + `法人番号で自動補完` (`GET /api/corporate-number/[number]`)
 * - Step 2: `dispatch_sites` editor + live 派遣3点セット Preview Panel (個別契約書・派遣先管理台帳・派遣先通知書 + completeness %)
 * - Step 3: Required documents upload checklist (`gs://sugukuru-visa-docs/{sessionId}/...`)
 * - Step 4: Non-skippable 労働者派遣法第36条・第23条第5項マージン率・労使協定方式 confirmation + IP/timestamp audit badge
 * - Step 5: `company_attendance_rules` & 請求ズレ防止シミュレーター (`1日8時間超` vs `週40時間超` + 新保農園パターン drift alert)
 * - Step 6: Electronic signature -> unlocks 稼働後・法令運用ハブ (`deals.stage = "preparation"`, `portal_progress = 100%`)
 * - Active Dispatch Ops Hub: 月1回巡回訪問 log & 1-click form, `dispatch_change` (+14d) / `renewal` tracker,
 *   and genuine `@a2ui/react@0.17.0` `<WorkforceA2uiRenderer>` for `intel_plan_recruitment_leadtime` (Zero-PII Airlock).
 */

import {
  DISPATCH_CHANGE_14D_NOTICE,
  ROSHI_KYOTEI_NOTICE,
  type A2uiWireMessage,
} from "@sugukuru/workforce-a2ui-core";
import Link from "next/link";
import React, { useEffect, useMemo, useRef, useState } from "react";
import type { PortalApiResponse } from "@/app/api/portal/[token]/route";
import { buildDispatchThreeDocsPreview } from "@/lib/phase3/compliance-calendar";
import { simulateMonthlyOvertimeAndBilling } from "@/lib/phase3/overtime-billing-engine";
import type {
  AttendanceMethod,
  OvertimeCalculation,
  VisaCaseStep,
} from "@/lib/phase3/types";
import { WorkforceA2uiRenderer } from "./WorkforceA2uiRenderer";

type ActiveTab = 1 | 2 | 3 | 4 | 5 | 6 | "ops";

interface ClientPortalClientProps {
  token: string;
  initialData: PortalApiResponse;
}

const REQUIRED_DOC_CATEGORIES = [
  {
    category: "business_license",
    label: "登記事項証明書 / 農業経営・事業許可証",
    sampleFile: "business_registry_2026.pdf",
    required: true,
    note: "発行3ヶ月以内の履歴事項全部証明書または事業確認書類",
  },
  {
    category: "labor_agreement",
    label: "就業規則・労使協定確認資料",
    sampleFile: "work_rules_and_agreement.pdf",
    required: true,
    note: "派遣先における就業時間・休憩・時間外基準の照合用",
  },
  {
    category: "agriculture_council",
    label: "農業特定技能協議会 加入証明書",
    sampleFile: "agri_council_membership.pdf",
    required: true,
    note: "特定技能「農業」受入前の協議会構成員確認書（必須）",
  },
] as const;

const VISA_STEP_ORDER: VisaCaseStep[] = [
  "PENDING",
  "PREPARING",
  "DOCS_COLLECTING",
  "SUBMITTED_READY",
  "SUBMITTED",
  "UNDER_REVIEW",
  "APPROVED",
  "COMPLETED",
];

const VISA_STEP_LABELS: Record<VisaCaseStep, string> = {
  PENDING: "未着手 (PENDING)",
  PREPARING: "書類準備中 (PREPARING)",
  DOCS_COLLECTING: "書類収集中 (DOCS_COLLECTING)",
  SUBMITTED_READY: "提出準備完了 (SUBMITTED_READY)",
  SUBMITTED: "入管提出済 (SUBMITTED)",
  UNDER_REVIEW: "審査中 (UNDER_REVIEW)",
  APPROVED: "許可済 (APPROVED)",
  COMPLETED: "手続完了 (COMPLETED)",
};

const VISUALLY_HIDDEN_INPUT_STYLE: React.CSSProperties = {
  position: "absolute",
  width: "1px",
  height: "1px",
  padding: 0,
  margin: "-1px",
  overflow: "hidden",
  clip: "rect(0, 0, 0, 0)",
  whiteSpace: "nowrap",
  border: 0,
};

function parseClampedInt(raw: string, fallback: number, min: number, max: number): number {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

async function safeParseJson<T>(res: Response): Promise<Partial<T>> {
  try {
    const parsed: unknown = await res.json();
    return parsed && typeof parsed === "object" ? (parsed as Partial<T>) : {};
  } catch {
    return {};
  }
}

const CASE_TYPE_LABELS: Record<string, string> = {
  dispatch_change: "派遣先変更随時届出（14日以内）",
  zuiji: "随時届出（14日以内）",
  renewal: "在留期間更新許可申請",
  coe: "在留資格認定証明書交付申請 (COE)",
  change: "在留資格変更許可申請",
};

const DEAL_STAGE_LABELS: Record<string, string> = {
  lead: "リード",
  proposal: "提案中",
  negotiation: "条件交渉中",
  agreement: "基本合意済 (agreement)",
  preparation: "配属準備中 (preparation)",
  active: "派遣稼働中 (active)",
  churned: "終了",
};

function formatYen(amount: number): string {
  return `${Math.round(amount).toLocaleString("ja-JP")}円`;
}

function getInitialTab(data: PortalApiResponse): ActiveTab {
  if (data.session.step6_completed || data.company.portal_completed) {
    return "ops";
  }
  if (!data.session.step1_completed) return 1;
  if (!data.session.step2_completed) return 2;
  if (!data.session.step3_completed) return 3;
  if (!data.session.step4_completed) return 4;
  if (!data.session.step5_completed) return 5;
  return 6;
}

export function ClientPortalClient({
  token,
  initialData,
}: ClientPortalClientProps): React.JSX.Element {
  const [portal, setPortal] = useState<PortalApiResponse>(initialData);
  const [activeTab, setActiveTab] = useState<ActiveTab>(() => getInitialTab(initialData));
  const [saving, setSaving] = useState<boolean>(false);
  const [statusBanner, setStatusBanner] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);

  // Step 1 form state
  const [corpNumber, setCorpNumber] = useState<string>(initialData.company.corporate_number);
  const [companyName, setCompanyName] = useState<string>(initialData.company.name);
  const [companyKana, setCompanyKana] = useState<string>(initialData.company.name_kana);
  const [representative, setRepresentative] = useState<string>(
    initialData.company.representative,
  );
  const [companyAddress, setCompanyAddress] = useState<string>(initialData.company.address);
  const [companyPhone, setCompanyPhone] = useState<string>(initialData.company.phone);
  const [companyEmail, setCompanyEmail] = useState<string>(initialData.company.email);
  const [paymentTerms, setPaymentTerms] = useState<string>(initialData.company.payment_terms);
  const [corpLookupLoading, setCorpLookupLoading] = useState<boolean>(false);
  const [corpLookupNote, setCorpLookupNote] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  // Step 2 form state (first dispatch site)
  const initialSite = initialData.sites[0];
  const [siteName, setSiteName] = useState<string>(initialSite?.site_name ?? "");
  const [siteAddress, setSiteAddress] = useState<string>(initialSite?.address ?? "");
  const [supervisorName, setSupervisorName] = useState<string>(
    initialSite?.supervisor_name ?? "",
  );
  const [supervisorContact, setSupervisorContact] = useState<string>(
    initialSite?.supervisor_contact ?? "",
  );
  const [complaintHandlerName, setComplaintHandlerName] = useState<string>(
    initialSite?.complaint_handler_name ?? "",
  );
  const [workDescription, setWorkDescription] = useState<string>(
    initialSite?.work_description ?? "",
  );
  const [workStart, setWorkStart] = useState<string>(
    initialSite?.working_hours.start ?? "08:00",
  );
  const [workEnd, setWorkEnd] = useState<string>(initialSite?.working_hours.end ?? "17:00");
  const [breakMinutesInput, setBreakMinutesInput] = useState<string>(
    String(initialSite?.working_hours.break_minutes ?? 60),
  );
  const [workingDays, setWorkingDays] = useState<string>(initialSite?.working_days ?? "");
  const [overtimeExpectedHoursInput, setOvertimeExpectedHoursInput] = useState<string>(
    String(initialSite?.overtime_expected_hours ?? 15),
  );
  const breakMinutes = parseClampedInt(breakMinutesInput, 0, 0, 240);
  const overtimeExpectedHours = parseClampedInt(overtimeExpectedHoursInput, 0, 0, 120);

  // Step 3 pending uploads
  const [pendingDocs, setPendingDocs] = useState<
    Array<{ category: string; fileName: string }>
  >([]);

  // Step 4 non-skippable checkboxes
  const [confirmedLaw36, setConfirmedLaw36] = useState<boolean>(
    initialData.session.step4_completed,
  );
  const [confirmedMarginDisclosure, setConfirmedMarginDisclosure] = useState<boolean>(
    initialData.session.step4_completed,
  );
  const [confirmedRoshiKyotei, setConfirmedRoshiKyotei] = useState<boolean>(
    initialData.session.step4_completed,
  );
  const [confirmedAgriCouncil, setConfirmedAgriCouncil] = useState<boolean>(
    initialData.session.step4_completed,
  );

  // Step 5 attendance rule & drift simulator state
  const [attendanceMethod, setAttendanceMethod] = useState<AttendanceMethod>(
    initialData.attendanceRule.method,
  );
  const [methodDetails, setMethodDetails] = useState<string>(
    initialData.attendanceRule.method_details,
  );
  const [stdStart, setStdStart] = useState<string>(
    initialData.attendanceRule.standard_start,
  );
  const [stdEnd, setStdEnd] = useState<string>(initialData.attendanceRule.standard_end);
  const [stdBreakInput, setStdBreakInput] = useState<string>(
    String(initialData.attendanceRule.standard_break),
  );
  const [stdDaysPerWeekInput, setStdDaysPerWeekInput] = useState<string>(
    String(initialData.attendanceRule.standard_days_per_week),
  );
  const stdBreak = parseClampedInt(stdBreakInput, 0, 0, 240);
  const stdDaysPerWeek = parseClampedInt(stdDaysPerWeekInput, 5, 1, 7);
  const [overtimeCalc, setOvertimeCalc] = useState<OvertimeCalculation>(
    initialData.attendanceRule.overtime_calculation,
  );
  const [reportMethod, setReportMethod] = useState<string>(
    initialData.attendanceRule.report_method,
  );
  const [reportDeadline, setReportDeadline] = useState<string>(
    initialData.attendanceRule.report_deadline,
  );
  const [reportedMonthlyHours, setReportedMonthlyHours] = useState<number>(
    initialData.overtimeSimulation.totalHoursMonthlyPerPerson,
  );

  // Step 6 electronic signature
  const [signerName, setSignerName] = useState<string>(
    initialData.session.signer_name ?? initialData.company.representative,
  );
  const [agreedToContracts, setAgreedToContracts] = useState<boolean>(
    initialData.session.step6_completed,
  );

  // Active Ops Hub: patrol visit quick form
  const [patrolDate, setPatrolDate] = useState<string>(
    initialData.complianceCalendar.asOfDate,
  );
  const [patrolInspector, setPatrolInspector] = useState<string>("ヨファ");
  const [patrolSummary, setPatrolSummary] = useState<string>(
    "月次定期巡回訪問を実施。作業安全・労務環境・住居状況およびスタッフ面談いずれも良好。",
  );

  // Live 派遣3点セット preview synced to current Step 1 / Step 2 / Step 5 edits
  const liveThreeDocs = useMemo(() => {
    const baseSite = portal.sites[0];
    return buildDispatchThreeDocsPreview({
      company: {
        ...portal.company,
        corporate_number: corpNumber,
        name: companyName,
        name_kana: companyKana,
        representative,
        address: companyAddress,
        phone: companyPhone,
        email: companyEmail,
        payment_terms: paymentTerms,
      },
      site: {
        id: baseSite?.id ?? "site_live",
        company_id: portal.company.id,
        site_name: siteName,
        address: siteAddress,
        supervisor_name: supervisorName,
        supervisor_contact: supervisorContact,
        complaint_handler_name: complaintHandlerName,
        work_description: workDescription,
        working_hours: {
          start: workStart,
          end: workEnd,
          break_minutes: breakMinutes,
        },
        working_days: workingDays,
        overtime_expected_hours: overtimeExpectedHours,
      },
      rule: {
        ...portal.attendanceRule,
        method: attendanceMethod,
        method_details: methodDetails,
        standard_start: stdStart,
        standard_end: stdEnd,
        standard_break: stdBreak,
        standard_days_per_week: stdDaysPerWeek,
        overtime_calculation: overtimeCalc,
        report_method: reportMethod,
        report_deadline: reportDeadline,
      },
      deal: portal.deal,
    });
  }, [
    portal,
    corpNumber,
    companyName,
    companyKana,
    representative,
    companyAddress,
    companyPhone,
    companyEmail,
    paymentTerms,
    siteName,
    siteAddress,
    supervisorName,
    supervisorContact,
    complaintHandlerName,
    workDescription,
    workStart,
    workEnd,
    breakMinutes,
    workingDays,
    overtimeExpectedHours,
    attendanceMethod,
    methodDetails,
    stdStart,
    stdEnd,
    stdBreak,
    stdDaysPerWeek,
    overtimeCalc,
    reportMethod,
    reportDeadline,
  ]);

  // Live Step 5 baseline schedule hours (without reported override) so slider syncs cleanly on schedule edits
  const baselineMonthlyHours = useMemo(() => {
    return simulateMonthlyOvertimeAndBilling({
      billingRateYen: portal.company.billing_rate,
      hourlyRateYen: portal.company.hourly_rate,
      headcount: portal.deal.requested_count,
      attendanceRule: {
        ...portal.attendanceRule,
        standard_start: stdStart,
        standard_end: stdEnd,
        standard_break: stdBreak,
        standard_days_per_week: stdDaysPerWeek,
        overtime_calculation: overtimeCalc,
      },
    }).totalHoursMonthlyPerPerson;
  }, [
    portal.company.billing_rate,
    portal.company.hourly_rate,
    portal.deal.requested_count,
    portal.attendanceRule,
    stdStart,
    stdEnd,
    stdBreak,
    stdDaysPerWeek,
    overtimeCalc,
  ]);

  const prevBaselineHoursRef = useRef<number>(baselineMonthlyHours);
  useEffect(() => {
    if (prevBaselineHoursRef.current !== baselineMonthlyHours) {
      prevBaselineHoursRef.current = baselineMonthlyHours;
      setReportedMonthlyHours(baselineMonthlyHours);
    }
  }, [baselineMonthlyHours]);

  // Live Step 5 overtime + drift simulation
  const liveOvertimeSim = useMemo(() => {
    return simulateMonthlyOvertimeAndBilling({
      billingRateYen: portal.company.billing_rate,
      hourlyRateYen: portal.company.hourly_rate,
      headcount: portal.deal.requested_count,
      attendanceRule: {
        ...portal.attendanceRule,
        standard_start: stdStart,
        standard_end: stdEnd,
        standard_break: stdBreak,
        standard_days_per_week: stdDaysPerWeek,
        overtime_calculation: overtimeCalc,
      },
      reportedMonthlyHoursPerPerson: Math.max(0, reportedMonthlyHours),
    });
  }, [
    portal.company.billing_rate,
    portal.company.hourly_rate,
    portal.deal.requested_count,
    portal.attendanceRule,
    stdStart,
    stdEnd,
    stdBreak,
    stdDaysPerWeek,
    overtimeCalc,
    reportedMonthlyHours,
  ]);

  const a2uiMessageBatches = useMemo<A2uiWireMessage[][]>(() => {
    if (portal.leadtimeSurface && portal.leadtimeSurface.messages.length > 0) {
      return [portal.leadtimeSurface.messages];
    }
    return [];
  }, [portal.leadtimeSurface]);

  async function patchPortal(body: Record<string, unknown>, successText: string) {
    setSaving(true);
    setStatusBanner(null);
    try {
      const res = await fetch(`/api/portal/${encodeURIComponent(token)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await safeParseJson<
        PortalApiResponse & {
          error?: string;
          message?: string;
        }
      >(res);
      if (!res.ok || !data.session) {
        setStatusBanner({
          type: "error",
          text: data.message ?? data.error ?? `更新に失敗しました (HTTP ${res.status})。`,
        });
        return null;
      }
      const nextPortal = data as PortalApiResponse;
      // Preserve existing leadtimeSurface when PATCH skips upstream MCP fetch
      setPortal((prev) => ({
        ...nextPortal,
        leadtimeSurface: nextPortal.leadtimeSurface ?? prev.leadtimeSurface,
      }));
      setStatusBanner({ type: "ok", text: successText });
      return nextPortal;
    } catch {
      setStatusBanner({
        type: "error",
        text: "通信エラーが発生しました。ネットワーク状態を確認してください。",
      });
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function handleCorporateLookup() {
    const trimmedCorp = corpNumber.trim();
    if (!trimmedCorp) {
      setCorpLookupNote({
        ok: false,
        message: "法人番号（13桁）を入力してから照会してください。",
      });
      return;
    }
    setCorpLookupLoading(true);
    setCorpLookupNote(null);
    try {
      const res = await fetch(
        `/api/corporate-number/${encodeURIComponent(trimmedCorp)}`,
      );
      const data = await safeParseJson<{
        valid: boolean;
        found?: boolean;
        corporateNumber?: string;
        companyName?: string | null;
        nameKana?: string | null;
        representative?: string | null;
        address?: string | null;
        source?: string;
        error?: string;
      }>(res);
      if (!res.ok || !data.valid) {
        setCorpLookupNote({
          ok: false,
          message:
            data.error ?? "法人番号（13桁）または国税庁チェックデジットが不正です。",
        });
        return;
      }
      if (data.corporateNumber) setCorpNumber(data.corporateNumber);
      if (data.companyName) setCompanyName(data.companyName);
      if (data.nameKana) setCompanyKana(data.nameKana);
      if (data.representative) setRepresentative(data.representative);
      if (data.address) setCompanyAddress(data.address);

      setCorpLookupNote({
        ok: true,
        message: data.found
          ? `国税庁チェックデジット適合・自動補完完了（出典: ${data.source === "jp_gateway" ? "国税庁法人番号API" : "農業法人レジストリ"}）`
          : "国税庁チェックデジット適合を確認しました（企業名・所在地を手動入力してください）。",
      });
    } catch {
      setCorpLookupNote({
        ok: false,
        message: "法人番号照会中にエラーが発生しました。",
      });
    } finally {
      setCorpLookupLoading(false);
    }
  }

  async function handleSaveStep1(e: React.FormEvent) {
    e.preventDefault();
    const updated = await patchPortal(
      {
        step: 1,
        corporate_number: corpNumber,
        name: companyName,
        name_kana: companyKana,
        representative,
        address: companyAddress,
        phone: companyPhone,
        email: companyEmail,
        payment_terms: paymentTerms,
      },
      "Step 1（法人基本情報・法人番号13桁検証）を保存しました。",
    );
    if (updated) setActiveTab(2);
  }

  async function handleSaveStep2(e: React.FormEvent) {
    e.preventDefault();
    const updated = await patchPortal(
      {
        step: 2,
        site_id: portal.sites[0]?.id,
        site_name: siteName,
        address: siteAddress,
        supervisor_name: supervisorName,
        supervisor_contact: supervisorContact,
        complaint_handler_name: complaintHandlerName,
        work_description: workDescription,
        working_hours: {
          start: workStart,
          end: workEnd,
          break_minutes: Number(breakMinutes) || 0,
        },
        working_days: workingDays,
        overtime_expected_hours: Number(overtimeExpectedHours) || 0,
      },
      "Step 2（派遣先事業所情報）を保存し、派遣3点セットプレビューを更新しました。",
    );
    if (updated) setActiveTab(3);
  }

  function handleAttachDoc(category: string, fileName: string) {
    const trimmed = fileName.trim();
    if (!trimmed) return;
    setPendingDocs((prev) => {
      const filtered = prev.filter((d) => d.category !== category);
      return [...filtered, { category, fileName: trimmed }];
    });
  }

  async function handleSaveStep3(e: React.FormEvent) {
    e.preventDefault();
    const docsToSend =
      pendingDocs.length > 0
        ? pendingDocs
        : portal.session.documents.map((d) => ({
            category: d.category,
            fileName: d.fileName,
          }));
    const updated = await patchPortal(
      {
        step: 3,
        documents: docsToSend,
        markComplete: true,
      },
      "Step 3（必要書類メタデータ・GCS保管パス）を登録しました。",
    );
    if (updated) {
      setPendingDocs([]);
      setActiveTab(4);
    }
  }

  const allStep4Checked =
    confirmedLaw36 &&
    confirmedMarginDisclosure &&
    confirmedRoshiKyotei &&
    confirmedAgriCouncil;

  async function handleSaveStep4(e: React.FormEvent) {
    e.preventDefault();
    if (!allStep4Checked) return;
    const updated = await patchPortal(
      {
        step: 4,
        confirmedLaw36,
        confirmedMarginDisclosure,
        confirmedRoshiKyotei,
        confirmedAgriCouncil,
      },
      "Step 4（労働者派遣法第36条重要事項説明・IP/日時監査証跡）を記録しました。",
    );
    if (updated) setActiveTab(5);
  }

  async function handleSaveStep5(e: React.FormEvent) {
    e.preventDefault();
    const updated = await patchPortal(
      {
        step: 5,
        method: attendanceMethod,
        method_details: methodDetails,
        standard_start: stdStart,
        standard_end: stdEnd,
        standard_break: Number(stdBreak) || 0,
        standard_days_per_week: Number(stdDaysPerWeek) || 5,
        overtime_calculation: overtimeCalc,
        report_method: reportMethod,
        report_deadline: reportDeadline,
        reportedMonthlyHoursPerPerson: Number(reportedMonthlyHours),
      },
      "Step 5（勤怠管理ルール・残業集計方式・請求ズレ照合基準）を保存しました。",
    );
    if (updated) setActiveTab(6);
  }

  async function handleSaveStep6(e: React.FormEvent) {
    e.preventDefault();
    const updated = await patchPortal(
      {
        step: 6,
        signerName,
        agreedToContracts,
      },
      "Step 6（電子署名）が完了しました！商談ステージが「配属準備中 (preparation)」に移行し、稼働後・法令運用ハブが開放されました。",
    );
    if (updated) setActiveTab("ops");
  }

  async function handleLogPatrolVisit(e: React.FormEvent) {
    e.preventDefault();
    await patchPortal(
      {
        action: "log_patrol_visit",
        visit: {
          visit_date: patrolDate,
          inspector_name: patrolInspector,
          status: "completed",
          summary: patrolSummary,
        },
      },
      "月1回巡回訪問の実績を記録し、次回訪問期限を更新しました。",
    );
  }

  async function handleAdvanceFilingStep(filingId: string, nextStep: VisaCaseStep) {
    await patchPortal(
      {
        action: "update_filing_step",
        filingId,
        step: nextStep,
      },
      `届出・申請ステータスを「${VISA_STEP_LABELS[nextStep]}」へ更新しました。`,
    );
  }

  const stepsMeta: Array<{
    step: 1 | 2 | 3 | 4 | 5 | 6;
    shortTitle: string;
    subtitle: string;
    completed: boolean;
  }> = [
    {
      step: 1,
      shortTitle: "法人基本情報",
      subtitle: "法人番号13桁自動補完",
      completed: portal.session.step1_completed,
    },
    {
      step: 2,
      shortTitle: "派遣先事業所",
      subtitle: "派遣3点セット連動",
      completed: portal.session.step2_completed,
    },
    {
      step: 3,
      shortTitle: "必要書類",
      subtitle: "GCS証憑保管",
      completed: portal.session.step3_completed,
    },
    {
      step: 4,
      shortTitle: "重要事項説明",
      subtitle: "派遣法36条・IP証跡",
      completed: portal.session.step4_completed,
    },
    {
      step: 5,
      shortTitle: "勤怠・請求照合",
      subtitle: "8h超/40h超・ズレ検知",
      completed: portal.session.step5_completed,
    },
    {
      step: 6,
      shortTitle: "電子署名",
      subtitle: "契約締結・ハブ開放",
      completed: portal.session.step6_completed,
    },
  ];

  // Combined document list (saved + newly staged)
  const effectiveDocs = useMemo(() => {
    const map = new Map<
      string,
      { category: string; fileName: string; gcsPath: string; status: string }
    >();
    for (const d of portal.session.documents) {
      map.set(d.category, {
        category: d.category,
        fileName: d.fileName,
        gcsPath: d.gcsPath,
        status: d.status,
      });
    }
    for (const p of pendingDocs) {
      const safe = p.fileName.replace(/[^A-Za-z0-9._\-\u3040-\u30ff\u4e00-\u9faf]/g, "_");
      map.set(p.category, {
        category: p.category,
        fileName: safe,
        gcsPath: `gs://sugukuru-visa-docs/${portal.session.id}/${p.category}_${safe}`,
        status: "staged",
      });
    }
    return map;
  }, [portal.session.documents, portal.session.id, pendingDocs]);

  const progress = portal.deal.portal_progress;
  const opsUnlocked = portal.company.portal_completed || portal.session.step6_completed;
  const isPostSignLocked = portal.session.step6_completed;

  const missingRequiredDocs = useMemo(
    () => REQUIRED_DOC_CATEGORIES.filter((item) => !effectiveDocs.has(item.category)),
    [effectiveDocs],
  );

  const missingStep6Prereqs = useMemo(() => {
    const missing: string[] = [];
    if (!portal.session.step1_completed) missing.push("Step 1（法人基本情報）");
    if (!portal.session.step2_completed) missing.push("Step 2（派遣先事業所）");
    if (!portal.session.step3_completed) missing.push("Step 3（必須3書類）");
    if (!portal.session.step4_completed || !portal.session.explanation_confirmed_at) {
      missing.push("Step 4（派遣法36条重要事項説明・IP証跡）");
    }
    if (!portal.session.step5_completed) missing.push("Step 5（勤怠管理ルール）");
    if (!portal.threeDocsPreview.readyToIssue) {
      missing.push("派遣3点セット必須項目の充足");
    }
    return missing;
  }, [portal.session, portal.threeDocsPreview.readyToIssue]);

  return (
    <div style={{ minHeight: "100vh", background: "var(--slate-50)" }}>
      {/* Top Sticky Header */}
      <header className="lp-header">
        <div className="lp-container lp-header-inner">
          <div className="lp-brand">
            <div className="lp-brand-mark">SG</div>
            <div className="lp-brand-text">
              <strong>スグクル株式会社 導入・稼働後コンプライアンスポータル</strong>
              <span>
                {portal.company.name} ／ {portal.deal.title}
              </span>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap" }}>
            <span className="lp-badge-pill">
              ステージ: {DEAL_STAGE_LABELS[portal.deal.stage] ?? portal.deal.stage}
            </span>
            <span className="lp-badge-pill lp-badge-amber">
              Zone 1 隔離保護（Zero-PII Airlock）
            </span>
            <Link href="/dispatch" className="btn-outline">
              公開シミュレーターへ
            </Link>
          </div>
        </div>
      </header>

      {/* Progress Hero Banner */}
      <section
        style={{
          background:
            "linear-gradient(135deg, #052e16 0%, #14532d 60%, #166534 100%)",
          color: "#ffffff",
          padding: "1.8rem 0 1.6rem",
          borderBottom: "4px solid var(--brand-amber-600)",
        }}
      >
        <div className="lp-container">
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "1rem",
              marginBottom: "1rem",
            }}
          >
            <div>
              <div style={{ fontSize: "0.78rem", color: "#fde68a", fontWeight: 700 }}>
                特定技能「農業」派遣 企業導入オンボーディング（Steps 1–6）＆ 稼働後法令運用ハブ
              </div>
              <h1 style={{ margin: "0.25rem 0 0", fontSize: "clamp(1.3rem, 2.3vw, 1.85rem)" }}>
                {portal.company.name} 様 専用ポータル
              </h1>
            </div>
            <div
              style={{
                background: "rgba(255,255,255,0.12)",
                border: "1px solid rgba(255,255,255,0.25)",
                borderRadius: "12px",
                padding: "0.75rem 1.1rem",
                minWidth: "230px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  fontSize: "0.8rem",
                  marginBottom: "0.35rem",
                }}
              >
                <span>オンボーディング進捗</span>
                <strong style={{ color: "#fde68a", fontSize: "1rem" }}>{progress}%</strong>
              </div>
              <div
                role="progressbar"
                aria-label="オンボーディング進捗"
                aria-valuenow={progress}
                aria-valuemin={0}
                aria-valuemax={100}
                style={{
                  height: "10px",
                  borderRadius: "999px",
                  background: "rgba(255,255,255,0.22)",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    width: `${progress}%`,
                    height: "100%",
                    background:
                      progress === 100
                        ? "linear-gradient(90deg, #4ade80, #22c55e)"
                        : "linear-gradient(90deg, #fbbf24, #4ade80)",
                    transition: "width 0.25s ease",
                  }}
                />
              </div>
              <div style={{ fontSize: "0.72rem", marginTop: "0.35rem", opacity: 0.9 }}>
                希望人数: {portal.deal.requested_count}名 ／ 請求単価:{" "}
                {formatYen(portal.company.billing_rate)}/時（マージン率{" "}
                {liveOvertimeSim.disclosedMarginPercent}%）
              </div>
            </div>
          </div>

          {/* 6-Step Interactive Stepper + Active Ops Hub Tab */}
          <nav
            aria-label="オンボーディングステップ"
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))",
              gap: "0.55rem",
            }}
          >
            {stepsMeta.map((s) => {
              const isSelected = activeTab === s.step;
              return (
                <button
                  key={s.step}
                  type="button"
                  onClick={() => setActiveTab(s.step)}
                  aria-current={isSelected ? "step" : undefined}
                  style={{
                    textAlign: "left",
                    padding: "0.65rem 0.8rem",
                    borderRadius: "10px",
                    cursor: "pointer",
                    border: isSelected
                      ? "2px solid #fde68a"
                      : "1px solid rgba(255,255,255,0.22)",
                    background: isSelected
                      ? "#ffffff"
                      : s.completed
                        ? "rgba(34, 197, 94, 0.24)"
                        : "rgba(255,255,255,0.08)",
                    color: isSelected ? "#0f172a" : "#ffffff",
                  }}
                >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "0.35rem",
                        fontSize: "0.72rem",
                        fontWeight: 800,
                        color: isSelected ? "#15803d" : "#fde68a",
                        whiteSpace: "nowrap",
                      }}
                    >
                      <span>STEP {s.step}</span>
                      <span>{s.completed ? "✓ 完了" : "未完了"}</span>
                    </div>
                    <div
                      style={{
                        fontWeight: 700,
                        fontSize: "0.86rem",
                        marginTop: "0.15rem",
                        wordBreak: "keep-all",
                        overflowWrap: "anywhere",
                      }}
                    >
                      {s.shortTitle}
                    </div>
                    <div
                      style={{
                        fontSize: "0.7rem",
                        opacity: isSelected ? 0.72 : 0.85,
                        wordBreak: "keep-all",
                        overflowWrap: "anywhere",
                      }}
                    >
                      {s.subtitle}
                    </div>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => setActiveTab("ops")}
              style={{
                textAlign: "left",
                padding: "0.65rem 0.8rem",
                borderRadius: "10px",
                cursor: "pointer",
                border:
                  activeTab === "ops"
                    ? "2px solid #fde68a"
                    : "1px solid rgba(253, 230, 138, 0.55)",
                background:
                  activeTab === "ops"
                    ? "#fffbeb"
                    : opsUnlocked
                      ? "rgba(217, 119, 6, 0.35)"
                      : "rgba(255,255,255,0.08)",
                color: activeTab === "ops" ? "#78350f" : "#ffffff",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: "0.35rem",
                  fontSize: "0.72rem",
                  fontWeight: 800,
                  color: activeTab === "ops" ? "#b45309" : "#fde68a",
                  whiteSpace: "nowrap",
                }}
              >
                <span>ACTIVE OPS</span>
                <span>{opsUnlocked ? "🔓 開放済" : "プレビュー"}</span>
              </div>
              <div
                style={{
                  fontWeight: 700,
                  fontSize: "0.86rem",
                  marginTop: "0.15rem",
                  wordBreak: "keep-all",
                  overflowWrap: "anywhere",
                }}
              >
                稼働後・法令運用ハブ
              </div>
              <div
                style={{
                  fontSize: "0.7rem",
                  opacity: 0.85,
                  wordBreak: "keep-all",
                  overflowWrap: "anywhere",
                }}
              >
                巡回・14日届出・A2UI工程
              </div>
            </button>
          </nav>
        </div>
      </section>

      {/* Main Content */}
      <main className="lp-container" style={{ padding: "1.75rem 1.25rem 3.5rem" }}>
        {statusBanner && (
          <div
            role="status"
            className={`compliance-box ${statusBanner.type === "ok" ? "ok" : "violation"}`}
            style={{ marginBottom: "1.25rem", fontWeight: 600 }}
          >
            {statusBanner.text}
          </div>
        )}

        {/* ================================================================ */}
        {/* STEP 1: Corporate Number Auto-Fill & Company Info                */}
        {/* ================================================================ */}
        {activeTab === 1 && (
          <form onSubmit={handleSaveStep1} className="info-card">
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "flex-start",
                flexWrap: "wrap",
                gap: "0.75rem",
                marginBottom: "1.25rem",
              }}
            >
              <div>
                <span className="lp-badge-pill">STEP 1 / 6 — companies テーブル連携</span>
                <h2 style={{ margin: "0.45rem 0 0.2rem", fontSize: "1.25rem" }}>
                  法人基本情報の確認・法人番号13桁自動補完
                </h2>
                <p style={{ margin: 0, fontSize: "0.86rem", color: "var(--slate-600)" }}>
                  国税庁13桁法人番号チェックデジット検証およびマスタ自動補完により、派遣個別契約書・freee請求先情報を正確に登録します。
                </p>
              </div>
            </div>

            <div
              style={{
                background: "var(--brand-emerald-50)",
                border: "1px solid #bbf7d0",
                borderRadius: "12px",
                padding: "1rem",
                marginBottom: "1.25rem",
              }}
            >
              <label
                htmlFor="corp-number-input"
                style={{
                  display: "block",
                  fontSize: "0.84rem",
                  fontWeight: 700,
                  color: "var(--brand-emerald-950)",
                  marginBottom: "0.4rem",
                }}
              >
                法人番号（13桁・ハイフン不要）
              </label>
              <div style={{ display: "flex", gap: "0.65rem", flexWrap: "wrap" }}>
                <input
                  id="corp-number-input"
                  className="control-input"
                  style={{ flex: "1 1 240px", fontFamily: "monospace", fontSize: "0.98rem" }}
                  value={corpNumber}
                  onChange={(e) => setCorpNumber(e.target.value)}
                  placeholder="例: 5330001012345"
                  required
                />
                <button
                  type="button"
                  className="btn-amber"
                  onClick={handleCorporateLookup}
                  disabled={corpLookupLoading}
                >
                  {corpLookupLoading ? "照会中…" : "法人番号で自動補完"}
                </button>
              </div>
              {corpLookupNote && (
                <div
                  style={{
                    marginTop: "0.55rem",
                    fontSize: "0.82rem",
                    fontWeight: 600,
                    color: corpLookupNote.ok ? "var(--brand-emerald-900)" : "var(--danger-700)",
                  }}
                >
                  {corpLookupNote.message}
                </div>
              )}
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
                gap: "1rem",
              }}
            >
              <div className="control-group">
                <label htmlFor="company-name">企業名（正式商号）*</label>
                <input
                  id="company-name"
                  className="control-input"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  required
                />
              </div>
              <div className="control-group">
                <label htmlFor="company-kana">企業名フリガナ</label>
                <input
                  id="company-kana"
                  className="control-input"
                  value={companyKana}
                  onChange={(e) => setCompanyKana(e.target.value)}
                />
              </div>
              <div className="control-group">
                <label htmlFor="company-rep">代表者氏名*</label>
                <input
                  id="company-rep"
                  className="control-input"
                  value={representative}
                  onChange={(e) => setRepresentative(e.target.value)}
                  required
                />
              </div>
              <div className="control-group">
                <label htmlFor="company-address">本社所在地*</label>
                <input
                  id="company-address"
                  className="control-input"
                  value={companyAddress}
                  onChange={(e) => setCompanyAddress(e.target.value)}
                  required
                />
              </div>
              <div className="control-group">
                <label htmlFor="company-phone">代表電話番号*</label>
                <input
                  id="company-phone"
                  className="control-input"
                  value={companyPhone}
                  onChange={(e) => setCompanyPhone(e.target.value)}
                  required
                />
              </div>
              <div className="control-group">
                <label htmlFor="company-email">担当者メールアドレス*</label>
                <input
                  id="company-email"
                  type="email"
                  className="control-input"
                  value={companyEmail}
                  onChange={(e) => setCompanyEmail(e.target.value)}
                  required
                />
              </div>
              <div className="control-group">
                <label htmlFor="payment-terms">お支払条件（freee請求書記載）</label>
                <input
                  id="payment-terms"
                  className="control-input"
                  value={paymentTerms}
                  onChange={(e) => setPaymentTerms(e.target.value)}
                />
              </div>
            </div>

            <div style={{ marginTop: "1.4rem", display: "flex", justifyContent: "flex-end" }}>
              <button
                type="submit"
                className="btn-primary"
                disabled={saving || isPostSignLocked}
              >
                {saving
                  ? "保存中…"
                  : isPostSignLocked
                    ? "電子署名完了済（変更不可）"
                    : "Step 1 を保存して次へ →"}
              </button>
            </div>
          </form>
        )}

        {/* ================================================================ */}
        {/* STEP 2: Dispatch Site Editor + Live 派遣3点セット Preview Panel   */}
        {/* ================================================================ */}
        {activeTab === 2 && (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))",
              gap: "1.25rem",
              alignItems: "start",
            }}
          >
            <form onSubmit={handleSaveStep2} className="info-card">
              <span className="lp-badge-pill">STEP 2 / 6 — dispatch_sites テーブル連携</span>
              <h2 style={{ margin: "0.45rem 0 0.25rem", fontSize: "1.2rem" }}>
                派遣先事業所・指揮命令者・就業条件
              </h2>
              <p style={{ margin: "0 0 1rem", fontSize: "0.84rem", color: "var(--slate-600)" }}>
                入力内容は右側の「派遣3点セット（個別契約書・管理台帳・通知書）」へリアルタイム反映されます。
              </p>

              <div style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
                <div className="control-group">
                  <label htmlFor="site-name">派遣先事業所・圃場名*</label>
                  <input
                    id="site-name"
                    className="control-input"
                    value={siteName}
                    onChange={(e) => setSiteName(e.target.value)}
                    required
                  />
                </div>
                <div className="control-group">
                  <label htmlFor="site-address">就業場所所在地*</label>
                  <input
                    id="site-address"
                    className="control-input"
                    value={siteAddress}
                    onChange={(e) => setSiteAddress(e.target.value)}
                    required
                  />
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: "0.75rem",
                  }}
                >
                  <div className="control-group">
                    <label htmlFor="supervisor-name">指揮命令者（派遣法必須）*</label>
                    <input
                      id="supervisor-name"
                      className="control-input"
                      value={supervisorName}
                      onChange={(e) => setSupervisorName(e.target.value)}
                      required
                    />
                  </div>
                  <div className="control-group">
                    <label htmlFor="supervisor-contact">指揮命令者 連絡先*</label>
                    <input
                      id="supervisor-contact"
                      className="control-input"
                      value={supervisorContact}
                      onChange={(e) => setSupervisorContact(e.target.value)}
                      required
                    />
                  </div>
                </div>
                <div className="control-group">
                  <label htmlFor="complaint-handler">苦情申出先担当者（派遣法必須）*</label>
                  <input
                    id="complaint-handler"
                    className="control-input"
                    value={complaintHandlerName}
                    onChange={(e) => setComplaintHandlerName(e.target.value)}
                    required
                  />
                </div>
                <div className="control-group">
                  <label htmlFor="work-desc">具体的な農作業内容（特定技能1号農業）*</label>
                  <textarea
                    id="work-desc"
                    className="control-input"
                    rows={3}
                    value={workDescription}
                    onChange={(e) => setWorkDescription(e.target.value)}
                    required
                  />
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr 1fr",
                    gap: "0.65rem",
                  }}
                >
                  <div className="control-group">
                    <label htmlFor="work-start">始業時刻</label>
                    <input
                      id="work-start"
                      type="time"
                      className="control-input"
                      value={workStart}
                      onChange={(e) => setWorkStart(e.target.value)}
                    />
                  </div>
                  <div className="control-group">
                    <label htmlFor="work-end">終業時刻</label>
                    <input
                      id="work-end"
                      type="time"
                      className="control-input"
                      value={workEnd}
                      onChange={(e) => setWorkEnd(e.target.value)}
                    />
                  </div>
                  <div className="control-group">
                    <label htmlFor="break-min">休憩（分）</label>
                    <input
                      id="break-min"
                      type="number"
                      min={0}
                      max={240}
                      className="control-input"
                      value={breakMinutesInput}
                      onChange={(e) => setBreakMinutesInput(e.target.value)}
                    />
                  </div>
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1.4fr 0.6fr",
                    gap: "0.75rem",
                  }}
                >
                  <div className="control-group">
                    <label htmlFor="working-days">就業日・休日シフト</label>
                    <input
                      id="working-days"
                      className="control-input"
                      value={workingDays}
                      onChange={(e) => setWorkingDays(e.target.value)}
                    />
                  </div>
                  <div className="control-group">
                    <label htmlFor="overtime-hours">想定残業(h/月)</label>
                    <input
                      id="overtime-hours"
                      type="number"
                      min={0}
                      max={120}
                      className="control-input"
                      value={overtimeExpectedHoursInput}
                      onChange={(e) => setOvertimeExpectedHoursInput(e.target.value)}
                    />
                  </div>
                </div>
              </div>

              <div
                style={{
                  marginTop: "1.25rem",
                  display: "flex",
                  justifyContent: "space-between",
                }}
              >
                <button
                  type="button"
                  className="btn-outline"
                  onClick={() => setActiveTab(1)}
                >
                  ← Step 1
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={saving || isPostSignLocked}
                >
                  {saving
                    ? "保存中…"
                    : isPostSignLocked
                      ? "電子署名完了済（変更不可）"
                      : "Step 2 を保存して次へ →"}
                </button>
              </div>
            </form>

            {/* Live 派遣3点セット Preview Panel */}
            <aside className="info-card" aria-label="派遣3点セットライブプレビュー">
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "0.75rem",
                  marginBottom: "0.75rem",
                }}
              >
                <div>
                  <span className="lp-badge-pill lp-badge-amber">LIVE 法定書面プレビュー</span>
                  <h3 style={{ margin: "0.35rem 0 0", fontSize: "1.12rem" }}>
                    派遣3点セット 自動生成スコアカード
                  </h3>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div
                    style={{
                      fontSize: "1.55rem",
                      fontWeight: 800,
                      color:
                        liveThreeDocs.completenessScore === 100
                          ? "var(--brand-emerald-800)"
                          : "var(--brand-amber-700)",
                    }}
                  >
                    {liveThreeDocs.completenessScore}%
                  </div>
                  <div style={{ fontSize: "0.72rem", color: "var(--slate-600)" }}>
                    {liveThreeDocs.filledFieldCount} / {liveThreeDocs.totalFieldCount} 必須項目充足
                  </div>
                </div>
              </div>

              {liveThreeDocs.missingFields.length > 0 && (
                <div className="compliance-box violation" style={{ marginBottom: "0.9rem" }}>
                  <strong>未充足の法定項目（{liveThreeDocs.missingFields.length}件）:</strong>{" "}
                  {liveThreeDocs.missingFields.map((m) => m.label).join("・")}
                </div>
              )}

              <div style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
                {liveThreeDocs.documents.map((doc) => (
                  <div
                    key={doc.id}
                    style={{
                      border: "1px solid var(--slate-200)",
                      borderRadius: "10px",
                      padding: "0.85rem",
                      background: "var(--slate-50)",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        marginBottom: "0.4rem",
                      }}
                    >
                      <strong style={{ fontSize: "0.92rem", color: "var(--brand-emerald-900)" }}>
                        {doc.title}（{doc.statutoryBasis}）
                      </strong>
                      <span className="lp-badge-pill">{doc.completenessPercent}%</span>
                    </div>
                    <p style={{ margin: "0 0 0.55rem", fontSize: "0.76rem", color: "var(--slate-600)" }}>
                      {doc.summary}
                    </p>
                    <dl
                      style={{
                        margin: 0,
                        display: "grid",
                        gridTemplateColumns: "1fr",
                        gap: "0.3rem",
                        fontSize: "0.77rem",
                      }}
                    >
                      {doc.fields.map((f) => (
                        <div
                          key={f.key}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            gap: "0.75rem",
                            borderBottom: "1px dashed var(--slate-200)",
                            paddingBottom: "0.2rem",
                          }}
                        >
                          <dt style={{ color: "var(--slate-600)", fontWeight: 600 }}>
                            {f.present ? "✓" : "⚠"} {f.label}
                          </dt>
                          <dd
                            style={{
                              margin: 0,
                              textAlign: "right",
                              color: f.present ? "var(--slate-900)" : "var(--danger-700)",
                              fontWeight: f.present ? 500 : 700,
                            }}
                          >
                            {f.value}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                ))}
              </div>
            </aside>
          </div>
        )}

        {/* ================================================================ */}
        {/* STEP 3: Document Upload Checklist (`gs://sugukuru-visa-docs/`)   */}
        {/* ================================================================ */}
        {activeTab === 3 && (
          <form onSubmit={handleSaveStep3} className="info-card">
            <span className="lp-badge-pill">STEP 3 / 6 — GCS 暗号化証憑保管</span>
            <h2 style={{ margin: "0.45rem 0 0.25rem", fontSize: "1.25rem" }}>
              必要書類アップロード（事業許可証・労使協定・協議会加入証）
            </h2>
            <p style={{ margin: "0 0 1.2rem", fontSize: "0.86rem", color: "var(--slate-600)" }}>
              添付書類はすべて Zone 1 暗号化バケット{" "}
              <code>gs://sugukuru-visa-docs/{portal.session.id}/</code> 配下に格納されます。
            </p>

            <div style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
              {REQUIRED_DOC_CATEGORIES.map((item) => {
                const attached = effectiveDocs.get(item.category);
                return (
                  <div
                    key={item.category}
                    style={{
                      border: attached
                        ? "1.5px solid #86efac"
                        : "1px solid var(--slate-200)",
                      background: attached ? "var(--brand-emerald-50)" : "#ffffff",
                      borderRadius: "12px",
                      padding: "1rem",
                      display: "flex",
                      flexWrap: "wrap",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "0.75rem",
                    }}
                  >
                    <div style={{ flex: "1 1 320px" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                        <strong style={{ fontSize: "0.95rem" }}>{item.label}</strong>
                        <span className="lp-badge-pill">
                          {attached
                            ? attached.status === "verified"
                              ? "✓ 確認済"
                              : "✓ 添付済"
                            : "未添付"}
                        </span>
                      </div>
                      <p style={{ margin: "0.25rem 0 0", fontSize: "0.78rem", color: "var(--slate-600)" }}>
                        {item.note}
                      </p>
                      {attached && (
                        <div
                          style={{
                            marginTop: "0.4rem",
                            fontSize: "0.75rem",
                            fontFamily: "monospace",
                            color: "var(--brand-emerald-900)",
                            wordBreak: "break-all",
                          }}
                        >
                          GCSパス: {attached.gcsPath}
                        </div>
                      )}
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                      <label
                        htmlFor={`doc-upload-${item.category}`}
                        className="btn-outline"
                        style={{ cursor: "pointer", position: "relative" }}
                      >
                        ファイル選択
                        <input
                          id={`doc-upload-${item.category}`}
                          name={`doc_upload_${item.category}`}
                          aria-label={`${item.label}のファイルを選択`}
                          type="file"
                          style={VISUALLY_HIDDEN_INPUT_STYLE}
                          disabled={isPostSignLocked}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleAttachDoc(item.category, f.name);
                          }}
                        />
                      </label>
                      {!attached && (
                        <button
                          type="button"
                          className="btn-outline"
                          disabled={isPostSignLocked}
                          onClick={() => handleAttachDoc(item.category, item.sampleFile)}
                        >
                          サンプルPDF添付
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {missingRequiredDocs.length > 0 && (
              <div className="compliance-box violation" style={{ marginTop: "1rem" }}>
                <strong>必須書類が未添付です（残り {missingRequiredDocs.length}件）:</strong>{" "}
                {missingRequiredDocs.map((d) => d.label).join("・")}
              </div>
            )}

            <div
              style={{
                marginTop: "1.4rem",
                display: "flex",
                justifyContent: "space-between",
              }}
            >
              <button type="button" className="btn-outline" onClick={() => setActiveTab(2)}>
                ← Step 2
              </button>
              <button
                type="submit"
                className="btn-primary"
                disabled={saving || missingRequiredDocs.length > 0 || isPostSignLocked}
              >
                {saving
                  ? "登録中…"
                  : isPostSignLocked
                    ? "電子署名完了済（変更不可）"
                    : "Step 3 書類を確定して次へ →"}
              </button>
            </div>
          </form>
        )}

        {/* ================================================================ */}
        {/* STEP 4: Non-skippable Art. 36 Important Matters & Audit Badge    */}
        {/* ================================================================ */}
        {activeTab === 4 && (
          <form onSubmit={handleSaveStep4} className="info-card">
            <span className="lp-badge-pill lp-badge-amber">
              STEP 4 / 6 — 労働者派遣法第36条・第23条第5項・第30条の4（スキップ不可）
            </span>
            <h2 style={{ margin: "0.45rem 0 0.25rem", fontSize: "1.25rem" }}>
              重要事項説明・マージン率開示・労使協定方式の確認
            </h2>
            <p style={{ margin: "0 0 1rem", fontSize: "0.86rem", color: "var(--slate-600)" }}>
              全4項目の法定説明をご確認のうえチェックを入れてください。確認日時とアクセス元IPアドレスを法定監査証跡として記録します。
            </p>

            {portal.session.explanation_confirmed_at && (
              <div
                className="compliance-box ok"
                data-testid="step4-audit-badge"
                style={{ marginBottom: "1rem" }}
              >
                <strong>✓ 重要事項説明 確認証跡記録済み</strong>
                <div style={{ marginTop: "0.3rem", fontFamily: "monospace", fontSize: "0.78rem" }}>
                  確認日時 (ISO): {portal.session.explanation_confirmed_at} ／ 記録IP:{" "}
                  {portal.session.explanation_ip_address}
                  {portal.session.explanation_pdf_gcs
                    ? ` ／ 説明PDF: ${portal.session.explanation_pdf_gcs}`
                    : ""}
                </div>
              </div>
            )}

            <div
              style={{
                background: "var(--slate-50)",
                border: "1px solid var(--slate-200)",
                borderRadius: "12px",
                padding: "1rem",
                marginBottom: "1rem",
                fontSize: "0.84rem",
              }}
            >
              <p style={{ margin: "0 0 0.5rem" }}>
                <strong>開示マージン率（労働者派遣法第23条第5項）:</strong>{" "}
                <strong style={{ color: "var(--brand-emerald-900)" }}>
                  {liveOvertimeSim.disclosedMarginPercent}%
                </strong>{" "}
                （請求単価 {formatYen(portal.company.billing_rate)}/時・スタッフ時給{" "}
                {formatYen(portal.company.hourly_rate)}/時。マージンには社会保険料事業主負担、有給休暇引当、労基法第26条休業手当引当、月1回巡回訪問・登録支援機関委託費用が含まれます）
              </p>
              <p style={{ margin: 0, color: "var(--slate-700)" }}>{ROSHI_KYOTEI_NOTICE}</p>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
              <label
                htmlFor="step4-law36"
                style={{
                  display: "flex",
                  gap: "0.65rem",
                  alignItems: "flex-start",
                  padding: "0.75rem",
                  borderRadius: "10px",
                  border: "1px solid var(--slate-200)",
                  cursor: portal.session.step4_completed ? "default" : "pointer",
                }}
              >
                <input
                  id="step4-law36"
                  name="confirmedLaw36"
                  type="checkbox"
                  checked={confirmedLaw36}
                  disabled={portal.session.step4_completed || isPostSignLocked}
                  onChange={(e) => setConfirmedLaw36(e.target.checked)}
                />
                <span>
                  <strong>労働者派遣法第36条 重要事項説明</strong>
                  ：派遣受入期間制限・指揮命令者の権限・苦情申出先・安全衛生管理責任について説明を受け理解しました。
                </span>
              </label>

              <label
                htmlFor="step4-margin"
                style={{
                  display: "flex",
                  gap: "0.65rem",
                  alignItems: "flex-start",
                  padding: "0.75rem",
                  borderRadius: "10px",
                  border: "1px solid var(--slate-200)",
                  cursor: portal.session.step4_completed ? "default" : "pointer",
                }}
              >
                <input
                  id="step4-margin"
                  name="confirmedMarginDisclosure"
                  type="checkbox"
                  checked={confirmedMarginDisclosure}
                  disabled={portal.session.step4_completed || isPostSignLocked}
                  onChange={(e) => setConfirmedMarginDisclosure(e.target.checked)}
                />
                <span>
                  <strong>労働者派遣法第23条第5項 マージン率開示</strong>
                  ：派遣料金・スタッフ賃金水準・開示マージン率（{liveOvertimeSim.disclosedMarginPercent}%）および教育訓練制度の説明を確認しました。
                </span>
              </label>

              <label
                htmlFor="step4-roshi-kyotei"
                style={{
                  display: "flex",
                  gap: "0.65rem",
                  alignItems: "flex-start",
                  padding: "0.75rem",
                  borderRadius: "10px",
                  border: "1px solid var(--slate-200)",
                  cursor: portal.session.step4_completed ? "default" : "pointer",
                }}
              >
                <input
                  id="step4-roshi-kyotei"
                  name="confirmedRoshiKyotei"
                  type="checkbox"
                  checked={confirmedRoshiKyotei}
                  disabled={portal.session.step4_completed || isPostSignLocked}
                  onChange={(e) => setConfirmedRoshiKyotei(e.target.checked)}
                />
                <span>
                  <strong>労働者派遣法第30条の4 労使協定方式</strong>
                  ：派遣元（スグクル株式会社）が労使協定方式を適用し、一般賃金水準および令和8年度地域別最低賃金を上回る待遇を確保することを確認しました。
                </span>
              </label>

              <label
                htmlFor="step4-agri-council"
                style={{
                  display: "flex",
                  gap: "0.65rem",
                  alignItems: "flex-start",
                  padding: "0.75rem",
                  borderRadius: "10px",
                  border: "1px solid var(--slate-200)",
                  cursor: portal.session.step4_completed ? "default" : "pointer",
                }}
              >
                <input
                  id="step4-agri-council"
                  name="confirmedAgriCouncil"
                  type="checkbox"
                  checked={confirmedAgriCouncil}
                  disabled={portal.session.step4_completed || isPostSignLocked}
                  onChange={(e) => setConfirmedAgriCouncil(e.target.checked)}
                />
                <span>
                  <strong>農業特定技能協議会 事前加入・月1回巡回訪問特例</strong>
                  ：特定技能「農業」派遣の法定要件（協議会加入・月1回巡回訪問・異動後14日以内の随時届出）を確認しました。
                </span>
              </label>
            </div>

            <div
              style={{
                marginTop: "1.4rem",
                display: "flex",
                justifyContent: "space-between",
              }}
            >
              <button type="button" className="btn-outline" onClick={() => setActiveTab(3)}>
                ← Step 3
              </button>
              <button
                type="submit"
                className="btn-primary"
                disabled={
                  saving ||
                  !allStep4Checked ||
                  portal.session.step4_completed ||
                  isPostSignLocked
                }
              >
                {saving
                  ? "証跡記録中…"
                  : portal.session.step4_completed
                    ? "重要事項説明 証跡記録済み（変更不可）"
                    : "重要事項に同意しIP/日時を記録して次へ →"}
              </button>
            </div>
          </form>
        )}

        {/* ================================================================ */}
        {/* STEP 5: Attendance Rules & Billing Drift Prevention Simulator    */}
        {/* ================================================================ */}
        {activeTab === 5 && (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))",
              gap: "1.25rem",
              alignItems: "start",
            }}
          >
            <form onSubmit={handleSaveStep5} className="info-card">
              <span className="lp-badge-pill">
                STEP 5 / 6 — company_attendance_rules（請求ズレ防止）
              </span>
              <h2 style={{ margin: "0.45rem 0 0.25rem", fontSize: "1.2rem" }}>
                勤怠管理ルール・残業集計方式の設定
              </h2>
              <p style={{ margin: "0 0 1rem", fontSize: "0.84rem", color: "var(--slate-600)" }}>
                農業現場では天候・収穫量による日次変動が大きいため、残業集計方式と月末打刻原票の照合ルールを事前に合意します。
              </p>

              <div style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
                <fieldset
                  className="control-group"
                  style={{ border: 0, padding: 0, margin: 0 }}
                >
                  <legend
                    id="overtime-calc-legend"
                    style={{
                      fontSize: "0.82rem",
                      fontWeight: 700,
                      color: "var(--slate-700)",
                      marginBottom: "0.4rem",
                    }}
                  >
                    残業集計方式（労働基準法第32条・第37条）
                  </legend>
                  <div
                    role="group"
                    aria-labelledby="overtime-calc-legend"
                    style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.6rem" }}
                  >
                    {(["1日8時間超", "週40時間超"] as const).map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        disabled={isPostSignLocked}
                        onClick={() => setOvertimeCalc(opt)}
                        aria-pressed={overtimeCalc === opt}
                        style={{
                          padding: "0.7rem",
                          borderRadius: "10px",
                          fontWeight: 700,
                          cursor: isPostSignLocked ? "not-allowed" : "pointer",
                          border:
                            overtimeCalc === opt
                              ? "2px solid var(--brand-emerald-800)"
                              : "1px solid var(--slate-300)",
                          background:
                            overtimeCalc === opt ? "var(--brand-emerald-50)" : "#ffffff",
                          color:
                            overtimeCalc === opt
                              ? "var(--brand-emerald-950)"
                              : "var(--slate-700)",
                        }}
                      >
                        <div>{opt}</div>
                        <div style={{ fontSize: "0.68rem", fontWeight: 500, marginTop: "0.15rem" }}>
                          {opt === "1日8時間超"
                            ? "法定標準（日次8h超＋週40h超合算）"
                            : "変形労働時間制・労基法41条1号前提"}
                        </div>
                      </button>
                    ))}
                  </div>
                </fieldset>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1.4fr",
                    gap: "0.75rem",
                  }}
                >
                  <div className="control-group">
                    <label htmlFor="att-method">打刻方式</label>
                    <select
                      id="att-method"
                      className="control-select"
                      value={attendanceMethod}
                      onChange={(e) =>
                        setAttendanceMethod(e.target.value as AttendanceMethod)
                      }
                    >
                      <option value="timecard">タイムカード打刻</option>
                      <option value="app">勤怠アプリ（GPS等）</option>
                      <option value="fax">FAX集計報告</option>
                      <option value="other">その他</option>
                    </select>
                  </div>
                  <div className="control-group">
                    <label htmlFor="att-details">利用機器・アプリ詳細</label>
                    <input
                      id="att-details"
                      className="control-input"
                      value={methodDetails}
                      onChange={(e) => setMethodDetails(e.target.value)}
                    />
                  </div>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr 1fr 1fr",
                    gap: "0.55rem",
                  }}
                >
                  <div className="control-group">
                    <label htmlFor="std-start">標準始業</label>
                    <input
                      id="std-start"
                      type="time"
                      className="control-input"
                      value={stdStart}
                      onChange={(e) => setStdStart(e.target.value)}
                    />
                  </div>
                  <div className="control-group">
                    <label htmlFor="std-end">標準終業</label>
                    <input
                      id="std-end"
                      type="time"
                      className="control-input"
                      value={stdEnd}
                      onChange={(e) => setStdEnd(e.target.value)}
                    />
                  </div>
                  <div className="control-group">
                    <label htmlFor="std-break">休憩(分)</label>
                    <input
                      id="std-break"
                      type="number"
                      min={0}
                      max={240}
                      className="control-input"
                      value={stdBreakInput}
                      onChange={(e) => setStdBreakInput(e.target.value)}
                    />
                  </div>
                  <div className="control-group">
                    <label htmlFor="std-days">週勤務日</label>
                    <input
                      id="std-days"
                      type="number"
                      min={1}
                      max={7}
                      className="control-input"
                      value={stdDaysPerWeekInput}
                      onChange={(e) => setStdDaysPerWeekInput(e.target.value)}
                    />
                  </div>
                </div>

                <div className="control-group">
                  <label htmlFor="report-method">月末勤怠報告・原票照合方式</label>
                  <input
                    id="report-method"
                    className="control-input"
                    value={reportMethod}
                    onChange={(e) => setReportMethod(e.target.value)}
                  />
                </div>
                <div className="control-group">
                  <label htmlFor="report-deadline">勤怠提出締切</label>
                  <input
                    id="report-deadline"
                    className="control-input"
                    value={reportDeadline}
                    onChange={(e) => setReportDeadline(e.target.value)}
                  />
                </div>
              </div>

              <div
                style={{
                  marginTop: "1.3rem",
                  display: "flex",
                  justifyContent: "space-between",
                }}
              >
                <button type="button" className="btn-outline" onClick={() => setActiveTab(4)}>
                  ← Step 4
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={saving || isPostSignLocked}
                >
                  {saving
                    ? "保存中…"
                    : isPostSignLocked
                      ? "電子署名完了済（変更不可）"
                      : "Step 5 勤怠ルールを確定して次へ →"}
                </button>
              </div>
            </form>

            {/* Interactive Overtime & Billing Drift Simulator */}
            <aside className="info-card">
              <span className="lp-badge-pill lp-badge-amber">
                freee請求 ＆ 請求ズレ防止シミュレーター（新保農園パターン対策）
              </span>
              <h3 style={{ margin: "0.4rem 0 0.6rem", fontSize: "1.1rem" }}>
                「1日8時間超」vs「週40時間超」リアルタイム比較
              </h3>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: "0.75rem",
                  marginBottom: "0.9rem",
                }}
              >
                {[liveOvertimeSim.dailyRuleBreakdown, liveOvertimeSim.weeklyRuleBreakdown].map(
                  (bd) => {
                    const isActive = bd.method === overtimeCalc;
                    return (
                      <div
                        key={bd.method}
                        style={{
                          border: isActive
                            ? "2px solid var(--brand-emerald-800)"
                            : "1px solid var(--slate-200)",
                          background: isActive ? "var(--brand-emerald-50)" : "#ffffff",
                          borderRadius: "10px",
                          padding: "0.8rem",
                        }}
                      >
                        <div style={{ fontSize: "0.78rem", fontWeight: 800 }}>
                          {bd.method} {isActive ? "（選択中）" : ""}
                        </div>
                        <div
                          style={{
                            fontSize: "1.22rem",
                            fontWeight: 800,
                            color: "var(--brand-emerald-950)",
                            margin: "0.25rem 0",
                          }}
                        >
                          {formatYen(bd.totalMonthlyInvoiceAllWorkersYen)}
                        </div>
                        <div style={{ fontSize: "0.74rem", color: "var(--slate-600)" }}>
                          {portal.deal.requested_count}名合計 / 月（1名{" "}
                          {formatYen(bd.totalMonthlyInvoicePerWorkerYen)}）
                        </div>
                        <div style={{ fontSize: "0.74rem", marginTop: "0.3rem" }}>
                          所定 {bd.regularHoursMonthlyPerPerson}h ／ 残業{" "}
                          <strong>{bd.overtimeHoursMonthlyPerPerson}h</strong>（+25%）
                        </div>
                      </div>
                    );
                  },
                )}
              </div>

              <div
                style={{
                  background: "var(--brand-amber-50)",
                  border: "1px solid #fcd34d",
                  borderRadius: "10px",
                  padding: "0.75rem",
                  fontSize: "0.8rem",
                  color: "var(--brand-amber-800)",
                  marginBottom: "1rem",
                }}
              >
                <strong>方式間 月間請求差額:</strong>{" "}
                {formatYen(liveOvertimeSim.ruleComparison.absMonthlyInvoiceDeltaTotalYen)}（
                {portal.deal.requested_count}名 / 残業時間差{" "}
                {liveOvertimeSim.ruleComparison.overtimeHoursDeltaMonthly}h/人） ／
                開示マージン率 {liveOvertimeSim.disclosedMarginPercent}%
              </div>

              {/* Timecard vs Reported Hours Drift Simulator */}
              <div
                style={{
                  border: "1px solid var(--slate-200)",
                  borderRadius: "10px",
                  padding: "0.9rem",
                  background: "var(--slate-50)",
                }}
              >
                <div className="control-group">
                  <label htmlFor="reported-hours-slider">
                    <span>提出勤怠表の月間報告時間（1名あたり）</span>
                    <strong>
                      {reportedMonthlyHours}h（打刻集計:{" "}
                      {liveOvertimeSim.totalHoursMonthlyPerPerson}h）
                    </strong>
                  </label>
                  <input
                    id="reported-hours-slider"
                    type="range"
                    min={Math.max(80, Math.round(liveOvertimeSim.totalHoursMonthlyPerPerson - 25))}
                    max={Math.round(liveOvertimeSim.totalHoursMonthlyPerPerson + 25)}
                    step={0.5}
                    className="control-slider"
                    value={reportedMonthlyHours}
                    onChange={(e) => setReportedMonthlyHours(Number(e.target.value))}
                  />
                  <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.25rem" }}>
                    <button
                      type="button"
                      className="btn-outline"
                      onClick={() =>
                        setReportedMonthlyHours(liveOvertimeSim.totalHoursMonthlyPerPerson)
                      }
                    >
                      打刻一致にリセット
                    </button>
                    <button
                      type="button"
                      className="btn-outline"
                      onClick={() =>
                        setReportedMonthlyHours(
                          liveOvertimeSim.totalHoursMonthlyPerPerson + 5.5,
                        )
                      }
                    >
                      +5.5h ズレ検知テスト
                    </button>
                  </div>
                </div>

                <div
                  className={`compliance-box ${liveOvertimeSim.driftWarning.detected ? "violation" : "ok"}`}
                  style={{ marginTop: "0.75rem" }}
                >
                  <strong>
                    {liveOvertimeSim.driftWarning.detected
                      ? "⚠ freee請求ズレ警告検知"
                      : "✓ 打刻原票と報告時間は整合"}
                  </strong>
                  <p style={{ margin: "0.3rem 0 0", fontSize: "0.79rem" }}>
                    {liveOvertimeSim.driftWarning.guidance}
                  </p>
                </div>
              </div>
            </aside>
          </div>
        )}

        {/* ================================================================ */}
        {/* STEP 6: Electronic Signature -> Unlocks Active Ops Hub           */}
        {/* ================================================================ */}
        {activeTab === 6 && (
          <form onSubmit={handleSaveStep6} className="info-card">
            <span className="lp-badge-pill">
              STEP 6 / 6 — 電子署名 ＆ 配属準備ステージ移行（deals.stage = &quot;preparation&quot;）
            </span>
            <h2 style={{ margin: "0.45rem 0 0.25rem", fontSize: "1.25rem" }}>
              労働者派遣基本契約書・個別契約書 電子署名確認
            </h2>
            <p style={{ margin: "0 0 1.1rem", fontSize: "0.86rem", color: "var(--slate-600)" }}>
              署名完了によりオンボーディング進捗が 100% となり、商談ステージが「配属準備中（preparation）」へ自動移行し、稼働後・法令運用ハブが開放されます。
            </p>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                gap: "0.75rem",
                background: "var(--slate-50)",
                border: "1px solid var(--slate-200)",
                borderRadius: "12px",
                padding: "1rem",
                marginBottom: "1.1rem",
                fontSize: "0.83rem",
              }}
            >
              <div>
                <div style={{ color: "var(--slate-500)", fontSize: "0.73rem" }}>派遣先企業</div>
                <strong>{portal.company.name}</strong>
                <div>法人番号: {portal.company.corporate_number}</div>
              </div>
              <div>
                <div style={{ color: "var(--slate-500)", fontSize: "0.73rem" }}>派遣条件</div>
                <strong>
                  {portal.deal.requested_count}名 ／ {formatYen(portal.company.billing_rate)}/時
                </strong>
                <div>残業集計: {portal.attendanceRule.overtime_calculation}</div>
              </div>
              <div>
                <div style={{ color: "var(--slate-500)", fontSize: "0.73rem" }}>派遣3点セット充足度</div>
                <strong>{portal.threeDocsPreview.completenessScore}%</strong>
                <div>
                  派遣法36条証跡:{" "}
                  {portal.session.explanation_confirmed_at
                    ? `記録済 (${portal.session.explanation_ip_address})`
                    : "Step 4 未完了"}
                </div>
              </div>
            </div>

            {portal.session.signed_at && (
              <div className="compliance-box ok" style={{ marginBottom: "1rem" }}>
                <strong>✓ 電子署名完了済み</strong>（署名者: {portal.session.signer_name} ／
                署名日時: {portal.session.signed_at}）
              </div>
            )}

            {!portal.session.step6_completed && missingStep6Prereqs.length > 0 && (
              <div
                className="compliance-box violation"
                role="alert"
                data-testid="step6-prereq-warning"
                style={{ marginBottom: "1rem" }}
              >
                <strong>電子署名前に以下の必須ステップを完了してください（労働者派遣法遵守）:</strong>
                <div style={{ marginTop: "0.3rem" }}>{missingStep6Prereqs.join("・")}</div>
              </div>
            )}

            <div className="control-group" style={{ maxWidth: "420px", marginBottom: "0.9rem" }}>
              <label htmlFor="signer-name">電子署名者 氏名（代表者または契約権限者）*</label>
              <input
                id="signer-name"
                name="signerName"
                className="control-input"
                value={signerName}
                disabled={isPostSignLocked}
                onChange={(e) => setSignerName(e.target.value)}
                required
              />
            </div>

            <label
              htmlFor="step6-agree-contracts"
              style={{
                display: "flex",
                gap: "0.6rem",
                alignItems: "center",
                padding: "0.8rem",
                borderRadius: "10px",
                border: "1.5px solid var(--brand-emerald-700)",
                background: "var(--brand-emerald-50)",
                cursor: isPostSignLocked ? "default" : "pointer",
                marginBottom: "1.2rem",
              }}
            >
              <input
                id="step6-agree-contracts"
                name="agreedToContracts"
                type="checkbox"
                checked={agreedToContracts}
                disabled={isPostSignLocked}
                onChange={(e) => setAgreedToContracts(e.target.checked)}
              />
              <strong>
                労働者派遣基本契約書・個別契約書・派遣先通知書・勤怠管理ルールに同意し、電子署名を完了します。
              </strong>
            </label>

            <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "0.75rem" }}>
              <button type="button" className="btn-outline" onClick={() => setActiveTab(5)}>
                ← Step 5
              </button>
              <button
                type="submit"
                className="btn-primary"
                data-testid="step6-submit-btn"
                disabled={
                  saving ||
                  !agreedToContracts ||
                  !signerName.trim() ||
                  missingStep6Prereqs.length > 0 ||
                  isPostSignLocked
                }
              >
                {saving
                  ? "署名処理中…"
                  : isPostSignLocked
                    ? "電子署名完了済み"
                    : "電子署名を完了し「稼働後・法令運用ハブ」を開放 →"}
              </button>
            </div>
          </form>
        )}

        {/* ================================================================ */}
        {/* ACTIVE DISPATCH OPS HUB (Post-Onboarding Compliance & A2UI)      */}
        {/* ================================================================ */}
        {activeTab === "ops" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
            {!opsUnlocked && (
              <div className="subsidy-lock-banner">
                <strong>オンボーディング進行中（現在 {progress}%）:</strong>{" "}
                Step 6 の電子署名を完了すると本番運用ハブとして正式開放されます（以下は稼働後管理画面のライブプレビューです）。
              </div>
            )}

            {/* Top Grid: Monthly Patrol Visits + Dispatch Change / Renewal Tracker */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))",
                gap: "1.25rem",
                alignItems: "start",
              }}
            >
              {/* 1. Monthly Patrol Visits (`月1回巡回訪問`) */}
              <section className="info-card">
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: "0.5rem",
                    marginBottom: "0.65rem",
                  }}
                >
                  <div>
                    <span className="lp-badge-pill">農業特定技能派遣 特例必須</span>
                    <h2
                      style={{
                        margin: "0.35rem 0 0",
                        fontSize: "1.15rem",
                        wordBreak: "keep-all",
                        overflowWrap: "anywhere",
                      }}
                    >
                      月1回巡回訪問トラッカー
                    </h2>
                  </div>
                  <span
                    className={`lp-badge-pill ${
                      portal.complianceCalendar.patrolCompliance.status === "compliant"
                        ? ""
                        : "lp-badge-amber"
                    }`}
                    style={{ whiteSpace: "nowrap" }}
                  >
                    {portal.complianceCalendar.patrolCompliance.status === "compliant"
                      ? "✓ 適合中"
                      : portal.complianceCalendar.patrolCompliance.status === "due_soon"
                        ? "⚠ 期限間近"
                        : "🚨 要至急訪問"}
                  </span>
                </div>

                <p style={{ margin: "0 0 0.85rem", fontSize: "0.82rem", color: "var(--slate-700)" }}>
                  {portal.complianceCalendar.patrolCompliance.message}
                </p>

                {/* 1-Click / Quick Record Patrol Visit Form */}
                <form
                  onSubmit={handleLogPatrolVisit}
                  style={{
                    background: "var(--slate-50)",
                    border: "1px solid var(--slate-200)",
                    borderRadius: "10px",
                    padding: "0.85rem",
                    marginBottom: "0.95rem",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.65rem",
                  }}
                >
                  <strong style={{ fontSize: "0.84rem" }}>巡回訪問実績を記録（1クリック登録）</strong>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.6rem" }}>
                    <div className="control-group">
                      <label htmlFor="patrol-date">訪問日</label>
                      <input
                        id="patrol-date"
                        type="date"
                        className="control-input"
                        value={patrolDate}
                        disabled={!opsUnlocked}
                        onChange={(e) => setPatrolDate(e.target.value)}
                        required
                      />
                    </div>
                    <div className="control-group">
                      <label htmlFor="patrol-inspector">巡回担当者</label>
                      <input
                        id="patrol-inspector"
                        className="control-input"
                        value={patrolInspector}
                        disabled={!opsUnlocked}
                        onChange={(e) => setPatrolInspector(e.target.value)}
                        required
                      />
                    </div>
                  </div>
                  <div className="control-group">
                    <label htmlFor="patrol-summary">確認結果・安全衛生メモ</label>
                    <input
                      id="patrol-summary"
                      className="control-input"
                      value={patrolSummary}
                      disabled={!opsUnlocked}
                      onChange={(e) => setPatrolSummary(e.target.value)}
                      required
                    />
                  </div>
                  <button
                    type="submit"
                    className="btn-primary"
                    disabled={saving || !opsUnlocked}
                  >
                    {saving
                      ? "記録中…"
                      : !opsUnlocked
                        ? "Step 6 電子署名完了後に登録可能"
                        : "＋ 月1回巡回訪問を記録"}
                  </button>
                </form>

                {/* Patrol Visit Log */}
                <div style={{ display: "flex", flexDirection: "column", gap: "0.55rem" }}>
                  {portal.complianceCalendar.patrolVisits.map((v) => (
                    <div
                      key={v.id}
                      style={{
                        border: "1px solid var(--slate-200)",
                        borderRadius: "8px",
                        padding: "0.65rem 0.8rem",
                        fontSize: "0.8rem",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700 }}>
                        <span>
                          {v.visit_date}（担当: {v.inspector_name}）
                        </span>
                        <span style={{ color: "var(--brand-emerald-800)" }}>
                          次回期限: {v.next_visit_due}
                        </span>
                      </div>
                      <div style={{ color: "var(--slate-600)", marginTop: "0.2rem" }}>
                        {v.summary}
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* 2. `dispatch_change` (+14d) & `renewal` Tracker */}
              <section className="info-card">
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: "0.5rem",
                    marginBottom: "0.65rem",
                  }}
                >
                  <div>
                    <span className="lp-badge-pill lp-badge-amber">入管法第19条の18 随時届出</span>
                    <h2
                      style={{
                        margin: "0.35rem 0 0",
                        fontSize: "1.15rem",
                        wordBreak: "keep-all",
                        overflowWrap: "anywhere",
                      }}
                    >
                      dispatch_change（14日以内）＆ 在留更新トラッカー
                    </h2>
                  </div>
                  <span className="lp-badge-pill" style={{ whiteSpace: "nowrap" }}>
                    進行中 {portal.complianceCalendar.summary.activeFilings}件
                  </span>
                </div>

                <p style={{ margin: "0 0 0.85rem", fontSize: "0.78rem", color: "var(--slate-600)" }}>
                  {DISPATCH_CHANGE_14D_NOTICE}
                </p>

                <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                  {portal.complianceCalendar.dispatchChangeFilings.map((f) => {
                    const isDanger =
                      f.severity === "overdue" ||
                      f.severity === "critical" ||
                      f.severity === "urgent";
                    const currentIdx = VISA_STEP_ORDER.indexOf(f.step);
                    const nextStep =
                      currentIdx >= 0 && currentIdx < VISA_STEP_ORDER.length - 1
                        ? VISA_STEP_ORDER[currentIdx + 1]
                        : null;

                    return (
                      <div
                        key={f.id}
                        style={{
                          border: isDanger
                            ? "1.5px solid #fca5a5"
                            : f.severity === "warning"
                              ? "1.5px solid #fcd34d"
                              : "1px solid var(--slate-200)",
                          background: isDanger
                            ? "var(--danger-50)"
                            : f.severity === "warning"
                              ? "var(--brand-amber-50)"
                              : "#ffffff",
                          borderRadius: "10px",
                          padding: "0.8rem",
                          fontSize: "0.8rem",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: "0.5rem",
                            flexWrap: "wrap",
                          }}
                        >
                          <strong>
                            {f.cohort_label} — {CASE_TYPE_LABELS[f.case_type] ?? f.case_type}
                          </strong>
                          <span
                            style={{
                              padding: "0.2rem 0.55rem",
                              borderRadius: "999px",
                              fontSize: "0.72rem",
                              fontWeight: 800,
                              background: isDanger
                                ? "#b91c1c"
                                : f.severity === "warning"
                                  ? "#b45309"
                                  : "#15803d",
                              color: "#ffffff",
                            }}
                          >
                            {f.missingDeadline
                              ? "期限NULL警告"
                              : f.isClosed
                                ? "完了済"
                                : f.daysRemaining !== null && f.daysRemaining < 0
                                  ? `${Math.abs(f.daysRemaining)}日超過`
                                  : `残 ${f.daysRemaining ?? "-"}日`}
                          </span>
                        </div>

                        <div style={{ marginTop: "0.3rem", color: "var(--slate-700)" }}>
                          {f.message}
                        </div>

                        <div
                          style={{
                            marginTop: "0.55rem",
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: "0.5rem",
                            flexWrap: "wrap",
                          }}
                        >
                          <span style={{ fontSize: "0.74rem", fontWeight: 700 }}>
                            現在ステータス: {VISA_STEP_LABELS[f.step]}（期限:{" "}
                            {f.deadline ?? `未設定 / 法定目安 ${f.computedStatutoryDeadline ?? "-"}`}）
                          </span>
                          {nextStep && (
                            <button
                              type="button"
                              className="btn-outline"
                              disabled={saving || !opsUnlocked}
                              onClick={() => handleAdvanceFilingStep(f.id, nextStep)}
                            >
                              {!opsUnlocked
                                ? "Step 6 署名後に更新可能"
                                : `次へ進める → ${nextStep}`}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>

            {/* 3. Live A2UI v1.0 `intel_plan_recruitment_leadtime` Arrival Schedule */}
            <section className="info-card">
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "0.75rem",
                  marginBottom: "0.9rem",
                }}
              >
                <div>
                  <span className="lp-badge-pill">
                    A2UI v1.0 Live Surface — Zero-PII Airlock 検証済
                  </span>
                  <h2 style={{ margin: "0.35rem 0 0", fontSize: "1.18rem" }}>
                    採用・在留申請リードタイム逆算工程表（intel_plan_recruitment_leadtime）
                  </h2>
                </div>
                {portal.leadtimeSurface && (
                  <span className="lp-badge-pill lp-badge-amber">
                    匿名送信パラメータ: {portal.leadtimeSurface.anonymousArgs.prefecture} /{" "}
                    {portal.leadtimeSurface.anonymousArgs.requestedCount}名 / 目標{" "}
                    {portal.leadtimeSurface.anonymousArgs.targetStartDate}（企業・個人情報 0件送信）
                  </span>
                )}
              </div>

              <WorkforceA2uiRenderer
                resetGeneration={1}
                messageBatches={a2uiMessageBatches}
                isLoading={false}
              />
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
