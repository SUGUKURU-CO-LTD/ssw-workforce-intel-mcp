/**
 * Phase 3 Zone 1 Domain Schemas & Types (`src/lib/phase3/types.ts`).
 *
 * Strictly mirrors Sugukuru's Supabase Source-of-Truth (SSOT) schema
 * defined in `sugukuru-data-dictionary`:
 * - `companies`
 * - `dispatch_sites`
 * - `deals`
 * - `company_attendance_rules`
 * - `client_portal_sessions`
 * - `visa_cases` (anonymous cohort-level filing deadlines for Zone 1 portal)
 * - Proposal room & monthly patrol visit operational records
 *
 * All records in this file reside strictly inside Zone 1 (CRM / Portal).
 * NEVER forward raw Zone 1 records to MCP or `/api/a2ui/*` endpoints;
 * always pass through `buildAnonymousIntelArgs()` in `session-store.ts`.
 */

import { z } from "zod";

// ============================================================================
// Primitive / Enum Schemas
// ============================================================================

export const ContractTypeSchema = z.enum(["dispatch", "outsource", "placement"]);
export type ContractType = z.infer<typeof ContractTypeSchema>;

export const CompanyStatusSchema = z.enum(["active", "inactive"]);
export type CompanyStatus = z.infer<typeof CompanyStatusSchema>;

export const DealStageSchema = z.enum([
  "lead",
  "proposal",
  "negotiation",
  "agreement",
  "preparation",
  "active",
  "churned",
]);
export type DealStage = z.infer<typeof DealStageSchema>;

export const AttendanceMethodSchema = z.enum(["timecard", "app", "fax", "other"]);
export type AttendanceMethod = z.infer<typeof AttendanceMethodSchema>;

export const OvertimeCalculationSchema = z.enum(["1日8時間超", "週40時間超"]);
export type OvertimeCalculation = z.infer<typeof OvertimeCalculationSchema>;

export const PortalDocumentCategorySchema = z.enum([
  "business_license",
  "labor_agreement",
  "agriculture_council",
  "general",
]);
export type PortalDocumentCategory = z.infer<typeof PortalDocumentCategorySchema>;

export const REQUIRED_PORTAL_DOCUMENT_CATEGORIES: readonly PortalDocumentCategory[] = [
  "business_license",
  "labor_agreement",
  "agriculture_council",
] as const;

export const PortalDocumentStatusSchema = z.enum(["uploaded", "verified"]);
export type PortalDocumentStatus = z.infer<typeof PortalDocumentStatusSchema>;

export const ProposalStatusSchema = z.enum(["open", "accepted"]);
export type ProposalStatus = z.infer<typeof ProposalStatusSchema>;

export const PatrolVisitStatusSchema = z.enum(["completed", "scheduled", "overdue"]);
export type PatrolVisitStatus = z.infer<typeof PatrolVisitStatusSchema>;

export const VisaCaseTypeSchema = z.enum([
  "dispatch_change",
  "zuiji",
  "renewal",
  "coe",
  "change",
]);
export type VisaCaseType = z.infer<typeof VisaCaseTypeSchema>;

export const VisaCaseStepSchema = z.enum([
  "PENDING",
  "PREPARING",
  "DOCS_COLLECTING",
  "SUBMITTED_READY",
  "SUBMITTED",
  "UNDER_REVIEW",
  "APPROVED",
  "COMPLETED",
]);
export type VisaCaseStep = z.infer<typeof VisaCaseStepSchema>;

export const VISA_CASE_STEP_RANK: Record<VisaCaseStep, number> = {
  PENDING: 0,
  PREPARING: 1,
  DOCS_COLLECTING: 2,
  SUBMITTED_READY: 3,
  SUBMITTED: 4,
  UNDER_REVIEW: 5,
  APPROVED: 6,
  COMPLETED: 7,
};

const TimeHhMmSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "時刻は HH:MM 形式で入力してください。");

export function isValidCalendarYmd(ymd: string): boolean {
  if (typeof ymd !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
    return false;
  }
  const [y, m, d] = ymd.split("-").map(Number);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) {
    return false;
  }
  if (m < 1 || m > 12 || d < 1 || d > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

const CalendarYmdSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "日付は YYYY-MM-DD 形式で入力してください。")
  .refine(isValidCalendarYmd, "実在する日付（YYYY-MM-DD）を入力してください。");

// ============================================================================
// Core Supabase SSOT Table Schemas
// ============================================================================

/** `companies` table mirror */
export const CompanyRecordSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  name_kana: z.string(),
  corporate_number: z.string().regex(/^\d{13}$/, "法人番号は13桁の数字です。"),
  representative: z.string(),
  address: z.string(),
  phone: z.string(),
  email: z.string().email(),
  freee_partner_id: z.number().int().positive().optional(),
  contract_type: ContractTypeSchema,
  hourly_rate: z.number().finite().positive(),
  billing_rate: z.number().finite().positive(),
  payment_terms: z.string(),
  crop_types: z.array(z.string()),
  region: z.string(),
  portal_completed: z.boolean(),
  status: CompanyStatusSchema,
});
export type CompanyRecord = z.infer<typeof CompanyRecordSchema>;

/** `dispatch_sites.working_hours` JSONB mirror */
export const WorkingHoursSchema = z.object({
  start: TimeHhMmSchema,
  end: TimeHhMmSchema,
  break_minutes: z.number().int().min(0).max(240),
});
export type WorkingHours = z.infer<typeof WorkingHoursSchema>;

/** `dispatch_sites` table mirror */
export const DispatchSiteRecordSchema = z.object({
  id: z.string().min(1),
  company_id: z.string().min(1),
  site_name: z.string(),
  address: z.string(),
  supervisor_name: z.string(),
  supervisor_contact: z.string(),
  complaint_handler_name: z.string(),
  work_description: z.string(),
  working_hours: WorkingHoursSchema,
  working_days: z.string(),
  overtime_expected_hours: z.number().finite().min(0).max(120),
});
export type DispatchSiteRecord = z.infer<typeof DispatchSiteRecordSchema>;

/** `deals.activities` JSONB element mirror */
export const DealActivitySchema = z.object({
  date: z.string().min(1),
  type: z.string().min(1),
  content: z.string().min(1),
});
export type DealActivity = z.infer<typeof DealActivitySchema>;

/** `deals` table mirror */
export const DealRecordSchema = z.object({
  id: z.string().min(1),
  company_id: z.string().min(1),
  title: z.string().min(1),
  stage: DealStageSchema,
  assigned_sales: z.string(),
  requested_count: z.number().int().min(1).max(500),
  expected_revenue: z.number().finite().min(0),
  portal_session_id: z.string().nullable(),
  portal_progress: z.number().int().min(0).max(100),
  notes: z.string(),
  activities: z.array(DealActivitySchema),
});
export type DealRecord = z.infer<typeof DealRecordSchema>;

/** `company_attendance_rules` table mirror */
export const CompanyAttendanceRuleSchema = z.object({
  id: z.string().min(1),
  company_id: z.string().min(1),
  method: AttendanceMethodSchema,
  method_details: z.string(),
  standard_start: TimeHhMmSchema,
  standard_end: TimeHhMmSchema,
  standard_break: z.number().int().min(0).max(240),
  standard_days_per_week: z.number().int().min(1).max(7),
  overtime_calculation: OvertimeCalculationSchema,
  night_premium_start: TimeHhMmSchema,
  night_premium_end: TimeHhMmSchema,
  report_method: z.string(),
  report_deadline: z.string(),
});
export type CompanyAttendanceRule = z.infer<typeof CompanyAttendanceRuleSchema>;

/** `client_portal_sessions.documents` element mirror */
export const PortalDocumentRecordSchema = z.object({
  id: z.string().min(1),
  category: z.string().min(1),
  fileName: z.string().min(1),
  gcsPath: z.string().min(1),
  uploadedAt: z.string().min(1),
  status: PortalDocumentStatusSchema,
});
export type PortalDocumentRecord = z.infer<typeof PortalDocumentRecordSchema>;

/** `client_portal_sessions` table mirror */
export const ClientPortalSessionSchema = z.object({
  id: z.string().min(1),
  company_id: z.string().min(1),
  deal_id: z.string().min(1),
  token: z.string().min(1),
  contact_email: z.string().email(),
  contact_name: z.string().min(1),
  step1_completed: z.boolean(),
  step2_completed: z.boolean(),
  step3_completed: z.boolean(),
  step4_completed: z.boolean(),
  step5_completed: z.boolean(),
  step6_completed: z.boolean(),
  documents: z.array(PortalDocumentRecordSchema),
  explanation_confirmed_at: z.string().nullable(),
  explanation_ip_address: z.string().nullable(),
  explanation_pdf_gcs: z.string().nullable(),
  signed_at: z.string().nullable(),
  signer_name: z.string().nullable(),
  expires_at: z.string().min(1),
  last_accessed_at: z.string().min(1),
});
export type ClientPortalSession = z.infer<typeof ClientPortalSessionSchema>;

/** Surface B: B2B Live Proposal Room record */
export const ProposalRoomRecordSchema = z.object({
  token: z.string().min(1),
  deal_id: z.string().min(1),
  company_id: z.string().min(1),
  prefecture: z.string().min(2),
  municipality: z.string(),
  crop_types: z.array(z.string()),
  requested_count: z.number().int().min(1).max(500),
  hourly_rate_yen: z.number().finite().positive(),
  billing_rate_yen: z.number().finite().positive(),
  target_net_margin_rate: z.number().finite().min(0.05).max(0.5),
  expected_annual_standby_days: z.number().finite().min(0).max(120),
  target_start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  recommended_track: z.string().min(1),
  status: ProposalStatusSchema,
  accepted_at: z.string().nullable(),
  accepted_by: z.string().nullable(),
  portal_token: z.string().nullable(),
});
export type ProposalRoomRecord = z.infer<typeof ProposalRoomRecordSchema>;

/** Monthly mandatory patrol visit (`月1回巡回訪問`) record */
export const PatrolVisitRecordSchema = z.object({
  id: z.string().min(1),
  company_id: z.string().min(1),
  visit_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  inspector_name: z.string().min(1),
  status: PatrolVisitStatusSchema,
  summary: z.string(),
  next_visit_due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
export type PatrolVisitRecord = z.infer<typeof PatrolVisitRecordSchema>;

/** Cohort-anonymous `visa_cases` deadline tracker (Zero individual PII) */
export const VisaFilingDeadlineRecordSchema = z.object({
  id: z.string().min(1),
  company_id: z.string().min(1),
  case_type: VisaCaseTypeSchema,
  cohort_label: z.string().min(1),
  trigger_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  deadline: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  step: VisaCaseStepSchema,
  note: z.string(),
});
export type VisaFilingDeadlineRecord = z.infer<typeof VisaFilingDeadlineRecordSchema>;

// ============================================================================
// Mutation / Patch Input Schemas (Shared with API Routes)
// ============================================================================

export const ProposalTermsPatchSchema = z.object({
  requestedCount: z.number().int().min(1).max(500).optional(),
  hourlyRateYen: z.number().finite().positive().max(10000).optional(),
  billingRateYen: z.number().finite().positive().max(20000).optional(),
  expectedAnnualStandbyDays: z.number().finite().min(0).max(120).optional(),
  targetNetMarginRate: z.number().finite().min(0.05).max(0.5).optional(),
  targetStartDate: CalendarYmdSchema.optional(),
  cropTypes: z
    .array(
      z
        .string()
        .trim()
        .min(1, "品目名は1文字以上で入力してください。")
        .max(24, "品目名は24文字以内で入力してください。")
        .refine(
          (v) => !/[0-9０-９@]/.test(v),
          "品目名に数字・電話番号・メールアドレスは含められません。",
        ),
    )
    .min(1)
    .max(10)
    .optional(),
  recommendedTrack: z.string().trim().min(1).max(40).optional(),
});
export type ProposalTermsPatch = z.infer<typeof ProposalTermsPatchSchema>;

export const ProposalAcceptInputSchema = z.object({
  acceptedBy: z.string().trim().min(1, "合意担当者名を入力してください。").max(120),
  confirmTerms: z.literal(true),
  contactEmail: z.string().trim().email().max(254).optional(),
});
export type ProposalAcceptInput = z.infer<typeof ProposalAcceptInputSchema>;

export const PatrolVisitInputSchema = z.object({
  visit_date: CalendarYmdSchema,
  inspector_name: z.string().trim().min(1).max(80),
  status: PatrolVisitStatusSchema.optional().default("completed"),
  summary: z.string().trim().min(1).max(1000),
  next_visit_due: CalendarYmdSchema.optional(),
});
export type PatrolVisitInput = z.infer<typeof PatrolVisitInputSchema>;
