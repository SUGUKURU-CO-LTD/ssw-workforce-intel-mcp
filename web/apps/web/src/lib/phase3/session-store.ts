/**
 * Phase 3 Zone 1 Session Store & Zero-PII Airlock (`src/lib/phase3/session-store.ts`).
 *
 * Architectural boundaries:
 * - Zone 1 (CRM / Portal) holds company names, corporate numbers, representatives,
 *   supervisors, emails, phones, IP audit logs, and electronic signatures.
 * - Zone 2 (MCP / A2UI) ONLY receives the stripped anonymous payload produced by
 *   `buildAnonymousIntelArgs()` or `buildAnonymousPortalLeadtimeArgs()`, each
 *   verified by `containsPiiInValue()` before returning.
 * - Uses process-level `globalThis.__sugukuruPhase3Store` so Next.js App Router
 *   handlers and Vitest integration suites share state deterministically.
 * - Optionally syncs mutations to real Supabase REST tables when BOTH
 *   `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are configured.
 */

import { randomUUID } from "node:crypto";
import {
  containsPiiInValue,
  evaluateMinWageCompliance,
  getPrefectureMinWage2026,
  type MinWageComplianceAssessment,
  ZeroPiiViolationError,
} from "@sugukuru/workforce-a2ui-core";
import {
  addCalendarDays,
  buildDispatchThreeDocsPreview,
  type ComplianceCalendarEvaluation,
  type DispatchThreeDocsPreview,
  evaluateComplianceCalendar,
} from "./compliance-calendar";
import { validateCorporateNumber } from "./corporate-number";
import {
  type OvertimeBillingSimulationResult,
  simulateMonthlyOvertimeAndBilling,
} from "./overtime-billing-engine";
import {
  AttendanceMethodSchema,
  type ClientPortalSession,
  type CompanyAttendanceRule,
  type CompanyRecord,
  type DealRecord,
  type DispatchSiteRecord,
  OvertimeCalculationSchema,
  type PatrolVisitInput,
  PatrolVisitInputSchema,
  type PatrolVisitRecord,
  type PortalDocumentRecord,
  type ProposalRoomRecord,
  type ProposalTermsPatch,
  ProposalTermsPatchSchema,
  type VisaCaseStep,
  VisaCaseStepSchema,
  type VisaFilingDeadlineRecord,
} from "./types";

// ============================================================================
// Domain Errors
// ============================================================================

export class MinWageViolationError extends Error {
  readonly code = "MIN_WAGE_VIOLATION" as const;
  readonly httpStatus = 422 as const;
  readonly prefecture: string;
  readonly hourlyRateYen: number;
  readonly minWage2026Yen: number;
  readonly shortfallYen: number;

  constructor(params: {
    prefecture: string;
    hourlyRateYen: number;
    minWage2026Yen: number;
  }) {
    const shortfall = Math.max(0, Math.ceil(params.minWage2026Yen - params.hourlyRateYen));
    super(
      `令和8年度（FY2026）${params.prefecture}地域別最低賃金（${params.minWage2026Yen.toLocaleString("ja-JP")}円/時）を下回る条件（${params.hourlyRateYen.toLocaleString("ja-JP")}円/時・不足${shortfall}円）では基本合意・導入ポータル発行を行えません。`,
    );
    this.name = "MinWageViolationError";
    this.prefecture = params.prefecture;
    this.hourlyRateYen = params.hourlyRateYen;
    this.minWage2026Yen = params.minWage2026Yen;
    this.shortfallYen = shortfall;
  }
}

export class Phase3NotFoundError extends Error {
  readonly code = "NOT_FOUND" as const;
  readonly httpStatus = 404 as const;

  constructor(message: string) {
    super(message);
    this.name = "Phase3NotFoundError";
  }
}

export class Phase3ValidationError extends Error {
  readonly code = "VALIDATION_ERROR" as const;
  readonly httpStatus = 400 as const;

  constructor(message: string) {
    super(message);
    this.name = "Phase3ValidationError";
  }
}

// ============================================================================
// Zero-PII Airlock Helpers (Zone 1 -> Zone 2 MCP)
// ============================================================================

export interface AnonymousIntelArgs {
  prefecture: string;
  municipality: string;
  cropTypes: string[];
  requestedCount: number;
  hourlyRateYen: number;
  targetNetMarginRate: number;
  expectedAnnualStandbyDays: number;
  targetStartDate: string;
}

export interface AnonymousPortalLeadtimeArgs {
  prefecture: string;
  requestedCount: number;
  targetStartDate: string;
  track: "all";
}

/**
 * STRICT ZERO-PII AIRLOCK:
 * Extracts ONLY anonymous aggregated operational fields from a `ProposalRoomRecord`
 * and verifies `containsPiiInValue(args).detected === false` before ANY MCP call.
 * NEVER includes company name, representative, email, phone, corporate number, or contact name.
 */
export function buildAnonymousIntelArgs(
  proposal: Pick<
    ProposalRoomRecord,
    | "prefecture"
    | "municipality"
    | "crop_types"
    | "requested_count"
    | "hourly_rate_yen"
    | "target_net_margin_rate"
    | "expected_annual_standby_days"
    | "target_start_date"
  >,
): AnonymousIntelArgs {
  const args: AnonymousIntelArgs = {
    prefecture: proposal.prefecture.trim(),
    municipality: proposal.municipality.trim(),
    cropTypes: proposal.crop_types.map((c) => c.trim()).filter(Boolean),
    requestedCount: Math.max(1, Math.round(proposal.requested_count)),
    hourlyRateYen: Math.round(proposal.hourly_rate_yen),
    targetNetMarginRate: Number(proposal.target_net_margin_rate),
    expectedAnnualStandbyDays: Math.max(0, Math.round(proposal.expected_annual_standby_days)),
    targetStartDate: proposal.target_start_date.trim(),
  };

  const piiCheck = containsPiiInValue(args);
  if (piiCheck.detected) {
    throw new ZeroPiiViolationError(
      piiCheck.reason ?? "PII detected in anonymous MCP proposal arguments",
      piiCheck.pattern,
    );
  }

  return args;
}

/**
 * STRICT ZERO-PII AIRLOCK for Surface C (`intel_plan_recruitment_leadtime`):
 * Extracts ONLY aggregated prefecture, headcount, and target start date.
 */
export function buildAnonymousPortalLeadtimeArgs(params: {
  prefecture: string;
  requestedCount: number;
  targetStartDate: string;
}): AnonymousPortalLeadtimeArgs {
  const args: AnonymousPortalLeadtimeArgs = {
    prefecture: params.prefecture.trim(),
    requestedCount: Math.max(1, Math.round(params.requestedCount)),
    targetStartDate: params.targetStartDate.trim(),
    track: "all",
  };

  const piiCheck = containsPiiInValue(args);
  if (piiCheck.detected) {
    throw new ZeroPiiViolationError(
      piiCheck.reason ?? "PII detected in anonymous portal leadtime arguments",
      piiCheck.pattern,
    );
  }

  return args;
}

// ============================================================================
// Billing Rate Helper (Aligned with D_work=252 & Art. 26 Standby)
// ============================================================================

const STANDARD_MONTHLY_BILLABLE_HOURS = 168; // 21 days * 8h

export function solveRecommendedBillingRateYen(params: {
  hourlyRateYen: number;
  targetNetMarginRate: number;
  expectedAnnualStandbyDays: number;
}): number {
  const hourly = Math.max(1, params.hourlyRateYen);
  const margin = Math.min(0.45, Math.max(0.05, params.targetNetMarginRate));
  const standbyDays = Math.max(0, params.expectedAnnualStandbyDays);

  const employerBurdenHourly = hourly * 1.155; // Statutory social & labor insurance (~15.5%)
  const monthlyStandbyCost =
    (standbyDays / 12) * (hourly * 8 * 0.6 + 1500); // Art. 26 60% allowance + housing fixed
  const monthlySupportFixed = 20000;
  const loadedHourlyCost =
    employerBurdenHourly +
    (monthlyStandbyCost + monthlySupportFixed) / STANDARD_MONTHLY_BILLABLE_HOURS;

  return Math.ceil(loadedHourlyCost / (1 - margin) / 10) * 10;
}

// ============================================================================
// Store Interfaces & Bundle Types
// ============================================================================

export type PersistenceMode = "supabase" | "memory";

export interface ProposalBundle {
  proposal: ProposalRoomRecord;
  company: CompanyRecord;
  deal: DealRecord;
  minWage2026Yen: number;
  minWageEvaluation: MinWageComplianceAssessment;
  persistenceMode: PersistenceMode;
}

export interface AcceptProposalResult {
  proposal: ProposalRoomRecord;
  company: CompanyRecord;
  deal: DealRecord;
  session: ClientPortalSession;
  portalToken: string;
  portalUrl: string;
  acceptedAt: string;
  persistenceMode: PersistenceMode;
}

export interface PortalBundle {
  session: ClientPortalSession;
  company: CompanyRecord;
  deal: DealRecord;
  sites: DispatchSiteRecord[];
  attendanceRule: CompanyAttendanceRule;
  patrolVisits: PatrolVisitRecord[];
  filings: VisaFilingDeadlineRecord[];
  threeDocsPreview: DispatchThreeDocsPreview;
  overtimeSimulation: OvertimeBillingSimulationResult;
  complianceCalendar: ComplianceCalendarEvaluation;
  persistenceMode: PersistenceMode;
}

export type PortalStepNumber = 1 | 2 | 3 | 4 | 5 | 6;

interface Phase3StoreState {
  companies: Map<string, CompanyRecord>;
  sitesByCompany: Map<string, DispatchSiteRecord[]>;
  deals: Map<string, DealRecord>;
  attendanceRulesByCompany: Map<string, CompanyAttendanceRule>;
  portalSessionsByToken: Map<string, ClientPortalSession>;
  proposalsByToken: Map<string, ProposalRoomRecord>;
  patrolVisitsByCompany: Map<string, PatrolVisitRecord[]>;
  filingsByCompany: Map<string, VisaFilingDeadlineRecord[]>;
}

declare global {
  // eslint-disable-next-line no-var
  var __sugukuruPhase3Store: Phase3StoreState | undefined;
}

// ============================================================================
// Optional Real Supabase REST Sync
// ============================================================================

function getSupabaseConfig(): { url: string; serviceRoleKey: string } | null {
  const url = (process.env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  if (!url || !serviceRoleKey) {
    return null;
  }
  return { url, serviceRoleKey };
}

function getPersistenceMode(): PersistenceMode {
  return getSupabaseConfig() ? "supabase" : "memory";
}

async function syncSupabaseTable(
  table: string,
  row: Record<string, unknown>,
): Promise<boolean> {
  const cfg = getSupabaseConfig();
  if (!cfg) return false;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("supabase_timeout"), 2500);
  try {
    const res = await fetch(`${cfg.url}/rest/v1/${encodeURIComponent(table)}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: cfg.serviceRoleKey,
        Authorization: `Bearer ${cfg.serviceRoleKey}`,
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify(row),
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// ============================================================================
// Deterministic Seeded Demo Records
// ============================================================================

export const DEMO_PROPOSAL_TOKENS = {
  kumamoto: "demo-kumamoto",
  miyazaki: "demo-miyazaki",
} as const;

export const DEMO_PORTAL_TOKENS = {
  kumamoto: "demo-portal-kumamoto",
} as const;

function getTodayYmd(): string {
  return new Date().toISOString().slice(0, 10);
}

function cloneValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function createInitialSeededState(): Phase3StoreState {
  const today = getTodayYmd();
  const nowIso = new Date().toISOString();
  const expiresIso = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

  const companies = new Map<string, CompanyRecord>();
  const sitesByCompany = new Map<string, DispatchSiteRecord[]>();
  const deals = new Map<string, DealRecord>();
  const attendanceRulesByCompany = new Map<string, CompanyAttendanceRule>();
  const portalSessionsByToken = new Map<string, ClientPortalSession>();
  const proposalsByToken = new Map<string, ProposalRoomRecord>();
  const patrolVisitsByCompany = new Map<string, PatrolVisitRecord[]>();
  const filingsByCompany = new Map<string, VisaFilingDeadlineRecord[]>();

  // --------------------------------------------------------------------------
  // Demo 1: Kumamoto Proposal (`demo-kumamoto`)
  // --------------------------------------------------------------------------
  const kumamotoCompany: CompanyRecord = {
    id: "comp_kumamoto_green",
    name: "株式会社くまもとグリーンファーム",
    name_kana: "カブシキガイシャクマモトグリーンファーム",
    corporate_number: "5330001012345",
    representative: "肥後 健一",
    address: "熊本県八代市鏡町上鏡123-4",
    phone: "0965-52-1122",
    email: "kenichi@kumamoto-green.example.jp",
    freee_partner_id: 4012088,
    contract_type: "dispatch",
    hourly_rate: 1200,
    billing_rate: 1890,
    payment_terms: "月末締め翌月末払い",
    crop_types: ["施設園芸", "トマト"],
    region: "熊本県",
    portal_completed: false,
    status: "active",
  };
  companies.set(kumamotoCompany.id, kumamotoCompany);

  const kumamotoDeal: DealRecord = {
    id: "deal_kumamoto_01",
    company_id: kumamotoCompany.id,
    title: "熊本・八代 施設トマト特定技能派遣（4名）",
    stage: "proposal",
    assigned_sales: "クレモ",
    requested_count: 4,
    expected_revenue: 1890 * STANDARD_MONTHLY_BILLABLE_HOURS * 4,
    portal_session_id: null,
    portal_progress: 0,
    notes: "冬春トマト収穫期に向けた4名体制。ロンボクLPK育成＋社内リレー提案。",
    activities: [
      {
        date: addCalendarDays(today, -5),
        type: "hearing",
        content: "八代市の施設トマト50a増設に伴う4名受入ヒアリング実施。",
      },
      {
        date: addCalendarDays(today, -2),
        type: "proposal_sent",
        content: "B2Bライブ提案ルーム（demo-kumamoto）を発行・送付。",
      },
    ],
  };
  deals.set(kumamotoDeal.id, kumamotoDeal);

  const kumamotoProposal: ProposalRoomRecord = {
    token: DEMO_PROPOSAL_TOKENS.kumamoto,
    deal_id: kumamotoDeal.id,
    company_id: kumamotoCompany.id,
    prefecture: "熊本県",
    municipality: "八代市",
    crop_types: ["施設園芸", "トマト"],
    requested_count: 4,
    hourly_rate_yen: 1200,
    billing_rate_yen: 1890,
    target_net_margin_rate: 0.18,
    expected_annual_standby_days: 12,
    target_start_date: "2027-09-01",
    recommended_track: "lombok_lpk",
    status: "open",
    accepted_at: null,
    accepted_by: null,
    portal_token: null,
  };
  proposalsByToken.set(kumamotoProposal.token, kumamotoProposal);

  sitesByCompany.set(kumamotoCompany.id, [
    {
      id: "site_kumamoto_01",
      company_id: kumamotoCompany.id,
      site_name: "八代第1トマトガラスハウス",
      address: "熊本県八代市鏡町上鏡123-4",
      supervisor_name: "肥後 健一",
      supervisor_contact: "0965-52-1122",
      complaint_handler_name: "肥後 美咲",
      work_description: "施設トマトの誘引・摘葉・収穫・選果梱包作業全般",
      working_hours: { start: "08:00", end: "17:00", break_minutes: 60 },
      working_days: "月〜金（農繁期は土曜シフト交代制・週休2日相当）",
      overtime_expected_hours: 15,
    },
  ]);

  attendanceRulesByCompany.set(kumamotoCompany.id, {
    id: "rule_kumamoto_01",
    company_id: kumamotoCompany.id,
    method: "timecard",
    method_details: "AMANO タイムレコーダー + 毎月末LINE写真送付",
    standard_start: "08:00",
    standard_end: "17:00",
    standard_break: 60,
    standard_days_per_week: 5,
    overtime_calculation: "1日8時間超",
    night_premium_start: "22:00",
    night_premium_end: "05:00",
    report_method: "月末タイムカード写真 + Excel集計表メール送付",
    report_deadline: "翌月第2営業日 17:00",
  });

  // --------------------------------------------------------------------------
  // Demo 2: Miyazaki Proposal (`demo-miyazaki`)
  // --------------------------------------------------------------------------
  const miyazakiCompany: CompanyRecord = {
    id: "comp_miyazaki_sunshine",
    name: "みやざきサンシャイン農園株式会社",
    name_kana: "ミヤザキサンシャインノウエンカブシキガイシャ",
    corporate_number: "9350001024681",
    representative: "日向 陽子",
    address: "宮崎県西都市大字妻456-7",
    phone: "0983-43-2233",
    email: "yoko@miyazaki-sunshine.example.jp",
    freee_partner_id: 4012095,
    contract_type: "dispatch",
    hourly_rate: 1180,
    billing_rate: 1860,
    payment_terms: "月末締め翌月末払い",
    crop_types: ["ピーマン", "露地野菜"],
    region: "宮崎県",
    portal_completed: false,
    status: "active",
  };
  companies.set(miyazakiCompany.id, miyazakiCompany);

  const miyazakiDeal: DealRecord = {
    id: "deal_miyazaki_01",
    company_id: miyazakiCompany.id,
    title: "宮崎・西都 冬ピーマン季節リレー派遣（6名）",
    stage: "negotiation",
    assigned_sales: "吉原",
    requested_count: 6,
    expected_revenue: 1860 * STANDARD_MONTHLY_BILLABLE_HOURS * 6,
    portal_session_id: null,
    portal_progress: 0,
    notes: "冬春ピーマン6名。5月終了後は茨城レタスへ季節リレー接続予定。",
    activities: [
      {
        date: addCalendarDays(today, -7),
        type: "hearing",
        content: "西都市ピーマン部会向け季節リレー派遣の条件協議を実施。",
      },
      {
        date: addCalendarDays(today, -1),
        type: "negotiation",
        content: "時給1,180円（令和8年度宮崎最賃1,085円+95円）にて単価合意直前。",
      },
    ],
  };
  deals.set(miyazakiDeal.id, miyazakiDeal);

  const miyazakiProposal: ProposalRoomRecord = {
    token: DEMO_PROPOSAL_TOKENS.miyazaki,
    deal_id: miyazakiDeal.id,
    company_id: miyazakiCompany.id,
    prefecture: "宮崎県",
    municipality: "西都市",
    crop_types: ["ピーマン", "露地野菜"],
    requested_count: 6,
    hourly_rate_yen: 1180,
    billing_rate_yen: 1860,
    target_net_margin_rate: 0.18,
    expected_annual_standby_days: 10,
    target_start_date: "2027-10-01",
    recommended_track: "domestic_transfer",
    status: "open",
    accepted_at: null,
    accepted_by: null,
    portal_token: null,
  };
  proposalsByToken.set(miyazakiProposal.token, miyazakiProposal);

  sitesByCompany.set(miyazakiCompany.id, [
    {
      id: "site_miyazaki_01",
      company_id: miyazakiCompany.id,
      site_name: "西都サンシャイン第3圃場",
      address: "宮崎県西都市大字妻456-7",
      supervisor_name: "日向 陽子",
      supervisor_contact: "0983-43-2233",
      complaint_handler_name: "日向 誠司",
      work_description: "ハウスピーマンの定植・収穫・箱詰め出荷作業",
      working_hours: { start: "07:30", end: "16:30", break_minutes: 60 },
      working_days: "週5〜6日（天候・出荷量に応じ調整）",
      overtime_expected_hours: 18,
    },
  ]);

  attendanceRulesByCompany.set(miyazakiCompany.id, {
    id: "rule_miyazaki_01",
    company_id: miyazakiCompany.id,
    method: "app",
    method_details: "ジョブカン勤怠管理（GPS打刻）",
    standard_start: "07:30",
    standard_end: "16:30",
    standard_break: 60,
    standard_days_per_week: 5,
    overtime_calculation: "週40時間超",
    night_premium_start: "22:00",
    night_premium_end: "05:00",
    report_method: "CSV自動出力・月末承認",
    report_deadline: "翌月第1営業日 15:00",
  });

  // --------------------------------------------------------------------------
  // Demo 3: Standalone Onboarding & Active Ops Portal (`demo-portal-kumamoto`)
  // --------------------------------------------------------------------------
  const portalKumamotoCompany: CompanyRecord = {
    id: "comp_portal_kumamoto",
    name: "株式会社くまもとグリーンファーム",
    name_kana: "カブシキガイシャクマモトグリーンファーム",
    corporate_number: "5330001012345",
    representative: "肥後 健一",
    address: "熊本県八代市鏡町上鏡123-4",
    phone: "0965-52-1122",
    email: "kenichi@kumamoto-green.example.jp",
    freee_partner_id: 4012088,
    contract_type: "dispatch",
    hourly_rate: 1200,
    billing_rate: 1890,
    payment_terms: "月末締め翌月末払い",
    crop_types: ["施設園芸", "トマト"],
    region: "熊本県",
    portal_completed: false,
    status: "active",
  };
  companies.set(portalKumamotoCompany.id, portalKumamotoCompany);

  const portalKumamotoDeal: DealRecord = {
    id: "deal_portal_kumamoto",
    company_id: portalKumamotoCompany.id,
    title: "熊本・八代 施設トマト特定技能派遣（4名・導入オンボーディング）",
    stage: "agreement",
    assigned_sales: "クレモ",
    requested_count: 4,
    expected_revenue: 1890 * STANDARD_MONTHLY_BILLABLE_HOURS * 4,
    portal_session_id: "portal_sess_kumamoto_demo",
    portal_progress: 0,
    notes: "基本条件合意済み。Step 1〜6オンボーディングおよび派遣3点セット整備中。",
    activities: [
      {
        date: addCalendarDays(today, -3),
        type: "agreement",
        content: "基本条件合意完了。導入ポータル（demo-portal-kumamoto）を発行。",
      },
    ],
  };
  deals.set(portalKumamotoDeal.id, portalKumamotoDeal);

  const portalKumamotoSession: ClientPortalSession = {
    id: "portal_sess_kumamoto_demo",
    company_id: portalKumamotoCompany.id,
    deal_id: portalKumamotoDeal.id,
    token: DEMO_PORTAL_TOKENS.kumamoto,
    contact_email: "kenichi@kumamoto-green.example.jp",
    contact_name: "肥後 健一",
    step1_completed: false,
    step2_completed: false,
    step3_completed: false,
    step4_completed: false,
    step5_completed: false,
    step6_completed: false,
    documents: [
      {
        id: "doc_seed_01",
        category: "agriculture_council",
        fileName: "agri_council_membership_kumamoto.pdf",
        gcsPath:
          "gs://sugukuru-visa-docs/portal_sess_kumamoto_demo/agriculture_council_agri_council_membership_kumamoto.pdf",
        uploadedAt: nowIso,
        status: "verified",
      },
    ],
    explanation_confirmed_at: null,
    explanation_ip_address: null,
    explanation_pdf_gcs: null,
    signed_at: null,
    signer_name: null,
    expires_at: expiresIso,
    last_accessed_at: nowIso,
  };
  portalSessionsByToken.set(portalKumamotoSession.token, portalKumamotoSession);

  sitesByCompany.set(portalKumamotoCompany.id, [
    {
      id: "site_portal_kumamoto_01",
      company_id: portalKumamotoCompany.id,
      site_name: "八代鏡町 第2トマト施設ハウス",
      address: "熊本県八代市鏡町上鏡123-4",
      supervisor_name: "肥後 健一",
      supervisor_contact: "0965-52-1122",
      complaint_handler_name: "肥後 美咲",
      work_description: "施設ミニトマトの収穫・誘引・温度管理補助・パック詰め",
      working_hours: { start: "08:00", end: "17:00", break_minutes: 60 },
      working_days: "月〜金（繁忙期はシフト制で土曜半日稼働あり）",
      overtime_expected_hours: 16,
    },
  ]);

  attendanceRulesByCompany.set(portalKumamotoCompany.id, {
    id: "rule_portal_kumamoto_01",
    company_id: portalKumamotoCompany.id,
    method: "timecard",
    method_details: "AMANO BX2000 タイムカード打刻",
    standard_start: "08:00",
    standard_end: "17:00",
    standard_break: 60,
    standard_days_per_week: 5,
    overtime_calculation: "1日8時間超",
    night_premium_start: "22:00",
    night_premium_end: "05:00",
    report_method: "タイムカード写真送付 + 勤怠集計表（Cybozu照合）",
    report_deadline: "翌月第2営業日 17:00",
  });

  patrolVisitsByCompany.set(portalKumamotoCompany.id, [
    {
      id: "patrol_km_01",
      company_id: portalKumamotoCompany.id,
      visit_date: addCalendarDays(today, -25),
      inspector_name: "ヨファ",
      status: "completed",
      summary: "初回受入前環境確認・安全衛生説明・住居設備チェック完了（指摘事項なし）。",
      next_visit_due: addCalendarDays(today, 5),
    },
  ]);

  filingsByCompany.set(portalKumamotoCompany.id, [
    {
      id: "filing_km_dc_01",
      company_id: portalKumamotoCompany.id,
      case_type: "dispatch_change",
      cohort_label: "熊本施設トマト班 (2名)",
      trigger_date: addCalendarDays(today, -11),
      deadline: addCalendarDays(today, 3),
      step: "PREPARING",
      note: "八代第2ハウスへの季節リレー異動に伴う派遣先変更随時届出（異動開始日から14日以内）。",
    },
    {
      id: "filing_km_rn_01",
      company_id: portalKumamotoCompany.id,
      case_type: "renewal",
      cohort_label: "熊本育苗管理班 (2名)",
      trigger_date: addCalendarDays(today, -20),
      deadline: addCalendarDays(today, 58),
      step: "PENDING",
      note: "在留期間更新許可申請（3ヶ月前〜OSASオンライン申請準備中）。",
    },
    {
      id: "filing_km_zj_01",
      company_id: portalKumamotoCompany.id,
      case_type: "zuiji",
      cohort_label: "熊本選果出荷班 (1名)",
      trigger_date: addCalendarDays(today, -4),
      deadline: null,
      step: "PENDING",
      note: "住居変更に伴う随時届出（提出期限未設定・要14日以内設定）。",
    },
  ]);

  return {
    companies,
    sitesByCompany,
    deals,
    attendanceRulesByCompany,
    portalSessionsByToken,
    proposalsByToken,
    patrolVisitsByCompany,
    filingsByCompany,
  };
}

function getStoreState(): Phase3StoreState {
  if (!globalThis.__sugukuruPhase3Store) {
    globalThis.__sugukuruPhase3Store = createInitialSeededState();
  }
  return globalThis.__sugukuruPhase3Store;
}

/**
 * Resets the process-level Phase 3 Zone 1 demo store to clean initial seeded records.
 */
export function resetDemoStoreForTesting(): void {
  globalThis.__sugukuruPhase3Store = createInitialSeededState();
}

// ============================================================================
// Phase 3 Zone 1 Store Service
// ============================================================================

function computePortalProgress(session: ClientPortalSession): number {
  const flags = [
    session.step1_completed,
    session.step2_completed,
    session.step3_completed,
    session.step4_completed,
    session.step5_completed,
    session.step6_completed,
  ];
  const completedCount = flags.filter(Boolean).length;
  return Math.round((completedCount / 6) * 100);
}

function ensureDefaultSiteAndRule(
  state: Phase3StoreState,
  company: CompanyRecord,
): { sites: DispatchSiteRecord[]; rule: CompanyAttendanceRule } {
  let sites = state.sitesByCompany.get(company.id);
  if (!sites || sites.length === 0) {
    sites = [
      {
        id: `site_${randomUUID().slice(0, 8)}`,
        company_id: company.id,
        site_name: `${company.name} 本社農場`,
        address: company.address,
        supervisor_name: company.representative,
        supervisor_contact: company.phone,
        complaint_handler_name: "",
        work_description: `${company.crop_types.join("・") || "農作業"}の生産・収穫・出荷補助`,
        working_hours: { start: "08:00", end: "17:00", break_minutes: 60 },
        working_days: "月〜金（農繁期シフト制）",
        overtime_expected_hours: 15,
      },
    ];
    state.sitesByCompany.set(company.id, sites);
  }

  let rule = state.attendanceRulesByCompany.get(company.id);
  if (!rule) {
    rule = {
      id: `rule_${randomUUID().slice(0, 8)}`,
      company_id: company.id,
      method: "timecard",
      method_details: "タイムカード打刻",
      standard_start: "08:00",
      standard_end: "17:00",
      standard_break: 60,
      standard_days_per_week: 5,
      overtime_calculation: "1日8時間超",
      night_premium_start: "22:00",
      night_premium_end: "05:00",
      report_method: "月末タイムカード写真送付",
      report_deadline: "翌月第2営業日 17:00",
    };
    state.attendanceRulesByCompany.set(company.id, rule);
  }

  return { sites, rule };
}

function buildPortalBundleFromState(
  state: Phase3StoreState,
  session: ClientPortalSession,
  simulationOverrides?: {
    reportedMonthlyHoursPerPerson?: number;
    sampleWeeklyShiftHours?: number[];
  },
): PortalBundle {
  const company = state.companies.get(session.company_id);
  const deal = state.deals.get(session.deal_id);
  if (!company || !deal) {
    throw new Phase3NotFoundError("ポータルに紐づく取引先または商談データが見つかりません。");
  }

  const { sites, rule } = ensureDefaultSiteAndRule(state, company);
  const patrolVisits = state.patrolVisitsByCompany.get(company.id) ?? [];
  const filings = state.filingsByCompany.get(company.id) ?? [];

  const threeDocsPreview = buildDispatchThreeDocsPreview({
    company,
    site: sites[0],
    rule,
    deal,
  });

  const overtimeSimulation = simulateMonthlyOvertimeAndBilling({
    billingRateYen: company.billing_rate,
    hourlyRateYen: company.hourly_rate,
    headcount: deal.requested_count,
    attendanceRule: rule,
    reportedMonthlyHoursPerPerson: simulationOverrides?.reportedMonthlyHoursPerPerson,
    sampleWeeklyShiftHours: simulationOverrides?.sampleWeeklyShiftHours,
  });

  const complianceCalendar = evaluateComplianceCalendar({
    patrolVisits,
    filings,
  });

  return {
    session: cloneValue(session),
    company: cloneValue(company),
    deal: cloneValue(deal),
    sites: cloneValue(sites),
    attendanceRule: cloneValue(rule),
    patrolVisits: cloneValue(patrolVisits),
    filings: cloneValue(filings),
    threeDocsPreview,
    overtimeSimulation,
    complianceCalendar,
    persistenceMode: getPersistenceMode(),
  };
}

export class Phase3Zone1Store {
  /**
   * Loads a B2B proposal bundle by token, or `null` if not found.
   */
  async getProposalBundle(token: string): Promise<ProposalBundle | null> {
    const state = getStoreState();
    const proposal = state.proposalsByToken.get(token.trim());
    if (!proposal) return null;

    const company = state.companies.get(proposal.company_id);
    const deal = state.deals.get(proposal.deal_id);
    if (!company || !deal) return null;

    const minWage2026Yen = getPrefectureMinWage2026(proposal.prefecture) ?? 1085;
    const minWageEvaluation = evaluateMinWageCompliance(
      proposal.hourly_rate_yen,
      minWage2026Yen,
    );

    return {
      proposal: cloneValue(proposal),
      company: cloneValue(company),
      deal: cloneValue(deal),
      minWage2026Yen,
      minWageEvaluation,
      persistenceMode: getPersistenceMode(),
    };
  }

  /**
   * Updates live terms on a proposal room and syncs `companies` + `deals.expected_revenue`.
   */
  async updateProposalTerms(
    token: string,
    rawPatch: ProposalTermsPatch,
  ): Promise<ProposalBundle> {
    const state = getStoreState();
    const proposal = state.proposalsByToken.get(token.trim());
    if (!proposal) {
      throw new Phase3NotFoundError(`提案ルーム「${token}」が見つかりません。`);
    }

    const parsed = ProposalTermsPatchSchema.safeParse(rawPatch);
    if (!parsed.success) {
      throw new Phase3ValidationError(
        parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
      );
    }
    const patch = parsed.data;

    const company = state.companies.get(proposal.company_id);
    const deal = state.deals.get(proposal.deal_id);
    if (!company || !deal) {
      throw new Phase3NotFoundError("提案に紐づく取引先または商談が見つかりません。");
    }

    if (patch.requestedCount !== undefined) {
      proposal.requested_count = patch.requestedCount;
      deal.requested_count = patch.requestedCount;
    }
    if (patch.hourlyRateYen !== undefined) {
      proposal.hourly_rate_yen = Math.round(patch.hourlyRateYen);
      company.hourly_rate = proposal.hourly_rate_yen;
    }
    if (patch.expectedAnnualStandbyDays !== undefined) {
      proposal.expected_annual_standby_days = Math.round(patch.expectedAnnualStandbyDays);
    }
    if (patch.targetNetMarginRate !== undefined) {
      proposal.target_net_margin_rate = patch.targetNetMarginRate;
    }
    if (patch.targetStartDate !== undefined) {
      proposal.target_start_date = patch.targetStartDate;
    }
    if (patch.cropTypes !== undefined) {
      proposal.crop_types = [...patch.cropTypes];
      company.crop_types = [...patch.cropTypes];
    }
    if (patch.recommendedTrack !== undefined) {
      proposal.recommended_track = patch.recommendedTrack;
    }

    if (patch.billingRateYen !== undefined) {
      proposal.billing_rate_yen = Math.round(patch.billingRateYen);
    } else if (
      patch.hourlyRateYen !== undefined ||
      patch.targetNetMarginRate !== undefined ||
      patch.expectedAnnualStandbyDays !== undefined
    ) {
      proposal.billing_rate_yen = solveRecommendedBillingRateYen({
        hourlyRateYen: proposal.hourly_rate_yen,
        targetNetMarginRate: proposal.target_net_margin_rate,
        expectedAnnualStandbyDays: proposal.expected_annual_standby_days,
      });
    }

    company.billing_rate = proposal.billing_rate_yen;
    deal.expected_revenue = Math.round(
      proposal.billing_rate_yen * STANDARD_MONTHLY_BILLABLE_HOURS * proposal.requested_count,
    );

    if (getPersistenceMode() === "supabase") {
      await Promise.all([
        syncSupabaseTable("companies", company as unknown as Record<string, unknown>),
        syncSupabaseTable("deals", deal as unknown as Record<string, unknown>),
      ]);
    }

    const updated = await this.getProposalBundle(token);
    if (!updated) {
      throw new Phase3NotFoundError(`提案ルーム「${token}」が見つかりません。`);
    }
    return updated;
  }

  /**
   * Accepts proposal terms:
   * - Enforces hard FY2026 regional minimum wage check (`MinWageViolationError` -> 422).
   * - Transitions `deals.stage` -> `"agreement"`.
   * - Auto-creates `client_portal_sessions` and returns the new `portalToken`.
   */
  async acceptProposalTerms(
    token: string,
    params: {
      acceptedBy: string;
      minWage2026Yen?: number;
      contactEmail?: string;
    },
  ): Promise<AcceptProposalResult> {
    const state = getStoreState();
    const proposal = state.proposalsByToken.get(token.trim());
    if (!proposal) {
      throw new Phase3NotFoundError(`提案ルーム「${token}」が見つかりません。`);
    }

    const acceptedBy = params.acceptedBy?.trim() ?? "";
    if (!acceptedBy) {
      throw new Phase3ValidationError("合意担当者名（acceptedBy）は必須です。");
    }

    const company = state.companies.get(proposal.company_id);
    const deal = state.deals.get(proposal.deal_id);
    if (!company || !deal) {
      throw new Phase3NotFoundError("提案に紐づく取引先または商談が見つかりません。");
    }

    const authoritativeMinWage = getPrefectureMinWage2026(proposal.prefecture) ?? 0;
    const effectiveMinWage = Math.max(params.minWage2026Yen ?? 0, authoritativeMinWage);

    // HARD STATUTORY BLOCK: FY2026 Regional Minimum Wage Violation
    if (proposal.hourly_rate_yen < effectiveMinWage) {
      throw new MinWageViolationError({
        prefecture: proposal.prefecture,
        hourlyRateYen: proposal.hourly_rate_yen,
        minWage2026Yen: effectiveMinWage,
      });
    }

    const acceptedAt = new Date().toISOString();
    proposal.status = "accepted";
    proposal.accepted_at = acceptedAt;
    proposal.accepted_by = acceptedBy;

    deal.stage = "agreement";
    deal.activities.push({
      date: acceptedAt.slice(0, 10),
      type: "agreement",
      content: `${acceptedBy}様よりB2Bライブ提案条件（${proposal.requested_count}名・時給${proposal.hourly_rate_yen}円・請求単価${proposal.billing_rate_yen}円）の基本合意を受領。`,
    });

    // Reuse existing portal session if already issued, otherwise create a fresh one
    let session: ClientPortalSession | undefined;
    if (proposal.portal_token) {
      session = state.portalSessionsByToken.get(proposal.portal_token);
    }

    if (!session) {
      const portalToken = `portal_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
      const sessionId = `portal_sess_${randomUUID().replace(/-/g, "").slice(0, 10)}`;
      const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

      session = {
        id: sessionId,
        company_id: company.id,
        deal_id: deal.id,
        token: portalToken,
        contact_email: params.contactEmail?.trim() || company.email,
        contact_name: acceptedBy,
        step1_completed: false,
        step2_completed: false,
        step3_completed: false,
        step4_completed: false,
        step5_completed: false,
        step6_completed: false,
        documents: [],
        explanation_confirmed_at: null,
        explanation_ip_address: null,
        explanation_pdf_gcs: null,
        signed_at: null,
        signer_name: null,
        expires_at: expiresAt,
        last_accessed_at: acceptedAt,
      };
      state.portalSessionsByToken.set(portalToken, session);
      proposal.portal_token = portalToken;
      deal.portal_session_id = session.id;
      deal.portal_progress = 0;

      // Ensure site, attendance rule, and initial patrol/filing lists exist
      ensureDefaultSiteAndRule(state, company);
      if (!state.patrolVisitsByCompany.has(company.id)) {
        state.patrolVisitsByCompany.set(company.id, [
          {
            id: `patrol_init_${randomUUID().slice(0, 6)}`,
            company_id: company.id,
            visit_date: addCalendarDays(acceptedAt.slice(0, 10), 14),
            inspector_name: "ヨファ",
            status: "scheduled",
            summary: "受入開始前 初回巡回訪問・安全衛生確認予定。",
            next_visit_due: addCalendarDays(acceptedAt.slice(0, 10), 30),
          },
        ]);
      }
      if (!state.filingsByCompany.has(company.id)) {
        state.filingsByCompany.set(company.id, [
          {
            id: `filing_init_${randomUUID().slice(0, 6)}`,
            company_id: company.id,
            case_type:
              proposal.recommended_track === "lombok_lpk" ? "coe" : "change",
            cohort_label: `${proposal.prefecture}${proposal.crop_types[0] ?? "農業"}班 (${proposal.requested_count}名)`,
            trigger_date: acceptedAt.slice(0, 10),
            deadline: addCalendarDays(proposal.target_start_date, -30),
            step: "PREPARING",
            note: "基本合意に伴う受入入管申請準備。",
          },
        ]);
      }
    }

    if (getPersistenceMode() === "supabase") {
      await Promise.all([
        syncSupabaseTable("deals", deal as unknown as Record<string, unknown>),
        syncSupabaseTable(
          "client_portal_sessions",
          session as unknown as Record<string, unknown>,
        ),
      ]);
    }

    return {
      proposal: cloneValue(proposal),
      company: cloneValue(company),
      deal: cloneValue(deal),
      session: cloneValue(session),
      portalToken: session.token,
      portalUrl: `/portal/${session.token}`,
      acceptedAt,
      persistenceMode: getPersistenceMode(),
    };
  }

  /**
   * Loads the full onboarding & active operations portal bundle by token, or `null` if unknown/expired.
   */
  async getPortalBundle(token: string): Promise<PortalBundle | null> {
    const state = getStoreState();
    const session = state.portalSessionsByToken.get(token.trim());
    if (!session) return null;

    if (new Date(session.expires_at).getTime() < Date.now()) {
      return null;
    }

    session.last_accessed_at = new Date().toISOString();
    return buildPortalBundleFromState(state, session);
  }

  /**
   * Updates onboarding Step 1–6 on a client portal session:
   * - Updates `step1_completed`..`step6_completed`
   * - Recalculates `deals.portal_progress = Math.round(completedCount / 6 * 100)`
   * - Stamps `explanation_confirmed_at` + `explanation_ip_address` on Step 4
   * - Advances `deals.stage` -> `"preparation"` & `company.portal_completed = true` on Step 6
   */
  async updatePortalStep(
    token: string,
    step: PortalStepNumber,
    payload: Record<string, unknown>,
    clientIp = "127.0.0.1",
  ): Promise<PortalBundle> {
    const state = getStoreState();
    const session = state.portalSessionsByToken.get(token.trim());
    if (!session) {
      throw new Phase3NotFoundError(`ポータルセッション「${token}」が見つかりません。`);
    }
    if (new Date(session.expires_at).getTime() < Date.now()) {
      throw new Phase3NotFoundError("ポータルセッションの有効期限が切れています。");
    }

    const company = state.companies.get(session.company_id);
    const deal = state.deals.get(session.deal_id);
    if (!company || !deal) {
      throw new Phase3NotFoundError("ポータルに紐づく取引先または商談が見つかりません。");
    }

    const { sites, rule } = ensureDefaultSiteAndRule(state, company);
    const nowIso = new Date().toISOString();
    session.last_accessed_at = nowIso;

    let simulationOverrides:
      | { reportedMonthlyHoursPerPerson?: number; sampleWeeklyShiftHours?: number[] }
      | undefined;

    switch (step) {
      case 1: {
        // Step 1: 会社基本情報（法人番号13桁チェックデジット必須）
        const corpRaw =
          typeof payload.corporate_number === "string"
            ? payload.corporate_number
            : company.corporate_number;
        const corpCheck = validateCorporateNumber(corpRaw);
        if (!corpCheck.valid) {
          throw new Phase3ValidationError(
            corpCheck.error ?? "法人番号（13桁）の形式またはチェックデジットが不正です。",
          );
        }
        company.corporate_number = corpCheck.normalized;

        if (typeof payload.name === "string" && payload.name.trim()) {
          company.name = payload.name.trim();
        }
        if (typeof payload.name_kana === "string") {
          company.name_kana = payload.name_kana.trim();
        }
        if (typeof payload.representative === "string" && payload.representative.trim()) {
          company.representative = payload.representative.trim();
        }
        if (typeof payload.address === "string" && payload.address.trim()) {
          company.address = payload.address.trim();
        }
        if (typeof payload.phone === "string" && payload.phone.trim()) {
          company.phone = payload.phone.trim();
        }
        if (typeof payload.email === "string" && payload.email.trim()) {
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email.trim())) {
            throw new Phase3ValidationError("有効なメールアドレスを入力してください。");
          }
          company.email = payload.email.trim();
        }
        if (typeof payload.payment_terms === "string" && payload.payment_terms.trim()) {
          company.payment_terms = payload.payment_terms.trim();
        }
        if (typeof payload.contact_name === "string" && payload.contact_name.trim()) {
          session.contact_name = payload.contact_name.trim();
        }
        if (typeof payload.contact_email === "string" && payload.contact_email.trim()) {
          session.contact_email = payload.contact_email.trim();
        }

        if (!company.name || !company.representative || !company.address) {
          throw new Phase3ValidationError("企業名・代表者名・所在地は必須です。");
        }
        session.step1_completed = true;
        break;
      }

      case 2: {
        // Step 2: 派遣先事業所情報（指揮命令者・苦情申出先・業務内容・就業時間）
        const targetSiteId = typeof payload.site_id === "string" ? payload.site_id : undefined;
        const site =
          (targetSiteId ? sites.find((s) => s.id === targetSiteId) : sites[0]) ?? sites[0];

        if (typeof payload.site_name === "string") site.site_name = payload.site_name.trim();
        if (typeof payload.address === "string") site.address = payload.address.trim();
        if (typeof payload.supervisor_name === "string") {
          site.supervisor_name = payload.supervisor_name.trim();
        }
        if (typeof payload.supervisor_contact === "string") {
          site.supervisor_contact = payload.supervisor_contact.trim();
        }
        if (typeof payload.complaint_handler_name === "string") {
          site.complaint_handler_name = payload.complaint_handler_name.trim();
        }
        if (typeof payload.work_description === "string") {
          site.work_description = payload.work_description.trim();
        }
        if (typeof payload.working_days === "string") {
          site.working_days = payload.working_days.trim();
        }
        if (
          typeof payload.overtime_expected_hours === "number" &&
          Number.isFinite(payload.overtime_expected_hours) &&
          payload.overtime_expected_hours >= 0
        ) {
          site.overtime_expected_hours = Math.round(payload.overtime_expected_hours);
        }
        if (
          payload.working_hours &&
          typeof payload.working_hours === "object" &&
          !Array.isArray(payload.working_hours)
        ) {
          const wh = payload.working_hours as Record<string, unknown>;
          if (typeof wh.start === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(wh.start)) {
            site.working_hours.start = wh.start;
          }
          if (typeof wh.end === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(wh.end)) {
            site.working_hours.end = wh.end;
          }
          if (
            typeof wh.break_minutes === "number" &&
            Number.isFinite(wh.break_minutes) &&
            wh.break_minutes >= 0
          ) {
            site.working_hours.break_minutes = Math.round(wh.break_minutes);
          }
        }

        if (
          !site.site_name ||
          !site.supervisor_name ||
          !site.complaint_handler_name ||
          !site.work_description
        ) {
          throw new Phase3ValidationError(
            "事業所名・指揮命令者・苦情申出先・業務内容は労働者派遣法上の必須項目です。",
          );
        }
        session.step2_completed = true;
        break;
      }

      case 3: {
        // Step 3: 必要書類アップロード（gs://sugukuru-visa-docs/{sessionId}/...）
        const incomingList: Array<Record<string, unknown>> = [];
        if (Array.isArray(payload.documents)) {
          for (const item of payload.documents) {
            if (item && typeof item === "object" && !Array.isArray(item)) {
              incomingList.push(item as Record<string, unknown>);
            }
          }
        } else if (
          payload.document &&
          typeof payload.document === "object" &&
          !Array.isArray(payload.document)
        ) {
          incomingList.push(payload.document as Record<string, unknown>);
        } else if (
          typeof payload.category === "string" &&
          typeof payload.fileName === "string"
        ) {
          incomingList.push(payload);
        }

        for (const item of incomingList) {
          const category =
            typeof item.category === "string" && item.category.trim()
              ? item.category.trim()
              : "general";
          const fileName =
            typeof item.fileName === "string" && item.fileName.trim()
              ? item.fileName.trim()
              : "";
          if (!fileName) continue;

          const safeFileName = fileName.replace(/[^A-Za-z0-9._\-\u3040-\u30ff\u4e00-\u9faf]/g, "_");
          const gcsPath =
            typeof item.gcsPath === "string" && item.gcsPath.startsWith("gs://")
              ? item.gcsPath
              : `gs://sugukuru-visa-docs/${session.id}/${category}_${safeFileName}`;

          const docRecord: PortalDocumentRecord = {
            id:
              typeof item.id === "string" && item.id.trim()
                ? item.id.trim()
                : `doc_${randomUUID().slice(0, 8)}`,
            category,
            fileName: safeFileName,
            gcsPath,
            uploadedAt: nowIso,
            status: item.status === "verified" ? "verified" : "uploaded",
          };

          const existingIdx = session.documents.findIndex(
            (d) => d.category === docRecord.category && d.fileName === docRecord.fileName,
          );
          if (existingIdx >= 0) {
            session.documents[existingIdx] = docRecord;
          } else {
            session.documents.push(docRecord);
          }
        }

        if (session.documents.length === 0) {
          throw new Phase3ValidationError(
            "必要書類（事業許可証・労使協定・協議会加入証等）を1件以上アップロードしてください。",
          );
        }

        if (payload.markComplete !== false) {
          session.step3_completed = true;
        }
        break;
      }

      case 4: {
        // Step 4: 重要事項説明確認（労働者派遣法第36条・第23条第5項・第30条の4・協議会加入）
        const confirmedAll = payload.confirmedAll === true;
        const confirmedAllFour =
          payload.confirmedLaw36 === true &&
          payload.confirmedMarginDisclosure === true &&
          payload.confirmedRoshiKyotei === true &&
          payload.confirmedAgriCouncil === true;

        if (!confirmedAll && !confirmedAllFour) {
          throw new Phase3ValidationError(
            "労働者派遣法第36条重要事項説明・マージン率開示・労使協定方式・農業特定技能協議会加入の全項目への確認チェックが必要です。",
          );
        }

        const normalizedIp =
          typeof clientIp === "string" && clientIp.trim()
            ? clientIp.split(",")[0].trim()
            : "127.0.0.1";

        session.explanation_confirmed_at = nowIso;
        session.explanation_ip_address = normalizedIp;
        session.explanation_pdf_gcs =
          typeof payload.explanationPdfGcs === "string" &&
          payload.explanationPdfGcs.startsWith("gs://")
            ? payload.explanationPdfGcs
            : `gs://sugukuru-visa-docs/${session.id}/explanation_art36_${nowIso.slice(0, 10)}.pdf`;
        session.step4_completed = true;
        break;
      }

      case 5: {
        // Step 5: 勤怠管理設定（company_attendance_rules）
        if (typeof payload.method === "string") {
          const parsedMethod = AttendanceMethodSchema.safeParse(payload.method);
          if (!parsedMethod.success) {
            throw new Phase3ValidationError("打刻方式（method）が不正です。");
          }
          rule.method = parsedMethod.data;
        }
        if (typeof payload.method_details === "string") {
          rule.method_details = payload.method_details.trim();
        }
        if (
          typeof payload.standard_start === "string" &&
          /^([01]\d|2[0-3]):[0-5]\d$/.test(payload.standard_start)
        ) {
          rule.standard_start = payload.standard_start;
        }
        if (
          typeof payload.standard_end === "string" &&
          /^([01]\d|2[0-3]):[0-5]\d$/.test(payload.standard_end)
        ) {
          rule.standard_end = payload.standard_end;
        }
        if (
          typeof payload.standard_break === "number" &&
          Number.isFinite(payload.standard_break) &&
          payload.standard_break >= 0
        ) {
          rule.standard_break = Math.round(payload.standard_break);
        }
        if (
          typeof payload.standard_days_per_week === "number" &&
          Number.isFinite(payload.standard_days_per_week) &&
          payload.standard_days_per_week >= 1 &&
          payload.standard_days_per_week <= 7
        ) {
          rule.standard_days_per_week = Math.round(payload.standard_days_per_week);
        }
        if (typeof payload.overtime_calculation === "string") {
          const parsedOt = OvertimeCalculationSchema.safeParse(payload.overtime_calculation);
          if (!parsedOt.success) {
            throw new Phase3ValidationError(
              '残業計算方式は "1日8時間超" または "週40時間超" を選択してください。',
            );
          }
          rule.overtime_calculation = parsedOt.data;
        }
        if (
          typeof payload.night_premium_start === "string" &&
          /^([01]\d|2[0-3]):[0-5]\d$/.test(payload.night_premium_start)
        ) {
          rule.night_premium_start = payload.night_premium_start;
        }
        if (
          typeof payload.night_premium_end === "string" &&
          /^([01]\d|2[0-3]):[0-5]\d$/.test(payload.night_premium_end)
        ) {
          rule.night_premium_end = payload.night_premium_end;
        }
        if (typeof payload.report_method === "string") {
          rule.report_method = payload.report_method.trim();
        }
        if (typeof payload.report_deadline === "string") {
          rule.report_deadline = payload.report_deadline.trim();
        }

        if (
          typeof payload.reportedMonthlyHoursPerPerson === "number" &&
          Number.isFinite(payload.reportedMonthlyHoursPerPerson)
        ) {
          simulationOverrides = {
            ...(simulationOverrides ?? {}),
            reportedMonthlyHoursPerPerson: payload.reportedMonthlyHoursPerPerson,
          };
        }
        if (
          Array.isArray(payload.sampleWeeklyShiftHours) &&
          payload.sampleWeeklyShiftHours.every(
            (n) => typeof n === "number" && Number.isFinite(n),
          )
        ) {
          simulationOverrides = {
            ...(simulationOverrides ?? {}),
            sampleWeeklyShiftHours: payload.sampleWeeklyShiftHours as number[],
          };
        }

        session.step5_completed = true;
        break;
      }

      case 6: {
        // Step 6: 電子署名（基本契約・個別契約締結 -> deals.stage = "preparation"）
        const signerName =
          typeof payload.signerName === "string"
            ? payload.signerName.trim()
            : typeof payload.signer_name === "string"
              ? payload.signer_name.trim()
              : "";
        const agreed =
          payload.agreedToContracts === true || payload.agreed === true;

        if (!signerName || !agreed) {
          throw new Phase3ValidationError(
            "電子署名には署名者氏名および基本契約・個別契約への同意が必要です。",
          );
        }

        session.signed_at = nowIso;
        session.signer_name = signerName;
        session.step6_completed = true;
        company.portal_completed = true;

        if (
          deal.stage === "lead" ||
          deal.stage === "proposal" ||
          deal.stage === "negotiation" ||
          deal.stage === "agreement"
        ) {
          deal.stage = "preparation";
        }
        deal.activities.push({
          date: nowIso.slice(0, 10),
          type: "portal_signed",
          content: `${signerName}様による電子署名完了。配属準備ステージ（preparation）へ移行。`,
        });
        break;
      }
    }

    // Recalculate deals.portal_progress (0..100)
    deal.portal_progress = computePortalProgress(session);

    if (getPersistenceMode() === "supabase") {
      await Promise.all([
        syncSupabaseTable("companies", company as unknown as Record<string, unknown>),
        syncSupabaseTable("deals", deal as unknown as Record<string, unknown>),
        syncSupabaseTable(
          "client_portal_sessions",
          session as unknown as Record<string, unknown>,
        ),
        syncSupabaseTable("dispatch_sites", sites[0] as unknown as Record<string, unknown>),
        syncSupabaseTable(
          "company_attendance_rules",
          rule as unknown as Record<string, unknown>,
        ),
      ]);
    }

    return buildPortalBundleFromState(state, session, simulationOverrides);
  }

  /**
   * Logs a monthly mandatory patrol visit (`月1回巡回訪問`) on the company associated with `token`.
   */
  async addPatrolVisit(
    token: string,
    rawVisit: PatrolVisitInput,
  ): Promise<PortalBundle> {
    const state = getStoreState();
    const session = state.portalSessionsByToken.get(token.trim());
    if (!session) {
      throw new Phase3NotFoundError(`ポータルセッション「${token}」が見つかりません。`);
    }

    const parsed = PatrolVisitInputSchema.safeParse(rawVisit);
    if (!parsed.success) {
      throw new Phase3ValidationError(
        parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
      );
    }

    const visitData = parsed.data;
    const record: PatrolVisitRecord = {
      id: `patrol_${randomUUID().slice(0, 8)}`,
      company_id: session.company_id,
      visit_date: visitData.visit_date,
      inspector_name: visitData.inspector_name,
      status: visitData.status ?? "completed",
      summary: visitData.summary,
      next_visit_due:
        visitData.next_visit_due ?? addCalendarDays(visitData.visit_date, 30),
    };

    const existing = state.patrolVisitsByCompany.get(session.company_id) ?? [];
    existing.unshift(record);
    state.patrolVisitsByCompany.set(session.company_id, existing);

    return buildPortalBundleFromState(state, session);
  }

  /**
   * Advances or updates the step of a visa filing (`dispatch_change`, `zuiji`, `renewal`, etc.).
   */
  async updateFilingStep(
    token: string,
    filingId: string,
    step: VisaCaseStep,
    note?: string,
  ): Promise<PortalBundle> {
    const state = getStoreState();
    const session = state.portalSessionsByToken.get(token.trim());
    if (!session) {
      throw new Phase3NotFoundError(`ポータルセッション「${token}」が見つかりません。`);
    }

    const parsedStep = VisaCaseStepSchema.safeParse(step);
    if (!parsedStep.success) {
      throw new Phase3ValidationError(`不正なビザ申請ステップです: ${String(step)}`);
    }

    const filings = state.filingsByCompany.get(session.company_id) ?? [];
    const target = filings.find((f) => f.id === filingId);
    if (!target) {
      throw new Phase3NotFoundError(`届出・ビザ案件「${filingId}」が見つかりません。`);
    }

    target.step = parsedStep.data;
    if (typeof note === "string" && note.trim()) {
      target.note = note.trim();
    }

    if (getPersistenceMode() === "supabase") {
      await syncSupabaseTable("visa_cases", target as unknown as Record<string, unknown>);
    }

    return buildPortalBundleFromState(state, session);
  }
}

const singletonStore = new Phase3Zone1Store();

/**
 * Returns the process-level Phase 3 Zone 1 Store singleton.
 */
export function getPhase3Store(): Phase3Zone1Store {
  return singletonStore;
}
