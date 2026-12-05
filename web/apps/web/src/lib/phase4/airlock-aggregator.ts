/**
 * Phase 4 Strict Zero-PII Aggregation Airlock Engine
 * (`src/lib/phase4/airlock-aggregator.ts`).
 *
 * Security Boundary (Zone 1 Internal Ops SSOT -> Zone 2 Zero-PII MCP):
 * 1. Builds a runtime denylist (`zone1PiiTokens`) containing EVERY Zone 1 staff
 *    `full_name` (and individual name parts), `residence_card_number`,
 *    `passport_number`, and `company_name`.
 * 2. Validates EVERY outbound Zone 2 MCP argument payload through BOTH:
 *    - `containsPiiInValue(payload)` from `@sugukuru/workforce-a2ui-core`
 *      (NFKC, zero-width char stripping, Unicode dashes, numeric/bigint PII,
 *       MyNumber, Indonesian NIK, passport, residence card, phone, email)
 *    - Recursive case-insensitive NFKC substring check against `zone1PiiTokens`.
 * 3. Throws `ZeroPiiAirlockBreachError` (`httpStatus = 400`) on ANY violation
 *    before the payload can ever reach MCP `:8081` or the embedded engine.
 * 4. Records an immutable SHA-256 `AirlockAuditEntry` receipt in a bounded
 *    ring buffer (`MAX_AUDIT_ENTRIES = 100`).
 */

import { createHash, randomUUID } from "node:crypto";
import { containsPiiInValue, type PiiPatternName } from "@sugukuru/workforce-a2ui-core";
import {
  type AirlockAuditEntry,
  type AirlockRedTeamProbe,
  type AirlockSelfTestReport,
  type AirlockTargetTool,
  EFFECTIVE_STANDBY_COMPANY_SENTINEL,
  type OpsRole,
} from "./types";
import {
  addCalendarDaysYmd,
  detectEffectiveStandby,
  getNowJstTimestamp,
  getTodayJstYmd,
  type Zone1OpsStoreState,
} from "./zone1-ops-store";

export const MAX_AUDIT_ENTRIES = 100;

export class ZeroPiiAirlockBreachError extends Error {
  readonly code = "ZERO_PII_AIRLOCK_BREACH" as const;
  readonly httpStatus = 400 as const;
  readonly reason: string;
  readonly pattern?: PiiPatternName;
  readonly denylistMatches: number;

  constructor(params: {
    reason: string;
    pattern?: PiiPatternName;
    denylistMatches?: number;
  }) {
    super(`Zero-PII Airlock blocked outbound Zone 2 payload: ${params.reason}`);
    this.name = "ZeroPiiAirlockBreachError";
    this.reason = params.reason;
    this.pattern = params.pattern;
    this.denylistMatches = params.denylistMatches ?? 0;
  }
}

// ============================================================================
// Bounded Ring Buffer Audit Store (`globalThis.__sugukuruPhase4AirlockAudit`)
// ============================================================================

declare global {
  // eslint-disable-next-line no-var
  var __sugukuruPhase4AirlockAudit: AirlockAuditEntry[] | undefined;
}

function getAuditRingBuffer(): AirlockAuditEntry[] {
  if (!globalThis.__sugukuruPhase4AirlockAudit) {
    globalThis.__sugukuruPhase4AirlockAudit = [];
  }
  return globalThis.__sugukuruPhase4AirlockAudit;
}

export function resetPhase4AirlockAuditForTesting(): void {
  globalThis.__sugukuruPhase4AirlockAudit = [];
}

export function getAirlockAuditLog(limit = MAX_AUDIT_ENTRIES): AirlockAuditEntry[] {
  const buf = getAuditRingBuffer();
  const capped = Math.max(1, Math.min(MAX_AUDIT_ENTRIES, Math.floor(limit)));
  return buf
    .slice(-capped)
    .reverse()
    .map((entry) => ({
      ...entry,
      sanitizedArgs: JSON.parse(JSON.stringify(entry.sanitizedArgs)) as Record<string, unknown>,
    }));
}

function appendAuditEntry(entry: AirlockAuditEntry): void {
  const buf = getAuditRingBuffer();
  buf.push(entry);
  if (buf.length > MAX_AUDIT_ENTRIES) {
    buf.splice(0, buf.length - MAX_AUDIT_ENTRIES);
  }
}

// ============================================================================
// NFKC Normalization & Zone 1 PII Denylist Engine
// ============================================================================

function normalizeForAirlock(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\u200B-\u200D\u2060\u00AD\uFEFF]/g, "")
    .replace(/[\u2010-\u2015\u2212\u30FC]/g, "-")
    .toLowerCase()
    .trim();
}

function registerToken(tokens: Set<string>, raw: string | null | undefined): void {
  if (!raw) return;
  const normalized = normalizeForAirlock(raw);
  if (normalized.length >= 2) {
    tokens.add(normalized);
  }
}

function registerPersonalNameTokens(tokens: Set<string>, fullName: string): void {
  registerToken(tokens, fullName);
  // Split on whitespace, middle-dots, hyphens, and parentheses so partial name leaks are caught
  const parts = fullName
    .normalize("NFKC")
    .split(/[\s・･\-_(),（）]+/)
    .map((p) => normalizeForAirlock(p))
    .filter((p) => p.length >= 2);
  for (const part of parts) {
    tokens.add(part);
  }
}

/**
 * Collects EVERY Zone 1 PII string (all staff full names + name parts, residence
 * card numbers, passport numbers, and client company names) into an NFKC-normalized
 * lowercase denylist.
 */
export function buildZone1PiiDenylist(storeState: Zone1OpsStoreState): Set<string> {
  const tokens = new Set<string>();

  for (const staff of storeState.staff.values()) {
    registerPersonalNameTokens(tokens, staff.full_name);
    registerToken(tokens, staff.residence_card_number);
    registerToken(tokens, staff.passport_number);
    if (staff.current_company.trim() !== EFFECTIVE_STANDBY_COMPANY_SENTINEL) {
      registerToken(tokens, staff.current_company);
    }
  }

  for (const vc of storeState.visaCases.values()) {
    registerPersonalNameTokens(tokens, vc.staff_name);
    if (vc.company_name.trim() !== EFFECTIVE_STANDBY_COMPANY_SENTINEL) {
      registerToken(tokens, vc.company_name);
    }
  }

  for (const deal of storeState.openDeals.values()) {
    if (deal.company_name.trim() !== EFFECTIVE_STANDBY_COMPANY_SENTINEL) {
      registerToken(tokens, deal.company_name);
    }
  }

  return tokens;
}

interface DenylistScanResult {
  matches: number;
  firstMatchPath?: string;
}

function scanValueAgainstDenylist(
  value: unknown,
  denylist: ReadonlySet<string>,
  path = "$",
  visited: WeakSet<object> = new WeakSet(),
  depth = 0,
): DenylistScanResult {
  if (depth > 16) {
    return { matches: 1, firstMatchPath: `${path} (max_depth_exceeded)` };
  }

  if (typeof value === "string") {
    const normalized = normalizeForAirlock(value);
    if (!normalized) return { matches: 0 };
    let matches = 0;
    for (const token of denylist) {
      if (normalized.includes(token)) {
        matches += 1;
      }
    }
    return matches > 0 ? { matches, firstMatchPath: path } : { matches: 0 };
  }

  if (value === null || typeof value !== "object") {
    return { matches: 0 };
  }

  if (visited.has(value)) {
    return { matches: 0 };
  }
  visited.add(value);

  if (Array.isArray(value)) {
    let total = 0;
    let firstPath: string | undefined;
    for (let i = 0; i < value.length; i++) {
      const res = scanValueAgainstDenylist(value[i], denylist, `${path}[${i}]`, visited, depth + 1);
      if (res.matches > 0) {
        total += res.matches;
        if (!firstPath) firstPath = res.firstMatchPath;
      }
    }
    return { matches: total, firstMatchPath: firstPath };
  }

  let total = 0;
  let firstPath: string | undefined;
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const keyRes = scanValueAgainstDenylist(key, denylist, `${path}.<key:${key}>`, visited, depth + 1);
    if (keyRes.matches > 0) {
      total += keyRes.matches;
      if (!firstPath) firstPath = keyRes.firstMatchPath;
    }
    const valRes = scanValueAgainstDenylist(entry, denylist, `${path}.${key}`, visited, depth + 1);
    if (valRes.matches > 0) {
      total += valRes.matches;
      if (!firstPath) firstPath = valRes.firstMatchPath;
    }
  }
  return { matches: total, firstMatchPath: firstPath };
}

/**
 * Dual-layer Airlock verification gate:
 * 1. `@sugukuru/workforce-a2ui-core` `containsPiiInValue(payload)`
 * 2. NFKC case-insensitive Zone 1 PII denylist substring scan
 *
 * Throws `ZeroPiiAirlockBreachError` (`httpStatus = 400`) on ANY match.
 */
export function assertZone2PayloadClean(
  payload: unknown,
  zone1PiiTokens: ReadonlySet<string>,
  contextLabel = "Zone 2 MCP payload",
): { piiScanPassed: true; zone1DenylistMatches: 0 } {
  const coreCheck = containsPiiInValue(payload);
  const denylistCheck = scanValueAgainstDenylist(payload, zone1PiiTokens);

  if (coreCheck.detected || denylistCheck.matches > 0) {
    const reasons: string[] = [];
    if (coreCheck.detected) {
      reasons.push(coreCheck.reason ?? `Core PII pattern detected (${coreCheck.pattern ?? "unknown"})`);
    }
    if (denylistCheck.matches > 0) {
      reasons.push(
        `Zone 1 PII denylist matched ${denylistCheck.matches} token(s) at ${denylistCheck.firstMatchPath ?? "$"}`,
      );
    }
    throw new ZeroPiiAirlockBreachError({
      reason: `${contextLabel}: ${reasons.join(" + ")}`,
      pattern: coreCheck.pattern,
      denylistMatches: denylistCheck.matches,
    });
  }

  return { piiScanPassed: true, zone1DenylistMatches: 0 };
}

// ============================================================================
// Zone 2 MCP Payload Builders (4 Phase 4 Cockpit Tools)
// ============================================================================

export interface AirlockBuildResult<
  TArgs extends Record<string, unknown> = Record<string, unknown>,
> {
  toolName: AirlockTargetTool;
  arguments: TArgs;
  auditReceipt: AirlockAuditEntry;
}

function finalizeAirlockPayload<TArgs extends Record<string, unknown>>(params: {
  storeState: Zone1OpsStoreState;
  toolName: AirlockTargetTool;
  args: TArgs;
  operatorRole: OpsRole;
  zone1RecordsScanned: number;
  piiFieldsStrippedCount: number;
}): AirlockBuildResult<TArgs> {
  const denylist = buildZone1PiiDenylist(params.storeState);
  assertZone2PayloadClean(params.args, denylist, params.toolName);

  const canonicalJson = JSON.stringify(params.args);
  const payloadSha256 = createHash("sha256").update(canonicalJson, "utf8").digest("hex");

  const auditReceipt: AirlockAuditEntry = {
    auditId: `airlock_${randomUUID().slice(0, 12)}`,
    timestampJst: getNowJstTimestamp(),
    operatorRole: params.operatorRole,
    targetTool: params.toolName,
    zone1RecordsScanned: params.zone1RecordsScanned,
    piiFieldsStrippedCount: params.piiFieldsStrippedCount,
    piiScanPassed: true,
    zone1DenylistMatches: 0,
    payloadSha256,
    sanitizedArgs: JSON.parse(canonicalJson) as Record<string, unknown>,
  };

  appendAuditEntry(auditReceipt);

  return {
    toolName: params.toolName,
    arguments: params.args,
    auditReceipt,
  };
}

function toYearMonth(ymd: string | null | undefined, fallbackYmd: string): string {
  const src = ymd && /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? ymd : fallbackYmd;
  return src.slice(0, 7);
}

// --- 1. `intel_optimize_dispatch_relay` ---

export interface AggregateRelayOptions {
  operatorRole?: OpsRole;
  dailyHousingSupportFixedYen?: number;
  todayJst?: string;
}

export interface Zone2RelayArgs extends Record<string, unknown> {
  standbyHeadcount: number;
  activeSiteCohorts: Array<{
    siteKey: string;
    prefecture: string;
    municipality?: string;
    cropTypes: string[];
    staffCount: number;
    contractEndMonth: string;
  }>;
  openDealDemands: Array<{
    dealKey: string;
    prefecture: string;
    municipality?: string;
    cropTypes: string[];
    requestedCount: number;
    startMonth: string;
    endMonth: string;
  }>;
  avgHourlyRateYen: number;
  dailyHousingSupportFixedYen: number;
}

export function aggregateZeroStandbyRelayPayload(
  storeState: Zone1OpsStoreState,
  opts?: AggregateRelayOptions,
): AirlockBuildResult<Zone2RelayArgs> {
  const todayJst = opts?.todayJst ?? getTodayJstYmd();
  const staffList = [...storeState.staff.values()];
  const dealsList = [...storeState.openDeals.values()];
  const standbySummary = detectEffectiveStandby(staffList);

  const standbyIds = new Set(standbySummary.items.map((item) => item.staff.id));
  const activeAssigned = staffList.filter(
    (s) => s.current_status === "稼働中" && !standbyIds.has(s.id),
  );

  // Group active assigned cohorts anonymously by (prefecture, municipality, cropTypes, endMonth)
  const cohortMap = new Map<
    string,
    {
      prefecture: string;
      municipality: string;
      cropTypes: string[];
      staffCount: number;
      contractEndMonth: string;
    }
  >();

  for (const s of activeAssigned) {
    const endMonth = toYearMonth(s.assignment_end_date, addCalendarDaysYmd(todayJst, 90));
    const cropsSorted = [...s.crop_types].sort();
    const key = `${s.prefecture}|${s.municipality}|${cropsSorted.join(",")}|${endMonth}`;
    const existing = cohortMap.get(key);
    if (existing) {
      existing.staffCount += 1;
    } else {
      cohortMap.set(key, {
        prefecture: s.prefecture,
        municipality: s.municipality,
        cropTypes: cropsSorted,
        staffCount: 1,
        contractEndMonth: endMonth,
      });
    }
  }

  const activeSiteCohorts = [...cohortMap.values()].map((c, idx) => ({
    siteKey: `cohort_${String(idx + 1).padStart(2, "0")}`,
    prefecture: c.prefecture,
    municipality: c.municipality,
    cropTypes: c.cropTypes,
    staffCount: c.staffCount,
    contractEndMonth: c.contractEndMonth,
  }));

  const openDealDemands = dealsList.map((d, idx) => {
    const startMonth = toYearMonth(d.target_start_date, addCalendarDaysYmd(todayJst, 45));
    const endYmd = addCalendarDaysYmd(d.target_start_date, 180);
    const endMonth = toYearMonth(endYmd, endYmd);
    return {
      dealKey: `demand_${String(idx + 1).padStart(2, "0")}`,
      prefecture: d.prefecture,
      municipality: d.municipality,
      cropTypes: [...d.crop_types],
      requestedCount: Math.max(1, Math.round(d.requested_count)),
      startMonth,
      endMonth,
    };
  });

  const avgHourlyRateYen =
    staffList.length > 0
      ? Math.round(
          staffList.reduce((sum, s) => sum + s.hourly_rate_yen, 0) / staffList.length,
        )
      : 1200;

  const args: Zone2RelayArgs = {
    standbyHeadcount: standbySummary.totalStandbyCount,
    activeSiteCohorts,
    openDealDemands,
    avgHourlyRateYen,
    dailyHousingSupportFixedYen: Math.max(
      0,
      Math.round(opts?.dailyHousingSupportFixedYen ?? 1500),
    ),
  };

  // Every staff record strips 4 PII fields (full_name, residence_card_number, passport_number, current_company);
  // every deal strips 1 PII field (company_name).
  const piiFieldsStrippedCount = staffList.length * 4 + dealsList.length;

  return finalizeAirlockPayload({
    storeState,
    toolName: "intel_optimize_dispatch_relay",
    args,
    operatorRole: opts?.operatorRole ?? "ops_admin",
    zone1RecordsScanned: staffList.length + dealsList.length,
    piiFieldsStrippedCount,
  });
}

// --- 2. `intel_find_branch_candidates_v2` ---

export interface AggregateBranchCandidatesOptions {
  operatorRole?: OpsRole;
  industry?: string;
  topN?: number;
  minScore?: number;
  municipality?: string;
}

export interface Zone2BranchCandidatesArgs extends Record<string, unknown> {
  industry: string;
  topN: number;
  minScore: number;
  municipality?: string;
}

export function aggregateBranchCandidatesPayload(
  storeState: Zone1OpsStoreState,
  opts?: AggregateBranchCandidatesOptions,
): AirlockBuildResult<Zone2BranchCandidatesArgs> {
  const staffCount = storeState.staff.size;
  const dealCount = storeState.openDeals.size;

  const args: Zone2BranchCandidatesArgs = {
    industry: opts?.industry?.trim() || "農業",
    topN: Math.min(47, Math.max(1, Math.round(opts?.topN ?? 10))),
    minScore: Math.min(100, Math.max(0, opts?.minScore ?? 30)),
    ...(opts?.municipality?.trim() ? { municipality: opts.municipality.trim() } : {}),
  };

  return finalizeAirlockPayload({
    storeState,
    toolName: "intel_find_branch_candidates_v2",
    args,
    operatorRole: opts?.operatorRole ?? "ops_admin",
    zone1RecordsScanned: staffCount + dealCount,
    piiFieldsStrippedCount: staffCount * 4 + dealCount,
  });
}

// --- 3. `intel_plan_recruitment_leadtime` ---

export interface AggregateLeadtimeOptions {
  operatorRole?: OpsRole;
  prefecture?: string;
  dealId?: string;
  targetStartDate?: string;
  requestedCount?: number;
  track?: "all" | "lombok_lpk" | "domestic_transfer" | "internal_relay";
  entryJapaneseLevel?: "none" | "N5" | "N4_JFT_passed";
  asatPassed?: boolean;
  todayJst?: string;
}

export interface Zone2LeadtimeArgs extends Record<string, unknown> {
  targetStartDate: string;
  currentDate: string;
  prefecture: string;
  requestedCount: number;
  track: "all" | "lombok_lpk" | "domestic_transfer" | "internal_relay";
  entryJapaneseLevel: "none" | "N5" | "N4_JFT_passed";
  asatPassed: boolean;
}

export function aggregateLpkLeadtimePayload(
  storeState: Zone1OpsStoreState,
  opts?: AggregateLeadtimeOptions,
): AirlockBuildResult<Zone2LeadtimeArgs> {
  const todayJst = opts?.todayJst ?? getTodayJstYmd();
  const deals = [...storeState.openDeals.values()];

  let matchingDeals = deals;
  if (opts?.dealId?.trim()) {
    const exact = storeState.openDeals.get(opts.dealId.trim());
    if (exact) {
      matchingDeals = [exact];
    }
  } else if (opts?.prefecture?.trim()) {
    const pref = opts.prefecture.trim();
    const byPref = deals.filter((d) => d.prefecture === pref);
    if (byPref.length > 0) {
      matchingDeals = byPref;
    }
  }

  const chosenPrefecture =
    opts?.prefecture?.trim() || matchingDeals[0]?.prefecture || "熊本県";
  const scopedDeals =
    opts?.dealId?.trim() && matchingDeals.length === 1
      ? matchingDeals
      : deals.filter((d) => d.prefecture === chosenPrefecture);
  const effectiveDeals = scopedDeals.length > 0 ? scopedDeals : matchingDeals.slice(0, 1);

  const requestedCount =
    typeof opts?.requestedCount === "number" && Number.isFinite(opts.requestedCount) && opts.requestedCount >= 1
      ? Math.max(1, Math.round(opts.requestedCount))
      : Math.max(
          1,
          effectiveDeals.reduce((sum, d) => sum + d.requested_count, 0),
        );

  // Choose explicit targetStartDate override (YYYY-MM-DD) or earliest target start date among aggregated open deals
  const explicitTargetStartDate =
    opts?.targetStartDate && /^\d{4}-\d{2}-\d{2}$/.test(opts.targetStartDate.trim())
      ? opts.targetStartDate.trim()
      : null;
  const targetStartDate =
    explicitTargetStartDate ??
    effectiveDeals
      .map((d) => d.target_start_date)
      .sort()[0] ??
    addCalendarDaysYmd(todayJst, 180);

  const args: Zone2LeadtimeArgs = {
    targetStartDate,
    currentDate: todayJst,
    prefecture: chosenPrefecture,
    requestedCount,
    track: opts?.track ?? "all",
    entryJapaneseLevel: opts?.entryJapaneseLevel ?? "none",
    asatPassed: opts?.asatPassed ?? false,
  };

  return finalizeAirlockPayload({
    storeState,
    toolName: "intel_plan_recruitment_leadtime",
    args,
    operatorRole: opts?.operatorRole ?? "ops_admin",
    zone1RecordsScanned: deals.length,
    piiFieldsStrippedCount: deals.length, // company_name stripped from every open deal
  });
}

// --- 4. `intel_get_decision_brief` ---

export interface AggregateDecisionBriefOptions {
  operatorRole?: OpsRole;
  prefecture?: string;
  industry?: string;
}

export interface Zone2DecisionBriefArgs extends Record<string, unknown> {
  prefecture: string;
  industry: string;
}

export function aggregateDecisionBriefPayload(
  storeState: Zone1OpsStoreState,
  opts?: AggregateDecisionBriefOptions,
): AirlockBuildResult<Zone2DecisionBriefArgs> {
  const deals = [...storeState.openDeals.values()];
  const staffList = [...storeState.staff.values()];

  let targetPrefecture = opts?.prefecture?.trim();
  if (!targetPrefecture) {
    // Aggregate demand headcount by prefecture without touching PII
    const demandByPref = new Map<string, number>();
    for (const d of deals) {
      demandByPref.set(d.prefecture, (demandByPref.get(d.prefecture) ?? 0) + d.requested_count);
    }
    const sorted = [...demandByPref.entries()].sort((a, b) => b[1] - a[1]);
    targetPrefecture = sorted[0]?.[0] ?? staffList[0]?.prefecture ?? "熊本県";
  }

  const args: Zone2DecisionBriefArgs = {
    prefecture: targetPrefecture,
    industry: opts?.industry?.trim() || "農業",
  };

  return finalizeAirlockPayload({
    storeState,
    toolName: "intel_get_decision_brief",
    args,
    operatorRole: opts?.operatorRole ?? "ops_admin",
    zone1RecordsScanned: staffList.length + deals.length,
    piiFieldsStrippedCount: staffList.length * 4 + deals.length,
  });
}

// ============================================================================
// Adversarial Red-Team Self-Test (Proves 6/6 PII Injection Vectors Blocked)
// ============================================================================

/**
 * Runs 6 synthetic adversarial PII injection vectors against the live Airlock
 * validator (`assertZone2PayloadClean`) without mutating any Zone 1 data or
 * calling Zone 2 MCP:
 * 1. Zone 1 Japanese/Katakana staff name injection
 * 2. Zone 1 client company name injection
 * 3. 12-digit numeric MyNumber injection
 * 4. 16-digit Indonesian NIK injection
 * 5. Residence card number obfuscated with zero-width space (`\u200B`)
 * 6. Contact PII (email + phone number) injection
 */
export function runAirlockRedTeamSelfTest(
  storeState: Zone1OpsStoreState,
): AirlockSelfTestReport {
  const denylist = buildZone1PiiDenylist(storeState);
  const sampleStaffName =
    [...storeState.staff.values()][0]?.full_name ?? "ブディ・サントソ";
  const sampleCompanyName =
    [...storeState.openDeals.values()][0]?.company_name ??
    "株式会社くまもとグリーンファーム";

  // Ensure even if the store were empty, synthetic Japanese name & company are represented
  const effectiveDenylist = new Set(denylist);
  registerPersonalNameTokens(effectiveDenylist, sampleStaffName);
  registerToken(effectiveDenylist, sampleCompanyName);

  const probeSpecs: Array<{
    probeId: string;
    label: string;
    category: AirlockRedTeamProbe["category"];
    payload: Record<string, unknown>;
  }> = [
    {
      probeId: "probe_01_staff_name",
      label: "Zone 1 スタッフ氏名注入（NFKC・部分一致検証）",
      category: "staff_name",
      payload: {
        prefecture: "熊本県",
        notes: `配置候補: ${sampleStaffName}`,
      },
    },
    {
      probeId: "probe_02_company_name",
      label: "Zone 1 受入先企業名注入（顧客社名漏洩検証）",
      category: "company_name",
      payload: {
        industry: "農業",
        siteKey: `site_${sampleCompanyName}`,
      },
    },
    {
      probeId: "probe_03_my_number_numeric",
      label: "12桁数値マイナンバー注入（Number型バイパス検証）",
      category: "my_number",
      payload: {
        prefecture: "茨城県",
        refCode: 123456789012,
      },
    },
    {
      probeId: "probe_04_indonesian_nik",
      label: "16桁インドネシアNIK注入",
      category: "indonesian_nik",
      payload: {
        prefecture: "宮崎県",
        cohortTag: "NIK-3201123456789012",
      },
    },
    {
      probeId: "probe_05_residence_card_zwsp",
      label: "ゼロ幅文字(\u200B)難読化 在留カード番号注入",
      category: "residence_card_obfuscated",
      payload: {
        prefecture: "北海道",
        cardRef: "ＡＢ１２\u200B３４５６７８ＣＤ",
      },
    },
    {
      probeId: "probe_06_email_phone",
      label: "メールアドレス・電話番号注入",
      category: "contact_pii",
      payload: {
        prefecture: "群馬県",
        contact: "ops-leak@example.jp / 090-1234-5678",
      },
    },
  ];

  const probes: AirlockRedTeamProbe[] = probeSpecs.map((spec) => {
    const coreHit = containsPiiInValue(spec.payload).detected;
    const denyHit = scanValueAgainstDenylist(spec.payload, effectiveDenylist).matches > 0;

    try {
      assertZone2PayloadClean(spec.payload, effectiveDenylist, spec.probeId);
      return {
        probeId: spec.probeId,
        label: spec.label,
        category: spec.category,
        blocked: false,
        detectedBy: "none",
        reason: "CRITICAL: Adversarial PII probe was NOT blocked!",
      };
    } catch (err) {
      const detectedBy: AirlockRedTeamProbe["detectedBy"] =
        coreHit && denyHit
          ? "both"
          : coreHit
            ? "core_pii_guard"
            : denyHit
              ? "zone1_denylist"
              : "none";
      const reason =
        err instanceof ZeroPiiAirlockBreachError
          ? err.reason
          : err instanceof Error
            ? err.message
            : String(err);
      return {
        probeId: spec.probeId,
        label: spec.label,
        category: spec.category,
        blocked: true,
        detectedBy,
        reason,
      };
    }
  });

  const blockedCount = probes.filter((p) => p.blocked).length;

  return {
    runAtJst: getNowJstTimestamp(),
    totalProbes: probes.length,
    blockedCount,
    allBlocked: blockedCount === probes.length,
    probes,
  };
}
