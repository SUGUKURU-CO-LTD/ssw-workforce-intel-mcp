"use client";

/**
 * Surface B: B2B Live Proposal Room Client (`ProposalRoomClient.tsx`).
 *
 * Interactive executive proposal room powered by genuine `@a2ui/react@0.17.0`
 * `<WorkforceA2uiRenderer>` across 3 live MCP surfaces:
 * 1. `intel_generate_sales_pitch_pack` (2025 Agri Census, 2024 Municipality Output,
 *    73,300 quota headroom, Agriculture Dispatch exemptions, KP2MI/Lombok LPK)
 * 2. `intel_simulate_dispatch_unit_economics` (Live billing rate B*, Art. 23(5) margin,
 *    Art. 26 standby, FY2026 min-wage compliance)
 * 3. `intel_plan_recruitment_leadtime` (Harvest reverse-schedule)
 *
 * All Zone 1 company/signer PII stays strictly in `/api/proposals/[token]` and
 * `/api/proposals/[token]/accept` — zero PII is ever sent to MCP / A2UI upstream.
 */

import {
  evaluateMinWageCompliance,
  ROSHI_KYOTEI_NOTICE,
  toWireActionMessage,
  type A2uiWireMessage,
  type ActionPayload,
  type MinWageComplianceAssessment,
} from "@sugukuru/workforce-a2ui-core";
import Link from "next/link";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  CompanyRecord,
  DealRecord,
  DealStage,
  ProposalRoomRecord,
} from "@/lib/phase3";
import { WorkforceA2uiRenderer } from "./WorkforceA2uiRenderer";

export type ProposalTabId = "pitch_pack" | "unit_economics" | "leadtime";

export interface ProposalEconomicsMetrics {
  recommendedBillingRateYen: number | null;
  appliedBillingRateYen: number | null;
  disclosedMarginRate: number | null;
  netContributionMarginRate: number | null;
  kyugyoTeateMonthlyYen: number | null;
  activeRevenueMonthlyYen: number | null;
  estimatedTotalMonthlyRevenueYen: number | null;
  minWageViolation: boolean | null;
  minWage2026Yen: number | null;
}

export interface ProposalRoomInitialData {
  token: string;
  proposal: ProposalRoomRecord;
  company: CompanyRecord;
  deal: DealRecord;
  minWage2026Yen: number;
  minWageEvaluation: MinWageComplianceAssessment;
  economicsMetrics: ProposalEconomicsMetrics;
  surfaces: {
    pitchPack: A2uiWireMessage[];
    economics: A2uiWireMessage[];
    leadtime: A2uiWireMessage[];
  };
  upstreamMode: "remote" | "embedded";
}

interface ProposalPatchResponse {
  proposal: ProposalRoomRecord;
  company: CompanyRecord;
  deal: DealRecord;
  minWage2026Yen: number;
  minWageEvaluation: MinWageComplianceAssessment;
  economicsMetrics: ProposalEconomicsMetrics;
  a2uiMessages: A2uiWireMessage[];
  leadtimeMessages?: A2uiWireMessage[];
  upstreamMode: "remote" | "embedded";
  elapsedMs: number;
  error?: string;
  message?: string;
}

interface ProposalAcceptResponse {
  ok: boolean;
  dealStage?: DealStage;
  portalToken?: string;
  portalUrl?: string;
  acceptedAt?: string;
  acceptedBy?: string;
  proposal?: ProposalRoomRecord;
  deal?: DealRecord;
  company?: CompanyRecord;
  error?: string;
  message?: string;
}

const STAGE_META: Record<DealStage, { label: string; bg: string; color: string; border: string }> = {
  lead: { label: "リード (lead)", bg: "#f1f5f9", color: "#334155", border: "#cbd5e1" },
  proposal: { label: "提案中 (proposal)", bg: "#fffbeb", color: "#92400e", border: "#fde68a" },
  negotiation: { label: "条件協議中 (negotiation)", bg: "#fef3c7", color: "#92400e", border: "#f59e0b" },
  agreement: { label: "基本合意済 (agreement)", bg: "#dcfce7", color: "#14532d", border: "#86efac" },
  preparation: { label: "導入準備中 (preparation)", bg: "#e0f2fe", color: "#075985", border: "#7dd3fc" },
  active: { label: "稼働中 (active)", bg: "#dcfce7", color: "#166534", border: "#4ade80" },
  churned: { label: "終了 (churned)", bg: "#fee2e2", color: "#991b1b", border: "#fca5a5" },
};

const PROPOSAL_TABS: Array<{
  id: ProposalTabId;
  title: string;
  badge: string;
  toolName: string;
}> = [
  {
    id: "pitch_pack",
    title: "地域データ＆農業派遣特例デッキ",
    badge: "2025農林業センサス・73,300人枠・KP2MI/LPK",
    toolName: "intel_generate_sales_pitch_pack",
  },
  {
    id: "unit_economics",
    title: "単価・マージン・農家ROI試算",
    badge: "B*・派遣法23条5項・労基法26条・FY2026最賃",
    toolName: "intel_simulate_dispatch_unit_economics",
  },
  {
    id: "leadtime",
    title: "収穫期逆算リードタイム",
    badge: "ロンボクLPK / 国内転籍 / 社内リレー 3トラック",
    toolName: "intel_plan_recruitment_leadtime",
  },
];

function formatYen(value: number): string {
  return `¥${Math.round(value).toLocaleString("ja-JP")}`;
}

function formatPct(ratio: number | null, digits = 1): string {
  if (ratio === null || !Number.isFinite(ratio)) return "—";
  return `${(ratio * 100).toFixed(digits)}%`;
}

async function safeParseJson<T>(res: Response): Promise<Partial<T>> {
  try {
    const parsed: unknown = await res.json();
    return parsed && typeof parsed === "object" ? (parsed as Partial<T>) : {};
  } catch {
    return {};
  }
}

interface ProposalSliderPatch {
  hourlyRateYen?: number;
  requestedCount?: number;
  expectedAnnualStandbyDays?: number;
  targetNetMarginRate?: number;
  targetStartDate?: string;
}

export function ProposalRoomClient({
  initialData,
}: {
  initialData: ProposalRoomInitialData;
}): React.JSX.Element {
  const [proposal, setProposal] = useState<ProposalRoomRecord>(initialData.proposal);
  const [company, setCompany] = useState<CompanyRecord>(initialData.company);
  const [deal, setDeal] = useState<DealRecord>(initialData.deal);
  const [minWage2026Yen, setMinWage2026Yen] = useState<number>(initialData.minWage2026Yen);
  const [economicsMetrics, setEconomicsMetrics] = useState<ProposalEconomicsMetrics>(
    initialData.economicsMetrics,
  );
  const [upstreamMode, setUpstreamMode] = useState<"remote" | "embedded">(
    initialData.upstreamMode,
  );

  // Interactive sliders (immediate visual responsiveness + live PATCH to /api/proposals/[token])
  const [hourlyRateYen, setHourlyRateYen] = useState<number>(initialData.proposal.hourly_rate_yen);
  const [requestedCount, setRequestedCount] = useState<number>(
    initialData.proposal.requested_count,
  );
  const [standbyDays, setStandbyDays] = useState<number>(
    initialData.proposal.expected_annual_standby_days,
  );
  const [targetNetMarginPct, setTargetNetMarginPct] = useState<number>(
    Math.round(initialData.proposal.target_net_margin_rate * 100),
  );
  const [targetStartDate, setTargetStartDate] = useState<string>(
    initialData.proposal.target_start_date,
  );

  // Active A2UI Tab & Per-Tab Message Batches (preserving in-place `[updateDataModel]` patches)
  const [activeTab, setActiveTab] = useState<ProposalTabId>("pitch_pack");
  const [tabGeneration, setTabGeneration] = useState<number>(1);
  const [pitchPackBatches, setPitchPackBatches] = useState<A2uiWireMessage[][]>(
    initialData.surfaces.pitchPack.length > 0 ? [initialData.surfaces.pitchPack] : [],
  );
  const [economicsBatches, setEconomicsBatches] = useState<A2uiWireMessage[][]>(
    initialData.surfaces.economics.length > 0 ? [initialData.surfaces.economics] : [],
  );
  const [leadtimeBatches, setLeadtimeBatches] = useState<A2uiWireMessage[][]>(
    initialData.surfaces.leadtime.length > 0 ? [initialData.surfaces.leadtime] : [],
  );

  // Patching & Agreement State
  const [isPatching, setIsPatching] = useState<boolean>(false);
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);
  const [patchError, setPatchError] = useState<string | null>(null);

  const [signerName, setSignerName] = useState<string>(
    initialData.proposal.accepted_by ?? initialData.company.representative ?? "",
  );
  const [confirmTerms, setConfirmTerms] = useState<boolean>(
    initialData.proposal.status === "accepted",
  );
  const [isAccepting, setIsAccepting] = useState<boolean>(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const [acceptedPortalUrl, setAcceptedPortalUrl] = useState<string | null>(
    initialData.proposal.portal_token ? `/portal/${initialData.proposal.portal_token}` : null,
  );

  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const pendingPatchRef = useRef<ProposalSliderPatch>({});

  // Clean up timers/in-flight requests on unmount
  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      if (abortRef.current) abortRef.current.abort();
    };
  }, []);

  const minWageEval = useMemo(
    () => evaluateMinWageCompliance(hourlyRateYen, minWage2026Yen),
    [hourlyRateYen, minWage2026Yen],
  );

  const stageStyle = STAGE_META[deal.stage] ?? STAGE_META.proposal;
  const isAlreadyAgreed = proposal.status === "accepted" || Boolean(acceptedPortalUrl);

  const disclosedMarginRate = useMemo(() => {
    if (economicsMetrics.disclosedMarginRate !== null) {
      return economicsMetrics.disclosedMarginRate;
    }
    if (proposal.billing_rate_yen <= 0) return 0;
    return Math.max(0, (proposal.billing_rate_yen - hourlyRateYen) / proposal.billing_rate_yen);
  }, [economicsMetrics.disclosedMarginRate, proposal.billing_rate_yen, hourlyRateYen]);

  const sendProposalPatch = useCallback(
    async (patchPayload: ProposalSliderPatch) => {
      if (isAlreadyAgreed) return;
      if (abortRef.current) {
        abortRef.current.abort();
      }
      const controller = new AbortController();
      abortRef.current = controller;

      setIsPatching(true);
      setPatchError(null);
      const t0 = performance.now();

      try {
        const res = await fetch(`/api/proposals/${encodeURIComponent(initialData.token)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patchPayload),
          signal: controller.signal,
        });

        const data = await safeParseJson<ProposalPatchResponse>(res);
        if (!res.ok) {
          setPatchError(data.message ?? `条件更新に失敗しました (HTTP ${res.status})`);
          return;
        }

        if (data.proposal) setProposal(data.proposal);
        if (data.company) setCompany(data.company);
        if (data.deal) setDeal(data.deal);
        if (typeof data.minWage2026Yen === "number") setMinWage2026Yen(data.minWage2026Yen);
        if (data.economicsMetrics) setEconomicsMetrics(data.economicsMetrics);
        if (data.upstreamMode) setUpstreamMode(data.upstreamMode);
        setLastLatencyMs(data.elapsedMs ?? Math.round(performance.now() - t0));

        if (Array.isArray(data.a2uiMessages) && data.a2uiMessages.length > 0) {
          const a2uiMsgs = data.a2uiMessages;
          const isIncrementalPatch =
            a2uiMsgs.length === 1 &&
            a2uiMsgs[0]?.updateDataModel !== undefined &&
            a2uiMsgs[0]?.createSurface === undefined;

          setEconomicsBatches((prev) => {
            if (isIncrementalPatch && prev.length > 0) {
              return [...prev, a2uiMsgs];
            }
            return [a2uiMsgs];
          });
        }

        if (Array.isArray(data.leadtimeMessages) && data.leadtimeMessages.length > 0) {
          const leadMsgs = data.leadtimeMessages;
          const isLeadPatch =
            leadMsgs.length === 1 &&
            leadMsgs[0]?.updateDataModel !== undefined &&
            leadMsgs[0]?.createSurface === undefined;

          setLeadtimeBatches((prev) => {
            if (isLeadPatch && prev.length > 0) {
              return [...prev, leadMsgs];
            }
            return [leadMsgs];
          });
        }
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
        setPatchError("条件更新中に通信エラーが発生しました。");
      } finally {
        if (abortRef.current === controller) {
          setIsPatching(false);
        }
      }
    },
    [initialData.token, isAlreadyAgreed],
  );

  const scheduleSliderPatch = useCallback(
    (next: ProposalSliderPatch) => {
      if (isAlreadyAgreed) return;
      pendingPatchRef.current = { ...pendingPatchRef.current, ...next };
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = setTimeout(() => {
        const merged = pendingPatchRef.current;
        pendingPatchRef.current = {};
        if (Object.keys(merged).length > 0) {
          void sendProposalPatch(merged);
        }
      }, 65);
    },
    [sendProposalPatch, isAlreadyAgreed],
  );

  const handleTabSwitch = (tabId: ProposalTabId) => {
    if (tabId === activeTab) return;
    setActiveTab(tabId);
    setTabGeneration((g) => g + 1);
  };

  const handleAutoFixMinWage = useCallback(async () => {
    const fixedWage = Math.ceil(minWage2026Yen);
    setHourlyRateYen(fixedWage);
    setAcceptError(null);
    await sendProposalPatch({ hourlyRateYen: fixedWage });
  }, [minWage2026Yen, sendProposalPatch]);

  const handleSurfaceAction = useCallback(
    (payload: ActionPayload) => {
      const wireMsg = toWireActionMessage(payload);
      const actionName = wireMsg.action.name;
      if (actionName === "auto_fix_min_wage") {
        void handleAutoFixMinWage();
      } else if (actionName === "recalculate_economics" || actionName === "refresh_tool") {
        void sendProposalPatch({
          hourlyRateYen,
          requestedCount,
          expectedAnnualStandbyDays: standbyDays,
          targetNetMarginRate: Number((targetNetMarginPct / 100).toFixed(2)),
        });
      }
    },
    [
      handleAutoFixMinWage,
      sendProposalPatch,
      hourlyRateYen,
      requestedCount,
      standbyDays,
      targetNetMarginPct,
    ],
  );

  const handleAcceptProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    setAcceptError(null);

    if (minWageEval.minWageViolation) {
      setAcceptError(
        `令和8年度（FY2026）${proposal.prefecture}地域別最低賃金（${minWage2026Yen.toLocaleString("ja-JP")}円/時）を下回っているため基本合意できません。最低賃金へ自動補正してください。`,
      );
      return;
    }

    if (!signerName.trim()) {
      setAcceptError("合意担当者名を入力してください。");
      return;
    }

    if (!confirmTerms) {
      setAcceptError("基本条件・法令遵守事項への同意チェックを入れてください。");
      return;
    }

    setIsAccepting(true);
    try {
      const res = await fetch(
        `/api/proposals/${encodeURIComponent(initialData.token)}/accept`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            acceptedBy: signerName.trim(),
            confirmTerms: true,
          }),
        },
      );

      const data = await safeParseJson<ProposalAcceptResponse>(res);
      if (!res.ok) {
        setAcceptError(data.message ?? `基本合意の確定に失敗しました (HTTP ${res.status})`);
        return;
      }

      if (data.proposal) setProposal(data.proposal);
      if (data.deal) setDeal(data.deal);
      if (data.company) setCompany(data.company);
      if (data.portalUrl) {
        setAcceptedPortalUrl(data.portalUrl);
      } else if (data.portalToken) {
        setAcceptedPortalUrl(`/portal/${data.portalToken}`);
      }
    } catch {
      setAcceptError("基本合意処理中に通信エラーが発生しました。");
    } finally {
      setIsAccepting(false);
    }
  };

  const activeMessageBatches =
    activeTab === "pitch_pack"
      ? pitchPackBatches
      : activeTab === "unit_economics"
        ? economicsBatches
        : leadtimeBatches;

  return (
    <div style={{ minHeight: "100vh", background: "#f8fafc" }}>
      {/* Executive Header */}
      <header className="lp-header">
        <div
          className="lp-container lp-header-inner"
          style={{ flexWrap: "wrap", paddingTop: "0.55rem", paddingBottom: "0.55rem" }}
        >
          <div className="lp-brand">
            <Link
              href="/dispatch"
              className="lp-brand-mark"
              style={{ textDecoration: "none" }}
              title="公開シミュレーター（/dispatch）へ戻る"
            >
              SG
            </Link>
            <div className="lp-brand-text">
              <strong>B2B ライブ提案ルーム — {company.name} 様</strong>
              <span>
                法人番号 {company.corporate_number}（国税庁13桁検証済） ／ 担当営業:{" "}
                {deal.assigned_sales}
              </span>
            </div>
          </div>

          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: "0.55rem",
            }}
          >
            <span
              data-testid="deal-stage-pill"
              style={{
                display: "inline-flex",
                alignItems: "center",
                padding: "0.28rem 0.72rem",
                borderRadius: "999px",
                fontSize: "0.76rem",
                fontWeight: 700,
                background: stageStyle.bg,
                color: stageStyle.color,
                border: `1px solid ${stageStyle.border}`,
              }}
            >
              商談ステージ: {stageStyle.label}
            </span>

            <nav
              aria-label="デモ切替・ナビゲーション"
              style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.45rem" }}
            >
              <Link
                href="/proposals/demo-kumamoto"
                className="btn-outline"
                style={{
                  textDecoration: "none",
                  padding: "0.35rem 0.7rem",
                  fontSize: "0.77rem",
                  background: initialData.token === "demo-kumamoto" ? "#f0fdf4" : "#ffffff",
                  borderColor: initialData.token === "demo-kumamoto" ? "#14532d" : "#cbd5e1",
                  color: initialData.token === "demo-kumamoto" ? "#14532d" : "#334155",
                }}
              >
                熊本デモ
              </Link>
              <Link
                href="/proposals/demo-miyazaki"
                className="btn-outline"
                style={{
                  textDecoration: "none",
                  padding: "0.35rem 0.7rem",
                  fontSize: "0.77rem",
                  background: initialData.token === "demo-miyazaki" ? "#f0fdf4" : "#ffffff",
                  borderColor: initialData.token === "demo-miyazaki" ? "#14532d" : "#cbd5e1",
                  color: initialData.token === "demo-miyazaki" ? "#14532d" : "#334155",
                }}
              >
                宮崎デモ
              </Link>
              <Link
                href={acceptedPortalUrl ?? "/portal/demo-portal-kumamoto"}
                className="lp-badge-pill lp-badge-amber"
                style={{ textDecoration: "none" }}
              >
                導入ポータル →
              </Link>
            </nav>
          </div>
        </div>
      </header>

      {/* Executive Deal Hero Banner */}
      <section
        style={{
          background:
            "radial-gradient(circle at 90% 15%, rgba(180, 83, 9, 0.16), transparent 38%), linear-gradient(135deg, #0b3b20 0%, #14532d 62%, #114325 100%)",
          color: "#ffffff",
          padding: "1.65rem 0 1.75rem",
          borderBottom: "3px solid #d97706",
        }}
      >
        <div className="lp-container">
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "space-between",
              alignItems: "flex-start",
              gap: "1rem",
            }}
          >
            <div>
              <div className="lp-hero-eyebrow" style={{ marginBottom: "0.55rem" }}>
                <span>法人番号 {company.corporate_number} 検証済</span>
                <span>・</span>
                <span>
                  {proposal.prefecture}
                  {proposal.municipality}
                </span>
                <span>・</span>
                <span>品目: {proposal.crop_types.join(" / ")}</span>
              </div>
              <h1 style={{ margin: "0 0 0.35rem", fontSize: "clamp(1.3rem, 2.3vw, 1.8rem)" }}>
                {deal.title}
              </h1>
              <p style={{ margin: 0, fontSize: "0.86rem", color: "rgba(255,255,255,0.88)" }}>
                {company.name}（代表: {company.representative} 様）向け 専用ライブ提案ルーム ／
                担当営業: {deal.assigned_sales} ／ 支払サイト: {company.payment_terms}
              </p>
            </div>

            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "0.45rem",
                alignItems: "center",
              }}
            >
              <span
                style={{
                  padding: "0.28rem 0.65rem",
                  borderRadius: "999px",
                  fontSize: "0.73rem",
                  fontWeight: 700,
                  background: "rgba(255,255,255,0.14)",
                  border: "1px solid rgba(255,255,255,0.28)",
                }}
              >
                Zero-PII Airlock 稼働中
              </span>
              <span
                style={{
                  padding: "0.28rem 0.65rem",
                  borderRadius: "999px",
                  fontSize: "0.73rem",
                  fontWeight: 700,
                  background: "rgba(255,255,255,0.14)",
                  border: "1px solid rgba(255,255,255,0.28)",
                }}
              >
                A2UI v1.0 ({upstreamMode === "remote" ? "MCPライブ接続" : "組込決定論エンジン"})
              </span>
              {lastLatencyMs !== null && (
                <span
                  style={{
                    padding: "0.28rem 0.65rem",
                    borderRadius: "999px",
                    fontSize: "0.73rem",
                    fontWeight: 700,
                    background: "rgba(253,230,138,0.22)",
                    border: "1px solid rgba(253,230,138,0.45)",
                    color: "#fef3c7",
                  }}
                >
                  更新 {lastLatencyMs}ms
                </span>
              )}
            </div>
          </div>

          {/* Real-Time Executive KPI Strip */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
              gap: "0.85rem",
              marginTop: "1.25rem",
            }}
          >
            <div className="lp-stat-card">
              <div className="stat-kicker">見込み月額売上（deals.expected_revenue）</div>
              <div className="stat-number" data-testid="kpi-expected-revenue">
                {formatYen(deal.expected_revenue)}
              </div>
              <div className="stat-caption">
                {requestedCount}名 × 請求単価 {formatYen(proposal.billing_rate_yen)}/時 × 168h基準
              </div>
            </div>

            <div className="lp-stat-card">
              <div className="stat-kicker">マージン率（労働者派遣法第23条第5項）</div>
              <div className="stat-number" data-testid="kpi-disclosed-margin">
                {formatPct(disclosedMarginRate)}
              </div>
              <div className="stat-caption">
                目標純限界利益率 {targetNetMarginPct}% ／ 待機 {standbyDays}日/年（労基法26条込）
              </div>
            </div>

            <div className="lp-stat-card">
              <div className="stat-kicker">スタッフ時給 vs FY2026 地域別最低賃金</div>
              <div
                className="stat-number"
                style={{ color: minWageEval.minWageViolation ? "#fecaca" : "#bbf7d0" }}
              >
                {formatYen(hourlyRateYen)}/時
              </div>
              <div className="stat-caption">
                {proposal.prefecture}最低賃金 {minWage2026Yen.toLocaleString("ja-JP")}円/時（
                {minWageEval.minWageViolation
                  ? `法定不足 -${minWageEval.shortfallYen}円`
                  : `法定適合 +${hourlyRateYen - minWage2026Yen}円`}
                ）
              </div>
            </div>

            <div className="lp-stat-card">
              <div className="stat-kicker">希望稼働開始日・推奨調達トラック</div>
              <div className="stat-number" style={{ fontSize: "1.3rem" }}>
                {targetStartDate}
              </div>
              <div className="stat-caption">
                推奨:{" "}
                {proposal.recommended_track === "lombok_lpk"
                  ? "ロンボクLPK育成 (KP2MI)"
                  : proposal.recommended_track === "domestic_transfer"
                    ? "国内転籍 (在留資格変更)"
                    : "社内季節リレー (14日届出)"}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Main Executive Workbench */}
      <main className="lp-container" style={{ paddingTop: "1.6rem", paddingBottom: "3rem" }}>
        <div className="workbench-shell">
          {/* 3-Tab Navigation */}
          <div
            role="tablist"
            aria-label="B2Bライブ提案 A2UI サーフェス切替"
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
              borderBottom: "1px solid #e2e8f0",
              background: "#ffffff",
            }}
          >
            {PROPOSAL_TABS.map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className="preset-tab-btn"
                  onClick={() => handleTabSwitch(tab.id)}
                  data-testid={`proposal-tab-${tab.id}`}
                >
                  <span className="preset-tab-title">{tab.title}</span>
                  <span className="preset-tab-badge">{tab.badge}</span>
                </button>
              );
            })}
          </div>

          <div className="workbench-body">
            {/* Left Controls Sidebar + 1-Click Agreement Card */}
            <aside className="controls-sidebar" aria-label="提案条件ライブ調整と基本合意">
              <div>
                <h2
                  style={{
                    margin: "0 0 0.25rem",
                    fontSize: "0.98rem",
                    color: "#14532d",
                  }}
                >
                  リアルタイム条件シミュレーター
                </h2>
                <p style={{ margin: 0, fontSize: "0.77rem", color: "#475569" }}>
                  スライダー操作で即座にA2UIサーフェスと商談見込み売上を再計算します（企業PIIは統計エンジンへ送信されません）。
                </p>
              </div>

              {isAlreadyAgreed && (
                <div className="compliance-box ok" role="status">
                  基本合意済みのため、提案条件スライダーはロックされています（確定条件は導入ポータルへ連携済み）。
                </div>
              )}

              {patchError && (
                <div className="compliance-box violation" role="alert">
                  {patchError}
                </div>
              )}

              {/* Hourly Wage Slider (step=1) */}
              <div className="control-group">
                <label htmlFor="proposal-hourly-rate">
                  <span>スタッフ時給（円/時）</span>
                  <strong style={{ color: minWageEval.minWageViolation ? "#b91c1c" : "#14532d" }}>
                    {hourlyRateYen.toLocaleString("ja-JP")}円/時
                  </strong>
                </label>
                <input
                  id="proposal-hourly-rate"
                  name="hourlyRateYen"
                  type="range"
                  className="control-slider"
                  min={950}
                  max={2000}
                  step={1}
                  value={hourlyRateYen}
                  disabled={isAlreadyAgreed}
                  onChange={(e) => {
                    const nextVal = Number(e.target.value);
                    setHourlyRateYen(nextVal);
                    setAcceptError(null);
                    scheduleSliderPatch({ hourlyRateYen: nextVal });
                  }}
                />
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    fontSize: "0.72rem",
                    color: "#64748b",
                  }}
                >
                  <span>950円</span>
                  <span>
                    FY2026最賃: {minWage2026Yen.toLocaleString("ja-JP")}円
                  </span>
                  <span>2,000円</span>
                </div>
              </div>

              {/* Headcount Slider (step=1) */}
              <div className="control-group">
                <label htmlFor="proposal-headcount">
                  <span>受入人数（名）</span>
                  <strong style={{ color: "#14532d" }}>{requestedCount}名</strong>
                </label>
                <input
                  id="proposal-headcount"
                  name="requestedCount"
                  type="range"
                  className="control-slider"
                  min={1}
                  max={25}
                  step={1}
                  value={requestedCount}
                  disabled={isAlreadyAgreed}
                  onChange={(e) => {
                    const nextVal = Number(e.target.value);
                    setRequestedCount(nextVal);
                    scheduleSliderPatch({ requestedCount: nextVal });
                  }}
                />
              </div>

              {/* Expected Annual Standby Days Slider (step=1) */}
              <div className="control-group">
                <label htmlFor="proposal-standby-days">
                  <span>年間想定待機日数（労基法26条）</span>
                  <strong style={{ color: "#b45309" }}>{standbyDays}日/年</strong>
                </label>
                <input
                  id="proposal-standby-days"
                  name="expectedAnnualStandbyDays"
                  type="range"
                  className="control-slider"
                  min={0}
                  max={60}
                  step={1}
                  value={standbyDays}
                  disabled={isAlreadyAgreed}
                  onChange={(e) => {
                    const nextVal = Number(e.target.value);
                    setStandbyDays(nextVal);
                    scheduleSliderPatch({ expectedAnnualStandbyDays: nextVal });
                  }}
                />
              </div>

              {/* Target Net Margin Slider (step=1) */}
              <div className="control-group">
                <label htmlFor="proposal-target-margin">
                  <span>目標純限界利益率（%）</span>
                  <strong style={{ color: "#14532d" }}>{targetNetMarginPct}%</strong>
                </label>
                <input
                  id="proposal-target-margin"
                  name="targetNetMarginPct"
                  type="range"
                  className="control-slider"
                  min={10}
                  max={35}
                  step={1}
                  value={targetNetMarginPct}
                  disabled={isAlreadyAgreed}
                  onChange={(e) => {
                    const nextVal = Number(e.target.value);
                    setTargetNetMarginPct(nextVal);
                    scheduleSliderPatch({
                      targetNetMarginRate: Number((nextVal / 100).toFixed(2)),
                    });
                  }}
                />
              </div>

              {/* Target Start Date */}
              <div className="control-group">
                <label htmlFor="proposal-start-date">
                  <span>希望稼働開始日</span>
                  <span style={{ fontSize: "0.73rem", color: "#64748b" }}>逆算基準日</span>
                </label>
                <input
                  id="proposal-start-date"
                  name="targetStartDate"
                  type="date"
                  className="control-input"
                  value={targetStartDate}
                  disabled={isAlreadyAgreed}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setTargetStartDate(nextVal);
                    if (/^\d{4}-\d{2}-\d{2}$/.test(nextVal)) {
                      scheduleSliderPatch({ targetStartDate: nextVal });
                    }
                  }}
                />
              </div>

              {/* FY2026 Minimum Wage Statutory Compliance Card */}
              <div
                className={`compliance-box ${minWageEval.minWageViolation ? "violation" : "ok"}`}
                data-testid="min-wage-compliance-box"
              >
                <strong>
                  {minWageEval.minWageViolation
                    ? "【法定ブロック】FY2026 地域別最低賃金違反"
                    : "【法定適合】FY2026 地域別最低賃金準拠"}
                </strong>
                <div style={{ marginTop: "0.25rem" }}>{minWageEval.statusLabel}</div>
                {minWageEval.minWageViolation && !isAlreadyAgreed && (
                  <button
                    type="button"
                    className="btn-amber"
                    onClick={() => void handleAutoFixMinWage()}
                    style={{ width: "100%", marginTop: "0.65rem", padding: "0.55rem 0.85rem" }}
                    data-testid="auto-fix-min-wage-btn"
                  >
                    最低賃金（{minWage2026Yen.toLocaleString("ja-JP")}円/時）へ1クリック自動補正
                  </button>
                )}
              </div>

              {/* 1-Click Agreement Card */}
              <section
                aria-label="基本合意および導入ポータル発行"
                style={{
                  borderRadius: "12px",
                  border: isAlreadyAgreed ? "2px solid #16a34a" : "1px solid #cbd5e1",
                  background: isAlreadyAgreed ? "#f0fdf4" : "#ffffff",
                  padding: "1rem",
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.75rem",
                }}
              >
                <h3
                  style={{
                    margin: 0,
                    fontSize: "0.94rem",
                    color: "#14532d",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                >
                  <span>1クリック基本合意</span>
                  <span style={{ fontSize: "0.72rem", color: "#b45309", fontWeight: 700 }}>
                    Zone 1 隔離保存
                  </span>
                </h3>

                {isAlreadyAgreed && acceptedPortalUrl ? (
                  <div data-testid="agreement-success-card" style={{ display: "grid", gap: "0.65rem" }}>
                    <div
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "0.4rem",
                        padding: "0.35rem 0.7rem",
                        borderRadius: "8px",
                        background: "#dcfce7",
                        color: "#14532d",
                        fontWeight: 800,
                        fontSize: "0.8rem",
                      }}
                    >
                      基本合意完了（deals.stage: agreement）
                    </div>
                    <p style={{ margin: 0, fontSize: "0.8rem", color: "#1e293b" }}>
                      <strong>{proposal.accepted_by ?? signerName}</strong> 様より基本条件の合意を受領し、
                      専用オンボーディングポータル（派遣3点セット・第36条重要事項説明・勤怠ルール設定）を発行しました。
                    </p>
                    {proposal.accepted_at && (
                      <div style={{ fontSize: "0.73rem", color: "#475569" }}>
                        合意日時: {new Date(proposal.accepted_at).toLocaleString("ja-JP")}
                      </div>
                    )}
                    <Link
                      href={acceptedPortalUrl}
                      className="btn-primary"
                      style={{ textDecoration: "none", width: "100%" }}
                      data-testid="open-portal-cta"
                    >
                      導入ポータルを開く（Step 1〜6へ） →
                    </Link>
                  </div>
                ) : (
                  <form onSubmit={(e) => void handleAcceptProposal(e)} style={{ display: "grid", gap: "0.7rem" }}>
                    <div className="control-group">
                      <label htmlFor="proposal-signer-name">
                        <span>合意ご担当者名（必須）</span>
                      </label>
                      <input
                        id="proposal-signer-name"
                        name="signerName"
                        type="text"
                        className="control-input"
                        placeholder={company.representative || "例: 肥後 健一"}
                        value={signerName}
                        onChange={(e) => setSignerName(e.target.value)}
                        required
                      />
                    </div>

                    <label
                      htmlFor="proposal-confirm-terms"
                      style={{
                        display: "flex",
                        alignItems: "flex-start",
                        gap: "0.5rem",
                        fontSize: "0.77rem",
                        color: "#334155",
                        cursor: "pointer",
                      }}
                    >
                      <input
                        id="proposal-confirm-terms"
                        name="confirmTerms"
                        type="checkbox"
                        checked={confirmTerms}
                        onChange={(e) => setConfirmTerms(e.target.checked)}
                        style={{ marginTop: "0.2rem" }}
                      />
                      <span>
                        令和8年度最低賃金遵守・労働者派遣法第23条5項マージン率開示・労使協定方式および農業派遣特例（派遣3点セット・協議会加入・月1回巡回）を確認し、基本条件に合意します。
                      </span>
                    </label>

                    {acceptError && (
                      <div className="compliance-box violation" role="alert">
                        {acceptError}
                      </div>
                    )}

                    <button
                      type="submit"
                      className="btn-primary"
                      disabled={minWageEval.minWageViolation || isAccepting || isPatching}
                      style={{ width: "100%", padding: "0.8rem 1rem" }}
                      data-testid="accept-proposal-btn"
                    >
                      {isAccepting
                        ? "導入ポータルを発行中..."
                        : "この条件で基本合意し、導入ポータルを発行する"}
                    </button>
                  </form>
                )}
              </section>

              <div
                style={{
                  fontSize: "0.73rem",
                  color: "#475569",
                  background: "#f1f5f9",
                  borderRadius: "8px",
                  padding: "0.65rem 0.75rem",
                }}
              >
                <strong>労使協定方式注記:</strong> {ROSHI_KYOTEI_NOTICE}
              </div>
            </aside>

            {/* Right Main Stage: Genuine @a2ui/react@0.17.0 Renderer */}
            <section className="surface-stage" aria-label="ライブA2UI提案サーフェス">
              {/* Statutory Executive Highlights Strip on Tab 1 */}
              {activeTab === "pitch_pack" && (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(185px, 1fr))",
                    gap: "0.7rem",
                    marginBottom: "1rem",
                  }}
                >
                  <div
                    style={{
                      background: "#ffffff",
                      border: "1px solid #cbd5e1",
                      borderLeft: "4px solid #14532d",
                      borderRadius: "10px",
                      padding: "0.75rem 0.85rem",
                    }}
                  >
                    <div style={{ fontSize: "0.7rem", fontWeight: 700, color: "#15803d" }}>
                      2025年農林業センサス確定値
                    </div>
                    <div style={{ fontSize: "0.86rem", fontWeight: 700, color: "#0f172a" }}>
                      基幹的農業従事者 -24.0% ／ 65歳以上 69.6%
                    </div>
                  </div>
                  <div
                    style={{
                      background: "#ffffff",
                      border: "1px solid #cbd5e1",
                      borderLeft: "4px solid #b45309",
                      borderRadius: "10px",
                      padding: "0.75rem 0.85rem",
                    }}
                  >
                    <div style={{ fontSize: "0.7rem", fontWeight: 700, color: "#b45309" }}>
                      特定技能「農業」5か年受入枠
                    </div>
                    <div style={{ fontSize: "0.86rem", fontWeight: 700, color: "#0f172a" }}>
                      73,300人枠（2026-01-23閣議決定・十分な受入余力）
                    </div>
                  </div>
                  <div
                    style={{
                      background: "#ffffff",
                      border: "1px solid #cbd5e1",
                      borderLeft: "4px solid #14532d",
                      borderRadius: "10px",
                      padding: "0.75rem 0.85rem",
                    }}
                  >
                    <div style={{ fontSize: "0.7rem", fontWeight: 700, color: "#15803d" }}>
                      農業派遣特例ワンストップ代行
                    </div>
                    <div style={{ fontSize: "0.86rem", fontWeight: 700, color: "#0f172a" }}>
                      派遣3点セット・農業特定技能協議会事前加入・月1回巡回
                    </div>
                  </div>
                  <div
                    style={{
                      background: "#ffffff",
                      border: "1px solid #cbd5e1",
                      borderLeft: "4px solid #b45309",
                      borderRadius: "10px",
                      padding: "0.75rem 0.85rem",
                    }}
                  >
                    <div style={{ fontSize: "0.7rem", fontWeight: 700, color: "#b45309" }}>
                      インドネシア KP2MI / ロンボクLPK
                    </div>
                    <div style={{ fontSize: "0.86rem", fontWeight: 700, color: "#0f172a" }}>
                      シェア25.2%・JFT 54.4%・ASAT 90.1% 合格コホート直結
                    </div>
                  </div>
                </div>
              )}

              <WorkforceA2uiRenderer
                resetGeneration={tabGeneration}
                messageBatches={activeMessageBatches}
                onAction={handleSurfaceAction}
                isLoading={isPatching}
              />
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
