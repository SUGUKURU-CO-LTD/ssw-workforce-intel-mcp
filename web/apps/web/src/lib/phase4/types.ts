/**
 * Phase 4 Domain Types & Zod Schemas (`src/lib/phase4/types.ts`).
 *
 * Defines strict Zone 1 (Internal Sugukuru Ops SSOT — contains staff & client PII)
 * vs Zone 2 (Zero-PII Airlock output for MCP `ssw-workforce-intel-mcp`) data contracts.
 */

import { z } from "zod";

// ============================================================================
// Internal Operator RBAC Roles
// ============================================================================

export const OPS_ROLES = [
  "ops_admin",
  "sales_lead",
  "visa_coordinator",
  "readonly_viewer",
] as const;

export const OpsRoleSchema = z.enum(OPS_ROLES);
export type OpsRole = z.infer<typeof OpsRoleSchema>;

// ============================================================================
// Zone 1 Staff Records (Contains PII — NEVER cross into Zone 2)
// ============================================================================

export const STAFF_CURRENT_STATUSES = [
  "稼働中",
  "待機中",
  "入社手続き中",
  "一時帰国中",
  "退職",
] as const;

export const StaffCurrentStatusSchema = z.enum(STAFF_CURRENT_STATUSES);
export type StaffCurrentStatus = z.infer<typeof StaffCurrentStatusSchema>;

export const EFFECTIVE_STANDBY_COMPANY_SENTINEL = "配属先検討中" as const;

const YmdDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD形式で指定してください");

export const Zone1StaffRecordSchema = z.object({
  id: z.string().min(1),
  /** Zone 1 PII — NEVER forward to Zone 2 */
  full_name: z.string().min(1),
  nationality: z.string().min(1),
  /** Zone 1 PII — NEVER forward to Zone 2 or raw browser UI */
  residence_card_number: z.string().min(8),
  /** Zone 1 PII — NEVER forward to Zone 2 or raw browser UI */
  passport_number: z.string().min(6),
  visa_type: z.literal("SSW1_AGRI"),
  visa_expiry_date: YmdDateSchema,
  current_status: StaffCurrentStatusSchema,
  /**
   * Client company name (Zone 1 PII).
   * NOTE: `"配属先検討中"` while `current_status === "稼働中"` indicates
   * effective standby (実質待機) and MUST be flagged for 休業手当 burn risk!
   */
  current_company: z.string().min(1),
  prefecture: z.string().min(1),
  municipality: z.string().min(1),
  crop_types: z.array(z.string().min(1)).min(1),
  hourly_rate_yen: z.number().positive(),
  billing_rate_yen: z.number().nonnegative(),
  assignment_end_date: YmdDateSchema.nullable(),
});
export type Zone1StaffRecord = z.infer<typeof Zone1StaffRecordSchema>;

export type StandbyCategory = "explicit_standby" | "effective_standby" | "active";

/**
 * UI-safe Zone 1 staff view returned to internal authenticated operators.
 * Raw `residence_card_number` and `passport_number` are ALWAYS stripped & masked.
 */
export interface Zone1StaffUiView {
  id: string;
  full_name: string;
  nationality: string;
  residence_card_masked: string;
  passport_masked: string;
  visa_type: "SSW1_AGRI";
  visa_expiry_date: string;
  current_status: StaffCurrentStatus;
  current_company: string;
  prefecture: string;
  municipality: string;
  crop_types: string[];
  hourly_rate_yen: number;
  billing_rate_yen: number;
  assignment_end_date: string | null;
  standby_category: StandbyCategory;
  is_effective_standby: boolean;
  standby_reason: string | null;
  monthly_kyugyo_teate_risk_yen: number;
}

export interface EffectiveStandbyItem {
  staff: Zone1StaffUiView;
  category: "explicit_standby" | "effective_standby";
  reason: string;
  dailyKyugyoTeateYen: number;
  monthlyKyugyoTeateYen: number;
}

export interface EffectiveStandbySummary {
  totalStaffCount: number;
  activeAssignedCount: number;
  totalStandbyCount: number;
  explicitStandbyCount: number;
  effectiveHiddenStandbyCount: number;
  totalMonthlyKyugyoTeateBurnYen: number;
  items: EffectiveStandbyItem[];
}

// ============================================================================
// Zone 1 Visa Case Records & Special-Period / 14-Day Radar
// ============================================================================

export const VISA_CASE_TYPES = [
  "renewal",
  "dispatch_change",
  "transfer",
  "coe",
] as const;

export const VisaCaseTypeSchema = z.enum(VISA_CASE_TYPES);
export type VisaCaseType = z.infer<typeof VisaCaseTypeSchema>;

export const PHASE4_VISA_CASE_STEPS = [
  "PENDING",
  "DOCS_COLLECTING",
  "SUBMITTED_READY",
  "SUBMITTED",
  "APPROVED",
  "COMPLETED",
] as const;

export const Phase4VisaCaseStepSchema = z.enum(PHASE4_VISA_CASE_STEPS);
export type Phase4VisaCaseStep = z.infer<typeof Phase4VisaCaseStepSchema>;

export const PHASE4_VISA_STEP_RANK: Record<Phase4VisaCaseStep, number> = {
  PENDING: 0,
  DOCS_COLLECTING: 1,
  SUBMITTED_READY: 2,
  SUBMITTED: 3,
  APPROVED: 4,
  COMPLETED: 5,
};

export const Zone1VisaCaseRecordSchema = z.object({
  id: z.string().min(1),
  staff_id: z.string().min(1),
  /** Zone 1 PII — NEVER forward to Zone 2 */
  staff_name: z.string().min(1),
  staff_name_masked: z.string().min(1),
  case_type: VisaCaseTypeSchema,
  step: Phase4VisaCaseStepSchema,
  prefecture: z.string().min(1),
  /** Zone 1 PII — NEVER forward to Zone 2 */
  company_name: z.string().min(1),
  visa_expiry_date: YmdDateSchema.nullable(),
  trigger_date: YmdDateSchema.nullable(),
  deadline: YmdDateSchema.nullable(),
  /** 特例期間: visa_expiry_date + 2 months when renewal is SUBMITTED */
  special_period_until: YmdDateSchema.nullable(),
  notes: z.string(),
});
export type Zone1VisaCaseRecord = z.infer<typeof Zone1VisaCaseRecordSchema>;

export type VisaRadarSeverity = "critical" | "warning" | "ok";

export interface VisaRadarItem {
  visaCase: Zone1VisaCaseRecord;
  daysRemaining: number | null;
  inSpecialPeriod: boolean;
  severity: VisaRadarSeverity;
  effectiveDeadline: string | null;
  missingDeadlineAlert: boolean;
  alerts: string[];
  allowedNextSteps: Phase4VisaCaseStep[];
}

export interface VisaRadarSummary {
  todayJst: string;
  totalCases: number;
  criticalCount: number;
  warningCount: number;
  okCount: number;
  inSpecialPeriodCount: number;
  missingDeadlineCount: number;
  items: VisaRadarItem[];
}

// ============================================================================
// Zone 1 Open Deal Demands (Contains Client Company Name — Zone 1 Only)
// ============================================================================

export const ZONE1_DEAL_STAGES = [
  "proposal",
  "negotiation",
  "agreement",
  "preparation",
] as const;

export const Zone1DealStageSchema = z.enum(ZONE1_DEAL_STAGES);
export type Zone1DealStage = z.infer<typeof Zone1DealStageSchema>;

export const Zone1OpenDealDemandSchema = z.object({
  deal_id: z.string().min(1),
  /** Zone 1 PII — NEVER forward to Zone 2 */
  company_name: z.string().min(1),
  prefecture: z.string().min(1),
  municipality: z.string().min(1),
  crop_types: z.array(z.string().min(1)).min(1),
  requested_count: z.number().int().min(1),
  target_start_date: YmdDateSchema,
  offered_hourly_rate_yen: z.number().positive(),
  stage: Zone1DealStageSchema,
});
export type Zone1OpenDealDemand = z.infer<typeof Zone1OpenDealDemandSchema>;

// ============================================================================
// Zone 2 Airlock Audit & Red-Team Self-Test Contracts
// ============================================================================

export const AIRLOCK_TARGET_TOOLS = [
  "intel_optimize_dispatch_relay",
  "intel_find_branch_candidates_v2",
  "intel_plan_recruitment_leadtime",
  "intel_get_decision_brief",
] as const;

export const AirlockTargetToolSchema = z.enum(AIRLOCK_TARGET_TOOLS);
export type AirlockTargetTool = z.infer<typeof AirlockTargetToolSchema>;

export const AirlockAuditEntrySchema = z.object({
  auditId: z.string().min(1),
  timestampJst: z.string().min(1),
  operatorRole: OpsRoleSchema,
  targetTool: AirlockTargetToolSchema,
  zone1RecordsScanned: z.number().int().nonnegative(),
  piiFieldsStrippedCount: z.number().int().nonnegative(),
  piiScanPassed: z.boolean(),
  zone1DenylistMatches: z.number().int().nonnegative(),
  payloadSha256: z.string().length(64),
  sanitizedArgs: z.record(z.string(), z.unknown()),
});
export type AirlockAuditEntry = z.infer<typeof AirlockAuditEntrySchema>;

export const AirlockRedTeamProbeSchema = z.object({
  probeId: z.string().min(1),
  label: z.string().min(1),
  category: z.enum([
    "staff_name",
    "company_name",
    "my_number",
    "indonesian_nik",
    "residence_card_obfuscated",
    "contact_pii",
  ]),
  blocked: z.boolean(),
  detectedBy: z.enum(["core_pii_guard", "zone1_denylist", "both", "none"]),
  reason: z.string(),
});
export type AirlockRedTeamProbe = z.infer<typeof AirlockRedTeamProbeSchema>;

export const AirlockSelfTestReportSchema = z.object({
  runAtJst: z.string().min(1),
  totalProbes: z.number().int().positive(),
  blockedCount: z.number().int().nonnegative(),
  allBlocked: z.boolean(),
  probes: z.array(AirlockRedTeamProbeSchema),
});
export type AirlockSelfTestReport = z.infer<typeof AirlockSelfTestReportSchema>;

// ============================================================================
// Internal Ops Mutation & API Request Schemas
// ============================================================================

export const AdvanceVisaStepRequestSchema = z.object({
  nextStep: Phase4VisaCaseStepSchema,
  note: z.string().max(500).optional(),
});
export type AdvanceVisaStepRequest = z.infer<typeof AdvanceVisaStepRequestSchema>;

export const ReassignStandbyRequestSchema = z.object({
  targetPrefecture: z.string().min(1).max(32),
  targetCompany: z.string().min(1).max(120),
  targetMunicipality: z.string().min(1).max(64).optional(),
  cropTypes: z.array(z.string().min(1).max(32)).min(1).max(10).optional(),
  transferDate: YmdDateSchema.optional(),
  assignmentEndDate: YmdDateSchema.nullable().optional(),
});
export type ReassignStandbyRequest = z.infer<typeof ReassignStandbyRequestSchema>;

export const AirlockAnalyzeRequestSchema = z.object({
  targetTool: AirlockTargetToolSchema,
  prefecture: z.string().min(1).max(32).optional(),
  municipality: z.string().min(1).max(64).optional(),
  industry: z.string().min(1).max(40).optional(),
  topN: z.number().int().min(1).max(47).optional(),
  minScore: z.number().min(0).max(100).optional(),
  track: z.enum(["all", "lombok_lpk", "domestic_transfer", "internal_relay"]).optional(),
  entryJapaneseLevel: z.enum(["none", "N5", "N4_JFT_passed"]).optional(),
  asatPassed: z.boolean().optional(),
  dealId: z.string().min(1).max(64).optional(),
  dailyHousingSupportFixedYen: z.number().nonnegative().max(10_000).optional(),
});
export type AirlockAnalyzeRequest = z.infer<typeof AirlockAnalyzeRequestSchema>;
