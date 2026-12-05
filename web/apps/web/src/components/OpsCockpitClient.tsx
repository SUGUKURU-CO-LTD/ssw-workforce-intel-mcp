"use client";

/**
 * Surface D Internal Operations & Zero-PII Airlock Cockpit (`OpsCockpitClient.tsx`).
 *
 * Visually separates:
 * - Top Header & 4-Card KPI Strip (SSOT warning badge, Role switcher, cross-surface nav)
 * - Band 1: Zone 1 Internal Ops Radar (Effective Standby & Visa/Special-Period/14d Radar) — NEVER leaves Zone 1
 * - Band 2: Zero-PII Aggregation Airlock Inspector & 6-Vector Red-Team Self-Test
 * - Band 3: Zone 2 Anonymous Intelligence A2UI v1.0 Cockpit (`@a2ui/react@0.17.0` `<WorkforceA2uiRenderer>`)
 */

import type { A2uiWireMessage, ActionPayload } from "@sugukuru/workforce-a2ui-core";
import Link from "next/link";
import React, { useCallback, useEffect, useRef, useState } from "react";
import type {
  OpsAirlockSelfTestResponse,
  OpsAirlockToolResponse,
  OpsAirlockToolShortKey,
} from "@/app/api/ops/airlock/route";
import type { OpsCockpitZone1Payload } from "@/app/api/ops/cockpit/route";
import type { UpstreamMode } from "@/lib/mcp-upstream";
import type {
  AirlockAuditEntry,
  AirlockSelfTestReport,
  OpsRole,
  Phase4VisaCaseStep,
  VisaCaseType,
} from "@/lib/phase4/types";
import { WorkforceA2uiRenderer } from "./WorkforceA2uiRenderer";

export interface OpsCockpitClientProps {
  initialRole: OpsRole;
  ssotBanner: string;
  initialZone1: OpsCockpitZone1Payload;
  initialAirlockReceipt: AirlockAuditEntry | null;
  initialSurface: A2uiWireMessage[];
  initialUpstreamMode: UpstreamMode;
}

interface AirlockToolTabMeta {
  key: OpsAirlockToolShortKey;
  toolName: string;
  label: string;
  caption: string;
}

const AIRLOCK_TABS: readonly AirlockToolTabMeta[] = [
  {
    key: "relay",
    toolName: "intel_optimize_dispatch_relay",
    label: "実質待機ゼロ・季節リレー最適化",
    caption: "12ヶ月作目マトリクス × 休業手当削減",
  },
  {
    key: "branch",
    toolName: "intel_find_branch_candidates_v2",
    label: "拠点展開 v2/v3 スコアリング",
    caption: "47都道府県 7軸・市町村産出額",
  },
  {
    key: "leadtime",
    toolName: "intel_plan_recruitment_leadtime",
    label: "LPK・採用リードタイム統合計画",
    caption: "ロンボクLPK・国内転職・社内リレー",
  },
  {
    key: "decision_brief",
    toolName: "intel_get_decision_brief",
    label: "都道府県×農業 経営判断ブリーフ",
    caption: "参入判定・FY2026最賃ガード",
  },
] as const;

const ROLE_OPTIONS: ReadonlyArray<{ value: OpsRole; label: string }> = [
  { value: "ops_admin", label: "運用管理者 (ops_admin — 全操作可)" },
  { value: "sales_lead", label: "営業責任者 (sales_lead — 配置・分析可)" },
  { value: "visa_coordinator", label: "ビザ担当 (visa_coordinator — 届出更新可)" },
  { value: "readonly_viewer", label: "閲覧専用 (readonly_viewer — 更新不可 403)" },
];

const BRIEF_PREFECTURES = [
  "熊本県",
  "宮崎県",
  "茨城県",
  "北海道",
  "群馬県",
  "鹿児島県",
  "長野県",
  "千葉県",
  "愛知県",
  "福岡県",
] as const;

const VISA_TYPE_LABEL: Record<VisaCaseType, string> = {
  renewal: "在留期間更新",
  dispatch_change: "派遣先変更 (14日届出)",
  transfer: "転職・移籍",
  coe: "COE新規招へい",
};

const VISA_STEP_LABEL: Record<Phase4VisaCaseStep, string> = {
  PENDING: "未着手",
  DOCS_COLLECTING: "書類収集中",
  SUBMITTED_READY: "申請準備完了",
  SUBMITTED: "入管申請済",
  APPROVED: "許可済",
  COMPLETED: "完了",
};

function formatYen(value: number): string {
  return `${Math.round(value).toLocaleString("ja-JP")}円`;
}

export function OpsCockpitClient({
  initialRole,
  ssotBanner,
  initialZone1,
  initialAirlockReceipt,
  initialSurface,
  initialUpstreamMode,
}: OpsCockpitClientProps): React.JSX.Element {
  const [role, setRole] = useState<OpsRole>(initialRole);
  const [zone1, setZone1] = useState<OpsCockpitZone1Payload>(initialZone1);
  const [airlockReceipt, setAirlockReceipt] = useState<AirlockAuditEntry | null>(
    initialAirlockReceipt,
  );
  const [upstreamMode, setUpstreamMode] = useState<UpstreamMode>(initialUpstreamMode);

  // Band 1 interactive states
  const [selectedDealId, setSelectedDealId] = useState<string>(
    initialZone1.openDeals[0]?.deal_id ?? "",
  );
  const [busyStaffId, setBusyStaffId] = useState<string | null>(null);
  const [busyVisaId, setBusyVisaId] = useState<string | null>(null);
  const [zone1Notice, setZone1Notice] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);

  // Band 2 Red-Team Self-Test state
  const [selfTestLoading, setSelfTestLoading] = useState(false);
  const [selfTestReport, setSelfTestReport] = useState<AirlockSelfTestReport | null>(null);
  const [selfTestError, setSelfTestError] = useState<string | null>(null);

  // Band 3 Zone 2 A2UI Cockpit state
  const [activeTool, setActiveTool] = useState<OpsAirlockToolShortKey>("relay");
  const [briefPrefecture, setBriefPrefecture] = useState<string>("熊本県");
  const [leadtimePrefecture, setLeadtimePrefecture] = useState<string>("茨城県");
  const [leadtimeCount, setLeadtimeCount] = useState<number>(4);
  const [surfaceBatches, setSurfaceBatches] = useState<A2uiWireMessage[][]>(
    initialSurface.length > 0 ? [initialSurface] : [],
  );
  const [resetGeneration, setResetGeneration] = useState<number>(0);
  const [a2uiLoading, setA2uiLoading] = useState<boolean>(false);
  const [a2uiError, setA2uiError] = useState<string | null>(null);

  const tabButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const abortControllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef<number>(0);

  const isReadOnly = role === "readonly_viewer";

  // Cancel any in-flight Zone 2 Airlock fetch on unmount
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const fetchAirlockSurface = useCallback(
    async (
      tool: OpsAirlockToolShortKey,
      overrides?: {
        prefecture?: string;
        requestedCount?: number;
        roleOverride?: OpsRole;
      },
    ) => {
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const mySeq = ++requestSeqRef.current;

      setA2uiLoading(true);
      setA2uiError(null);

      const effectiveRole = overrides?.roleOverride ?? role;
      const reqPayload: Record<string, unknown> = { tool };
      if (tool === "decision_brief") {
        reqPayload.prefecture = overrides?.prefecture ?? briefPrefecture;
      } else if (tool === "leadtime") {
        reqPayload.prefecture = overrides?.prefecture ?? leadtimePrefecture;
        reqPayload.requestedCount = overrides?.requestedCount ?? leadtimeCount;
      }

      try {
        const res = await fetch("/api/ops/airlock", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-ops-role": effectiveRole,
          },
          body: JSON.stringify(reqPayload),
          signal: controller.signal,
        });

        const data = (await res.json()) as
          | OpsAirlockToolResponse
          | { ok: false; message?: string; error?: string };

        if (mySeq !== requestSeqRef.current) return;

        if (!res.ok || !data.ok) {
          setA2uiError(
            (!data.ok && data.message) || "Zone 2 匿名インテリジェンスの取得に失敗しました。",
          );
          setA2uiLoading(false);
          return;
        }

        setAirlockReceipt(data.auditReceipt);
        setUpstreamMode(data.upstreamMode);
        if (Array.isArray(data.auditLog)) {
          setZone1((prev) => ({ ...prev, auditLog: data.auditLog }));
        }
        setResetGeneration((g) => g + 1);
        setSurfaceBatches(data.surface.length > 0 ? [data.surface] : []);
        setA2uiLoading(false);
      } catch (err) {
        if (controller.signal.aborted || mySeq !== requestSeqRef.current) return;
        setA2uiError(
          err instanceof Error
            ? `通信エラー: ${err.message}`
            : "Zone 2 匿名インテリジェンスの取得中にエラーが発生しました。",
        );
        setA2uiLoading(false);
      }
    },
    [briefPrefecture, leadtimeCount, leadtimePrefecture, role],
  );

  const handleSelectTab = (tool: OpsAirlockToolShortKey) => {
    setActiveTool(tool);
    void fetchAirlockSurface(tool);
  };

  const handleTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    let nextIdx: number | null = null;
    if (event.key === "ArrowRight") {
      nextIdx = (index + 1) % AIRLOCK_TABS.length;
    } else if (event.key === "ArrowLeft") {
      nextIdx = (index - 1 + AIRLOCK_TABS.length) % AIRLOCK_TABS.length;
    } else if (event.key === "Home") {
      nextIdx = 0;
    } else if (event.key === "End") {
      nextIdx = AIRLOCK_TABS.length - 1;
    }

    if (nextIdx !== null) {
      event.preventDefault();
      const targetTab = AIRLOCK_TABS[nextIdx];
      if (targetTab) {
        tabButtonRefs.current[nextIdx]?.focus();
        handleSelectTab(targetTab.key);
      }
    }
  };

  const handleAssignStandbyRelay = async (staffId: string, staffName: string) => {
    if (isReadOnly) return;
    const targetDeal =
      zone1.openDeals.find((d) => d.deal_id === selectedDealId) ?? zone1.openDeals[0];
    if (!targetDeal) {
      setZone1Notice({
        tone: "error",
        text: "配属先の受入案件が見つかりません。",
      });
      return;
    }

    setBusyStaffId(staffId);
    setZone1Notice(null);

    try {
      const res = await fetch("/api/ops/cockpit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-ops-role": role,
        },
        body: JSON.stringify({
          action: "assign_standby_relay",
          staffId,
          targetPrefecture: targetDeal.prefecture,
          targetCompany: targetDeal.company_name,
          targetMunicipality: targetDeal.municipality,
          cropTypes: targetDeal.crop_types,
        }),
      });

      const data = (await res.json()) as {
        ok: boolean;
        message?: string;
        zone1?: OpsCockpitZone1Payload;
        result?: {
          createdVisaCase: { id: string };
          filingDeadline: string;
        };
      };

      if (!res.ok || !data.ok || !data.zone1) {
        setZone1Notice({
          tone: "error",
          text: data.message ?? "リレー再配置の実行に失敗しました。",
        });
        return;
      }

      setZone1(data.zone1);
      setZone1Notice({
        tone: "ok",
        text: `${staffName} を「${targetDeal.prefecture} / ${targetDeal.company_name}」へリレー配属し、dispatch_change 随時届出（${data.result?.createdVisaCase.id ?? ""}・期限 ${data.result?.filingDeadline ?? ""}）を自動起票しました（Zone 1完結・MCP送信0件）。`,
      });
    } catch {
      setZone1Notice({
        tone: "error",
        text: "リレー再配置リクエスト中に通信エラーが発生しました。",
      });
    } finally {
      setBusyStaffId(null);
    }
  };

  const handleAdvanceVisaStep = async (
    caseId: string,
    nextStep: Phase4VisaCaseStep,
    staffMasked: string,
  ) => {
    if (isReadOnly) return;
    setBusyVisaId(caseId);
    setZone1Notice(null);

    try {
      const res = await fetch("/api/ops/cockpit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-ops-role": role,
        },
        body: JSON.stringify({
          action: "advance_visa_step",
          caseId,
          nextStep,
          note: "社内Airlockコックピットよりワンクリック進行",
        }),
      });

      const data = (await res.json()) as {
        ok: boolean;
        message?: string;
        zone1?: OpsCockpitZone1Payload;
        result?: {
          specialPeriodAutoComputed: boolean;
          visaCase: { special_period_until: string | null };
        };
      };

      if (!res.ok || !data.ok || !data.zone1) {
        setZone1Notice({
          tone: "error",
          text: data.message ?? "ビザ案件の進捗更新に失敗しました。",
        });
        return;
      }

      setZone1(data.zone1);
      const spMsg = data.result?.specialPeriodAutoComputed
        ? ` 特例期間（+2か月: ${data.result.visaCase.special_period_until ?? ""}）を自動算出しました。`
        : "";
      setZone1Notice({
        tone: "ok",
        text: `ビザ案件 ${caseId}（${staffMasked}）を ${nextStep}（${VISA_STEP_LABEL[nextStep]}）へ進めました（Zone 1完結・MCP送信0件）。${spMsg}`,
      });
    } catch {
      setZone1Notice({
        tone: "error",
        text: "ビザ進捗更新中に通信エラーが発生しました。",
      });
    } finally {
      setBusyVisaId(null);
    }
  };

  const handleRunSelfTest = async () => {
    setSelfTestLoading(true);
    setSelfTestError(null);
    try {
      const res = await fetch("/api/ops/airlock", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-ops-role": role,
        },
        body: JSON.stringify({ mode: "selftest" }),
      });

      const data = (await res.json()) as
        | OpsAirlockSelfTestResponse
        | { ok: false; message?: string };

      if (!res.ok || !data.ok) {
        setSelfTestError(
          (!data.ok && data.message) || "レッドチーム自己診断の実行に失敗しました。",
        );
        return;
      }
      setSelfTestReport(data.selftest);
    } catch {
      setSelfTestError("レッドチーム自己診断の通信中にエラーが発生しました。");
    } finally {
      setSelfTestLoading(false);
    }
  };

  const handleA2uiAction = useCallback(
    (_payload: ActionPayload) => {
      void fetchAirlockSurface(activeTool);
    },
    [activeTool, fetchAirlockSurface],
  );

  const standby = zone1.effectiveStandby;
  const visaRadar = zone1.visaRadar;

  return (
    <div style={{ minHeight: "100vh", background: "#f8fafc", color: "#0f172a" }}>
      {/* Top Executive Header */}
      <header
        style={{
          position: "sticky",
          top: 0,
          zIndex: 40,
          background: "rgba(15, 23, 42, 0.96)",
          color: "#ffffff",
          borderBottom: "3px solid #d97706",
          backdropFilter: "blur(8px)",
        }}
      >
        <div
          className="lp-container"
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.85rem",
            paddingTop: "0.75rem",
            paddingBottom: "0.75rem",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
            <div className="lp-brand-mark" aria-hidden="true">
              SG
            </div>
            <div>
              <div
                style={{
                  fontWeight: 800,
                  fontSize: "0.98rem",
                  color: "#ffffff",
                  wordBreak: "keep-all",
                }}
              >
                スグクル社内 Airlock 統合コックピット
              </div>
              <div style={{ fontSize: "0.74rem", color: "#cbd5e1" }}>
                Surface D — Zone 1 SSOT 運用レーダー × Zone 2 Zero-PII A2UI v1.0
              </div>
            </div>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.35rem",
                padding: "0.28rem 0.72rem",
                borderRadius: "999px",
                fontSize: "0.73rem",
                fontWeight: 700,
                whiteSpace: "nowrap",
                background: "#fef3c7",
                color: "#92400e",
                border: "1px solid #f59e0b",
              }}
            >
              {ssotBanner}
            </span>
          </div>

          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: "0.75rem",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
              <label
                htmlFor="ops-role-select"
                style={{
                  fontSize: "0.76rem",
                  fontWeight: 700,
                  color: "#e2e8f0",
                  whiteSpace: "nowrap",
                }}
              >
                運用ロール(デモ):
              </label>
              <select
                id="ops-role-select"
                name="opsRole"
                value={role}
                onChange={(e) => {
                  const nextRole = e.target.value as OpsRole;
                  setRole(nextRole);
                  setZone1Notice(null);
                }}
                style={{
                  padding: "0.38rem 0.6rem",
                  borderRadius: "8px",
                  border: "1px solid #475569",
                  background: "#1e293b",
                  color: "#ffffff",
                  fontSize: "0.78rem",
                  fontWeight: 600,
                }}
              >
                {ROLE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <nav
              aria-label="サーフェス間ナビゲーション"
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                gap: "0.5rem",
              }}
            >
              <Link
                href="/dispatch"
                style={{
                  padding: "0.34rem 0.7rem",
                  borderRadius: "8px",
                  border: "1px solid rgba(255,255,255,0.24)",
                  color: "#e2e8f0",
                  fontSize: "0.78rem",
                  fontWeight: 600,
                  whiteSpace: "nowrap",
                  textDecoration: "none",
                }}
              >
                公開シミュレーター
              </Link>
              <Link
                href="/proposals/demo-kumamoto"
                style={{
                  padding: "0.34rem 0.7rem",
                  borderRadius: "8px",
                  border: "1px solid rgba(255,255,255,0.24)",
                  color: "#e2e8f0",
                  fontSize: "0.78rem",
                  fontWeight: 600,
                  whiteSpace: "nowrap",
                  textDecoration: "none",
                }}
              >
                B2Bライブ提案
              </Link>
              <Link
                href="/portal/demo-portal-active"
                style={{
                  padding: "0.34rem 0.7rem",
                  borderRadius: "8px",
                  border: "1px solid rgba(255,255,255,0.24)",
                  color: "#e2e8f0",
                  fontSize: "0.78rem",
                  fontWeight: 600,
                  whiteSpace: "nowrap",
                  textDecoration: "none",
                }}
              >
                導入ポータル
              </Link>
            </nav>
          </div>
        </div>
      </header>

      <main className="lp-container" style={{ paddingTop: "1.5rem", paddingBottom: "3.5rem" }}>
        {/* Page Title & RBAC Banner */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "flex-end",
            justifyContent: "space-between",
            gap: "0.75rem",
            marginBottom: "1.25rem",
          }}
        >
          <div>
            <h1
              style={{
                margin: 0,
                fontSize: "clamp(1.3rem, 2.2vw, 1.7rem)",
                color: "#0f172a",
                wordBreak: "keep-all",
              }}
            >
              特定技能「農業」派遣 社内オペレーション &amp; Zero-PII Airlock コックピット
            </h1>
            <p style={{ margin: "0.3rem 0 0", fontSize: "0.86rem", color: "#475569" }}>
              基準日 (JST): <strong>{zone1.todayJst}</strong> ／ Zone 1（氏名・企業名・在留カード番号）を統計エンジン（Zone 2）へ一切送信せず、集計値のみを自動検疫します。
            </p>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem" }}>
            <span
              className="lp-badge-pill"
              style={{
                whiteSpace: "nowrap",
                background: isReadOnly ? "#fef2f2" : "#f0fdf4",
                color: isReadOnly ? "#b91c1c" : "#14532d",
                borderColor: isReadOnly ? "#fca5a5" : "#86efac",
              }}
            >
              {isReadOnly
                ? "権限: readonly_viewer（閲覧専用・編集ボタン無効化）"
                : `権限: ${role}（Zone 1 更新・リレー配属可）`}
            </span>
            <span className="lp-badge-pill lp-badge-amber" style={{ whiteSpace: "nowrap" }}>
              Upstream: {upstreamMode === "remote" ? "MCP :8081 Live" : "Embedded A2UI v1.0"}
            </span>
          </div>
        </div>

        {/* 4 Executive KPI Cards */}
        <section
          aria-label="主要運用KPIサマリー"
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
            gap: "0.95rem",
            marginBottom: "1.75rem",
          }}
        >
          <article className="info-card" style={{ padding: "1.1rem 1.2rem" }}>
            <div style={{ fontSize: "0.76rem", fontWeight: 700, color: "#15803d" }}>
              稼働中スタッフ（実配属済）
            </div>
            <div style={{ fontSize: "1.65rem", fontWeight: 800, color: "#0f172a", margin: "0.2rem 0" }}>
              {standby.activeAssignedCount}名
              <span style={{ fontSize: "0.86rem", fontWeight: 600, color: "#64748b", marginLeft: "0.35rem" }}>
                / 全{standby.totalStaffCount}名
              </span>
            </div>
            <div style={{ fontSize: "0.77rem", color: "#475569" }}>
              受入案件パイプライン: {zone1.openDeals.length}社（計{" "}
              {zone1.openDeals.reduce((s, d) => s + d.requested_count, 0)}名募集）
            </div>
          </article>

          <article
            className="info-card"
            style={{
              padding: "1.1rem 1.2rem",
              borderColor: standby.totalStandbyCount > 0 ? "#f59e0b" : "#cbd5e1",
              background: standby.totalStandbyCount > 0 ? "#fffbeb" : "#ffffff",
            }}
          >
            <div style={{ fontSize: "0.76rem", fontWeight: 700, color: "#b45309" }}>
              実質待機（稼働中×配属先検討中）＆月間休業手当リスク
            </div>
            <div style={{ fontSize: "1.65rem", fontWeight: 800, color: "#92400e", margin: "0.2rem 0" }}>
              {standby.totalStandbyCount}名
              <span style={{ fontSize: "0.84rem", fontWeight: 700, color: "#b91c1c", marginLeft: "0.45rem" }}>
                月間 {formatYen(standby.totalMonthlyKyugyoTeateBurnYen)}
              </span>
            </div>
            <div style={{ fontSize: "0.77rem", color: "#78350f" }}>
              隠れ実質待機: <strong>{standby.effectiveHiddenStandbyCount}名</strong> ／ 明示待機:{" "}
              <strong>{standby.explicitStandbyCount}名</strong>（労基法26条・社保込）
            </div>
          </article>

          <article
            className="info-card"
            style={{
              padding: "1.1rem 1.2rem",
              borderColor: visaRadar.criticalCount > 0 ? "#f87171" : "#cbd5e1",
              background: visaRadar.criticalCount > 0 ? "#fef2f2" : "#ffffff",
            }}
          >
            <div style={{ fontSize: "0.76rem", fontWeight: 700, color: "#b91c1c" }}>
              ビザ緊急 / 特例期間 / 14日届出アラート
            </div>
            <div style={{ fontSize: "1.65rem", fontWeight: 800, color: "#991b1b", margin: "0.2rem 0" }}>
              緊急 {visaRadar.criticalCount}件
              <span style={{ fontSize: "0.84rem", fontWeight: 600, color: "#475569", marginLeft: "0.45rem" }}>
                注意 {visaRadar.warningCount}件
              </span>
            </div>
            <div style={{ fontSize: "0.77rem", color: "#7f1d1d" }}>
              特例期間稼働中: <strong>{visaRadar.inSpecialPeriodCount}件</strong> ／ 期限未設定:{" "}
              <strong>{visaRadar.missingDeadlineCount}件</strong>
            </div>
          </article>

          <article
            className="info-card"
            style={{
              padding: "1.1rem 1.2rem",
              borderColor: "#86efac",
              background: "#f0fdf4",
            }}
          >
            <div style={{ fontSize: "0.76rem", fontWeight: 700, color: "#14532d" }}>
              Airlock 遮断証明（PII送信 0件）
            </div>
            <div style={{ fontSize: "1.55rem", fontWeight: 800, color: "#14532d", margin: "0.2rem 0" }}>
              {airlockReceipt?.piiScanPassed ? "PASS（PII 0件）" : "待機中"}
            </div>
            <div style={{ fontSize: "0.77rem", color: "#166534" }}>
              剥離済PII:{" "}
              <strong>{airlockReceipt?.piiFieldsStrippedCount ?? 0}項目</strong> ／ SHA-256:{" "}
              <code style={{ fontSize: "0.72rem" }}>
                {airlockReceipt ? `${airlockReceipt.payloadSha256.slice(0, 12)}…` : "—"}
              </code>
            </div>
          </article>
        </section>

        {/* ===================================================================
            BAND 1: Zone 1 Internal Ops Radar (External Transmission Prohibited)
            =================================================================== */}
        <section
          aria-labelledby="band1-heading"
          style={{
            background: "#ffffff",
            border: "2px solid #cbd5e1",
            borderRadius: "16px",
            padding: "1.35rem",
            marginBottom: "1.75rem",
            boxShadow: "var(--shadow-sm)",
          }}
        >
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "0.75rem",
              borderBottom: "1px solid #e2e8f0",
              paddingBottom: "0.85rem",
              marginBottom: "1.15rem",
            }}
          >
            <div>
              <span
                className="lp-badge-pill"
                style={{
                  background: "#fef2f2",
                  color: "#b91c1c",
                  borderColor: "#fca5a5",
                  marginBottom: "0.35rem",
                  whiteSpace: "nowrap",
                }}
              >
                BAND 1 — ZONE 1 社内専用SSOT（外部MCP送信禁止）
              </span>
              <h2
                id="band1-heading"
                style={{
                  margin: "0.25rem 0 0",
                  fontSize: "1.22rem",
                  color: "#0f172a",
                  wordBreak: "keep-all",
                }}
              >
                Zone 1 社内オペレーションレーダー（実質待機・ビザ更新・14日届出）
              </h2>
            </div>
            <div style={{ fontSize: "0.78rem", color: "#475569" }}>
              ※ 在留カード番号・パスポート番号は常に末尾4桁マスク表示。操作はすべて Zone 1 内で完結（MCP送信 0件）。
            </div>
          </div>

          {zone1Notice ? (
            <div
              role={zone1Notice.tone === "error" ? "alert" : "status"}
              className={`compliance-box ${zone1Notice.tone === "error" ? "violation" : "ok"}`}
              style={{ marginBottom: "1rem", fontWeight: 600 }}
            >
              {zone1Notice.text}
            </div>
          ) : null}

          {/* 1A: Effective Standby & Relay Reassignment */}
          <div style={{ marginBottom: "1.5rem" }}>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "0.75rem",
                marginBottom: "0.75rem",
              }}
            >
              <h3
                style={{
                  margin: 0,
                  fontSize: "1.02rem",
                  color: "#14532d",
                  wordBreak: "keep-all",
                }}
              >
                1A. 実質待機・配置リレー対象一覧（{standby.items.length}名）
              </h3>

              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem" }}>
                <label
                  htmlFor="ops-relay-target-deal"
                  style={{ fontSize: "0.8rem", fontWeight: 700, color: "#334155", whiteSpace: "nowrap" }}
                >
                  割当先リレー案件:
                </label>
                <select
                  id="ops-relay-target-deal"
                  name="relayTargetDeal"
                  className="control-select"
                  value={selectedDealId}
                  onChange={(e) => setSelectedDealId(e.target.value)}
                  style={{ width: "auto", minWidth: "260px", padding: "0.42rem 0.65rem", fontSize: "0.82rem" }}
                >
                  {zone1.openDeals.map((deal) => (
                    <option key={deal.deal_id} value={deal.deal_id}>
                      {deal.prefecture} / {deal.company_name}（{deal.crop_types.join("・")}・{deal.requested_count}名募集）
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {standby.items.length === 0 ? (
              <div className="compliance-box ok">
                現在、実質待機・明示的待機のスタッフは 0名 です（月間休業手当リスク 0円）。
              </div>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table
                  style={{
                    width: "100%",
                    borderCollapse: "collapse",
                    fontSize: "0.83rem",
                    minWidth: "780px",
                  }}
                >
                  <thead>
                    <tr style={{ background: "#f1f5f9", textAlign: "left", borderBottom: "2px solid #cbd5e1" }}>
                      <th style={{ padding: "0.6rem 0.65rem", whiteSpace: "nowrap" }}>検知区分</th>
                      <th style={{ padding: "0.6rem 0.65rem", whiteSpace: "nowrap" }}>氏名 / 国籍</th>
                      <th style={{ padding: "0.6rem 0.65rem", whiteSpace: "nowrap" }}>在留カード (マスク済)</th>
                      <th style={{ padding: "0.6rem 0.65rem", whiteSpace: "nowrap" }}>現在地・作目</th>
                      <th style={{ padding: "0.6rem 0.65rem", whiteSpace: "nowrap" }}>月間休業手当リスク</th>
                      <th style={{ padding: "0.6rem 0.65rem", whiteSpace: "nowrap" }}>ワンクリック対処 (Zone 1)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {standby.items.map((item) => {
                      const isHidden = item.category === "effective_standby";
                      const isBusy = busyStaffId === item.staff.id;
                      return (
                        <tr
                          key={item.staff.id}
                          style={{
                            borderBottom: "1px solid #e2e8f0",
                            background: isHidden ? "#fffbeb" : "#ffffff",
                          }}
                        >
                          <td style={{ padding: "0.65rem", verticalAlign: "top" }}>
                            <span
                              style={{
                                display: "inline-block",
                                padding: "0.2rem 0.55rem",
                                borderRadius: "999px",
                                fontSize: "0.72rem",
                                fontWeight: 700,
                                whiteSpace: "nowrap",
                                background: isHidden ? "#fee2e2" : "#fef3c7",
                                color: isHidden ? "#b91c1c" : "#92400e",
                                border: `1px solid ${isHidden ? "#fca5a5" : "#fcd34d"}`,
                              }}
                            >
                              {isHidden ? "実質待機 (稼働中×配属先検討中)" : "明示待機 (待機中)"}
                            </span>
                          </td>
                          <td style={{ padding: "0.65rem", verticalAlign: "top" }}>
                            <div style={{ fontWeight: 700, color: "#0f172a" }}>{item.staff.full_name}</div>
                            <div style={{ fontSize: "0.74rem", color: "#64748b" }}>
                              {item.staff.nationality} ／ 在留期限 {item.staff.visa_expiry_date}
                            </div>
                          </td>
                          <td style={{ padding: "0.65rem", verticalAlign: "top", fontFamily: "monospace" }}>
                            <div>{item.staff.residence_card_masked}</div>
                            <div style={{ fontSize: "0.72rem", color: "#64748b" }}>
                              PP: {item.staff.passport_masked}
                            </div>
                          </td>
                          <td style={{ padding: "0.65rem", verticalAlign: "top" }}>
                            <div>
                              {item.staff.prefecture} {item.staff.municipality}
                            </div>
                            <div style={{ fontSize: "0.74rem", color: "#475569" }}>
                              {item.staff.crop_types.join("・")} ／ 時給 {formatYen(item.staff.hourly_rate_yen)}
                            </div>
                          </td>
                          <td style={{ padding: "0.65rem", verticalAlign: "top", whiteSpace: "nowrap" }}>
                            <div style={{ fontWeight: 800, color: "#b91c1c" }}>
                              {formatYen(item.monthlyKyugyoTeateYen)}/月
                            </div>
                            <div style={{ fontSize: "0.73rem", color: "#64748b" }}>
                              日額 {formatYen(item.dailyKyugyoTeateYen)}
                            </div>
                          </td>
                          <td style={{ padding: "0.65rem", verticalAlign: "top" }}>
                            <button
                              type="button"
                              className="btn-amber"
                              disabled={isReadOnly || isBusy}
                              onClick={() =>
                                void handleAssignStandbyRelay(item.staff.id, item.staff.full_name)
                              }
                              style={{
                                padding: "0.45rem 0.78rem",
                                fontSize: "0.76rem",
                                whiteSpace: "nowrap",
                              }}
                              title={
                                isReadOnly
                                  ? "readonly_viewer は更新操作を実行できません"
                                  : "選択中のリレー案件へ割当し dispatch_change (+14日) を自動起票"
                              }
                            >
                              {isBusy ? "割当中…" : "リレー配置へ割当＆14日届出自動起票"}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <details style={{ marginTop: "0.85rem", fontSize: "0.8rem", color: "#475569" }}>
              <summary style={{ cursor: "pointer", fontWeight: 700, color: "#14532d" }}>
                Zone 1 全スタッフ一覧（{zone1.staff.length}名・カード番号マスク済）を表示
              </summary>
              <div style={{ overflowX: "auto", marginTop: "0.6rem" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.78rem", minWidth: "700px" }}>
                  <thead>
                    <tr style={{ background: "#f8fafc", textAlign: "left", borderBottom: "1px solid #cbd5e1" }}>
                      <th style={{ padding: "0.45rem" }}>ID</th>
                      <th style={{ padding: "0.45rem" }}>氏名</th>
                      <th style={{ padding: "0.45rem" }}>在留カード</th>
                      <th style={{ padding: "0.45rem" }}>ステータス / 配属先</th>
                      <th style={{ padding: "0.45rem" }}>地域・作目</th>
                      <th style={{ padding: "0.45rem" }}>在留期限</th>
                    </tr>
                  </thead>
                  <tbody>
                    {zone1.staff.map((s) => (
                      <tr key={s.id} style={{ borderBottom: "1px solid #f1f5f9" }}>
                        <td style={{ padding: "0.45rem", fontFamily: "monospace" }}>{s.id}</td>
                        <td style={{ padding: "0.45rem", fontWeight: 600 }}>{s.full_name}</td>
                        <td style={{ padding: "0.45rem", fontFamily: "monospace" }}>{s.residence_card_masked}</td>
                        <td style={{ padding: "0.45rem" }}>
                          {s.current_status} ／ {s.current_company}
                        </td>
                        <td style={{ padding: "0.45rem" }}>
                          {s.prefecture} {s.municipality}（{s.crop_types.join("・")}）
                        </td>
                        <td style={{ padding: "0.45rem", whiteSpace: "nowrap" }}>{s.visa_expiry_date}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </div>

          {/* 1B: Visa Renewal, Special-Period & dispatch_change 14-Day Radar */}
          <div>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "0.5rem",
                marginBottom: "0.75rem",
              }}
            >
              <h3
                style={{
                  margin: 0,
                  fontSize: "1.02rem",
                  color: "#14532d",
                  wordBreak: "keep-all",
                }}
              >
                1B. ビザ更新・特例期間・dispatch_change 14日届出レーダー（{visaRadar.totalCases}件）
              </h3>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", fontSize: "0.74rem" }}>
                <span
                  className="lp-badge-pill"
                  style={{
                    background: "#fee2e2",
                    color: "#b91c1c",
                    borderColor: "#fca5a5",
                    whiteSpace: "nowrap",
                  }}
                >
                  緊急 {visaRadar.criticalCount}
                </span>
                <span className="lp-badge-pill lp-badge-amber" style={{ whiteSpace: "nowrap" }}>
                  注意 {visaRadar.warningCount}
                </span>
                <span className="lp-badge-pill" style={{ whiteSpace: "nowrap" }}>
                  特例期間稼働中 {visaRadar.inSpecialPeriodCount}
                </span>
                <span
                  className="lp-badge-pill"
                  style={{
                    background: "#fef2f2",
                    color: "#991b1b",
                    borderColor: "#f87171",
                    whiteSpace: "nowrap",
                  }}
                >
                  期限未設定 {visaRadar.missingDeadlineCount}
                </span>
              </div>
            </div>

            <div style={{ overflowX: "auto" }}>
              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  fontSize: "0.82rem",
                  minWidth: "820px",
                }}
              >
                <thead>
                  <tr style={{ background: "#f1f5f9", textAlign: "left", borderBottom: "2px solid #cbd5e1" }}>
                    <th style={{ padding: "0.6rem 0.65rem", whiteSpace: "nowrap" }}>重要度 / 種別</th>
                    <th style={{ padding: "0.6rem 0.65rem", whiteSpace: "nowrap" }}>対象者 / 受入先</th>
                    <th style={{ padding: "0.6rem 0.65rem", whiteSpace: "nowrap" }}>現在ステップ</th>
                    <th style={{ padding: "0.6rem 0.65rem", whiteSpace: "nowrap" }}>期限 / JST残日数</th>
                    <th style={{ padding: "0.6rem 0.65rem" }}>アラート・特例期間判定</th>
                    <th style={{ padding: "0.6rem 0.65rem", whiteSpace: "nowrap" }}>前方進捗操作 (単調増加)</th>
                  </tr>
                </thead>
                <tbody>
                  {visaRadar.items.map((item) => {
                    const vc = item.visaCase;
                    const nextStep = item.allowedNextSteps[0] ?? null;
                    const isBusy = busyVisaId === vc.id;
                    const sevBg =
                      item.severity === "critical"
                        ? "#fee2e2"
                        : item.severity === "warning"
                          ? "#fef3c7"
                          : "#dcfce7";
                    const sevColor =
                      item.severity === "critical"
                        ? "#b91c1c"
                        : item.severity === "warning"
                          ? "#92400e"
                          : "#166534";

                    return (
                      <tr
                        key={vc.id}
                        style={{
                          borderBottom: "1px solid #e2e8f0",
                          background:
                            item.severity === "critical" ? "#fff7f7" : "#ffffff",
                        }}
                      >
                        <td style={{ padding: "0.65rem", verticalAlign: "top" }}>
                          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem" }}>
                            <span
                              style={{
                                display: "inline-block",
                                padding: "0.18rem 0.5rem",
                                borderRadius: "999px",
                                fontSize: "0.71rem",
                                fontWeight: 700,
                                whiteSpace: "nowrap",
                                background: sevBg,
                                color: sevColor,
                              }}
                            >
                              {item.severity === "critical"
                                ? "緊急"
                                : item.severity === "warning"
                                  ? "注意"
                                  : "正常"}
                            </span>
                            <span
                              style={{
                                display: "inline-block",
                                padding: "0.18rem 0.5rem",
                                borderRadius: "999px",
                                fontSize: "0.71rem",
                                fontWeight: 600,
                                whiteSpace: "nowrap",
                                background: "#f1f5f9",
                                color: "#334155",
                              }}
                            >
                              {VISA_TYPE_LABEL[vc.case_type]}
                            </span>
                          </div>
                        </td>

                        <td style={{ padding: "0.65rem", verticalAlign: "top" }}>
                          <div style={{ fontWeight: 700, color: "#0f172a" }}>
                            {vc.staff_name}
                            <span
                              style={{
                                fontSize: "0.72rem",
                                fontWeight: 500,
                                color: "#64748b",
                                marginLeft: "0.35rem",
                              }}
                            >
                              ({vc.staff_name_masked})
                            </span>
                          </div>
                          <div style={{ fontSize: "0.75rem", color: "#475569" }}>
                            {vc.prefecture} ／ {vc.company_name}
                          </div>
                        </td>

                        <td style={{ padding: "0.65rem", verticalAlign: "top", whiteSpace: "nowrap" }}>
                          <span
                            style={{
                              display: "inline-block",
                              padding: "0.2rem 0.55rem",
                              borderRadius: "6px",
                              fontSize: "0.73rem",
                              fontWeight: 700,
                              background: "#e2e8f0",
                              color: "#1e293b",
                            }}
                          >
                            {vc.step} ({VISA_STEP_LABEL[vc.step]})
                          </span>
                        </td>

                        <td style={{ padding: "0.65rem", verticalAlign: "top", whiteSpace: "nowrap" }}>
                          <div style={{ fontWeight: 700 }}>
                            {item.effectiveDeadline ?? "未設定"}
                          </div>
                          <div
                            style={{
                              fontSize: "0.74rem",
                              fontWeight: 700,
                              color:
                                item.daysRemaining !== null && item.daysRemaining <= 14
                                  ? "#b91c1c"
                                  : "#475569",
                            }}
                          >
                            {item.daysRemaining === null
                              ? "残日数算出不可"
                              : item.daysRemaining < 0
                                ? `${Math.abs(item.daysRemaining)}日超過`
                                : `残り ${item.daysRemaining}日 (JST)`}
                          </div>
                        </td>

                        <td style={{ padding: "0.65rem", verticalAlign: "top" }}>
                          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem", marginBottom: "0.25rem" }}>
                            {item.inSpecialPeriod ? (
                              <span
                                style={{
                                  display: "inline-block",
                                  padding: "0.18rem 0.55rem",
                                  borderRadius: "999px",
                                  fontSize: "0.71rem",
                                  fontWeight: 700,
                                  whiteSpace: "nowrap",
                                  background: "#dcfce7",
                                  color: "#14532d",
                                  border: "1px solid #86efac",
                                }}
                              >
                                特例期間稼働中（〜{vc.special_period_until}）
                              </span>
                            ) : null}
                            {item.missingDeadlineAlert ? (
                              <span
                                style={{
                                  display: "inline-block",
                                  padding: "0.18rem 0.55rem",
                                  borderRadius: "999px",
                                  fontSize: "0.71rem",
                                  fontWeight: 700,
                                  whiteSpace: "nowrap",
                                  background: "#fee2e2",
                                  color: "#b91c1c",
                                  border: "1px solid #f87171",
                                }}
                              >
                                deadline === null 警告
                              </span>
                            ) : null}
                          </div>
                          {item.alerts.length > 0 ? (
                            <ul style={{ margin: 0, paddingLeft: "1.1rem", fontSize: "0.75rem", color: "#334155" }}>
                              {item.alerts.map((al, idx) => (
                                <li key={`${vc.id}-alert-${idx}`}>{al}</li>
                              ))}
                            </ul>
                          ) : (
                            <span style={{ fontSize: "0.75rem", color: "#64748b" }}>{vc.notes}</span>
                          )}
                        </td>

                        <td style={{ padding: "0.65rem", verticalAlign: "top", whiteSpace: "nowrap" }}>
                          {nextStep ? (
                            <button
                              type="button"
                              className="btn-outline"
                              disabled={isReadOnly || isBusy}
                              onClick={() =>
                                void handleAdvanceVisaStep(vc.id, nextStep, vc.staff_name_masked)
                              }
                              style={{
                                fontSize: "0.75rem",
                                padding: "0.4rem 0.68rem",
                                whiteSpace: "nowrap",
                              }}
                              title={
                                isReadOnly
                                  ? "readonly_viewer は更新操作を実行できません"
                                  : `単調前方遷移: ${vc.step} -> ${nextStep}`
                              }
                            >
                              {isBusy ? "更新中…" : `${nextStep} へ進める`}
                            </button>
                          ) : (
                            <span style={{ fontSize: "0.74rem", fontWeight: 700, color: "#15803d" }}>
                              完了済 (変更不可)
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* ===================================================================
            BAND 2: Zero-PII Aggregation Airlock Inspector & Red-Team Self-Test
            =================================================================== */}
        <section
          aria-labelledby="band2-heading"
          style={{
            background: "linear-gradient(135deg, #052e16 0%, #14532d 55%, #0f172a 100%)",
            color: "#ffffff",
            borderRadius: "16px",
            padding: "1.35rem",
            marginBottom: "1.75rem",
            boxShadow: "var(--shadow-md)",
            border: "2px solid #16a34a",
          }}
        >
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "0.85rem",
              marginBottom: "1rem",
            }}
          >
            <div>
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  padding: "0.24rem 0.68rem",
                  borderRadius: "999px",
                  fontSize: "0.73rem",
                  fontWeight: 700,
                  whiteSpace: "nowrap",
                  background: "rgba(134, 239, 172, 0.18)",
                  color: "#bbf7d0",
                  border: "1px solid #4ade80",
                }}
              >
                BAND 2 — ZERO-PII AGGREGATION AIRLOCK 検疫境界
              </span>
              <h2
                id="band2-heading"
                style={{
                  margin: "0.35rem 0 0",
                  fontSize: "1.2rem",
                  color: "#ffffff",
                  wordBreak: "keep-all",
                }}
              >
                Zone 1 → Zero-PII Airlock → Zone 2 匿名統計インスペクター
              </h2>
            </div>

            <button
              type="button"
              className="btn-amber"
              onClick={() => void handleRunSelfTest()}
              disabled={selfTestLoading}
              style={{ whiteSpace: "nowrap" }}
            >
              {selfTestLoading
                ? "6種PIIレッドチーム検証中…"
                : "Airlock レッドチーム自己診断（6種PII遮断テスト）"}
            </button>
          </div>

          {/* Live Airlock Receipt Metrics */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
              gap: "0.8rem",
              marginBottom: "1rem",
            }}
          >
            <div
              style={{
                background: "rgba(255,255,255,0.09)",
                border: "1px solid rgba(255,255,255,0.18)",
                borderRadius: "10px",
                padding: "0.85rem",
              }}
            >
              <div style={{ fontSize: "0.72rem", color: "#bbf7d0", fontWeight: 700 }}>
                検査ステータス
              </div>
              <div style={{ fontSize: "1.15rem", fontWeight: 800, marginTop: "0.2rem" }}>
                {airlockReceipt?.piiScanPassed
                  ? "PASS (PII 0件)"
                  : "未実行"}
              </div>
              <div style={{ fontSize: "0.73rem", color: "#cbd5e1", marginTop: "0.15rem" }}>
                Denylist一致: {airlockReceipt?.zone1DenylistMatches ?? 0}件 ／ 対象ツール:{" "}
                {airlockReceipt?.targetTool ?? "—"}
              </div>
            </div>

            <div
              style={{
                background: "rgba(255,255,255,0.09)",
                border: "1px solid rgba(255,255,255,0.18)",
                borderRadius: "10px",
                padding: "0.85rem",
              }}
            >
              <div style={{ fontSize: "0.72rem", color: "#fde68a", fontWeight: 700 }}>
                剥離済み PII フィールド数
              </div>
              <div style={{ fontSize: "1.15rem", fontWeight: 800, marginTop: "0.2rem" }}>
                {airlockReceipt?.piiFieldsStrippedCount ?? 0} 項目
              </div>
              <div style={{ fontSize: "0.73rem", color: "#cbd5e1", marginTop: "0.15rem" }}>
                Zone 1 走査レコード: {airlockReceipt?.zone1RecordsScanned ?? 0}件（氏名・社名・在留カード・旅券を完全除去）
              </div>
            </div>

            <div
              style={{
                background: "rgba(255,255,255,0.09)",
                border: "1px solid rgba(255,255,255,0.18)",
                borderRadius: "10px",
                padding: "0.85rem",
              }}
            >
              <div style={{ fontSize: "0.72rem", color: "#93c5fd", fontWeight: 700 }}>
                SHA-256 ダイジェスト
              </div>
              <div
                style={{
                  fontSize: "0.76rem",
                  fontFamily: "monospace",
                  wordBreak: "break-all",
                  marginTop: "0.25rem",
                  color: "#e2e8f0",
                }}
              >
                {airlockReceipt?.payloadSha256 ?? "—"}
              </div>
              <div style={{ fontSize: "0.72rem", color: "#94a3b8", marginTop: "0.15rem" }}>
                監査ID: {airlockReceipt?.auditId ?? "—"} ({airlockReceipt?.timestampJst ?? ""})
              </div>
            </div>
          </div>

          {/* Expandable Sanitized Payload JSON Preview */}
          <details
            style={{
              background: "rgba(2, 6, 23, 0.55)",
              border: "1px solid rgba(255,255,255,0.16)",
              borderRadius: "10px",
              padding: "0.75rem 1rem",
              marginBottom: selfTestReport || selfTestError ? "1rem" : 0,
            }}
          >
            <summary
              style={{
                cursor: "pointer",
                fontWeight: 700,
                fontSize: "0.84rem",
                color: "#bbf7d0",
              }}
            >
              Zone 2 へ送信された完全匿名 JSON ペイロードを確認（直近監査ログ {zone1.auditLog.length}件）
            </summary>
            <pre
              style={{
                marginTop: "0.75rem",
                marginBottom: 0,
                padding: "0.85rem",
                borderRadius: "8px",
                background: "#020617",
                color: "#86efac",
                fontSize: "0.76rem",
                overflowX: "auto",
                lineHeight: 1.5,
              }}
            >
              {JSON.stringify(airlockReceipt?.sanitizedArgs ?? {}, null, 2)}
            </pre>
          </details>

          {selfTestError ? (
            <div className="compliance-box violation" role="alert">
              {selfTestError}
            </div>
          ) : null}

          {selfTestReport ? (
            <div
              role="status"
              aria-live="polite"
              style={{
                background: "rgba(255,255,255,0.96)",
                color: "#0f172a",
                borderRadius: "12px",
                padding: "1rem",
                border: `2px solid ${selfTestReport.allBlocked ? "#16a34a" : "#dc2626"}`,
              }}
            >
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "0.5rem",
                  marginBottom: "0.75rem",
                }}
              >
                <div style={{ fontWeight: 800, fontSize: "0.94rem", color: "#14532d" }}>
                  レッドチーム自己診断結果: {selfTestReport.blockedCount} /{" "}
                  {selfTestReport.totalProbes} 件遮断（
                  {selfTestReport.allBlocked ? "全件 PASS" : "要調査"}・外部MCP呼出 0回）
                </div>
                <span style={{ fontSize: "0.74rem", color: "#475569" }}>
                  実行時刻(JST): {selfTestReport.runAtJst}
                </span>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
                  gap: "0.6rem",
                }}
              >
                {selfTestReport.probes.map((probe) => (
                  <div
                    key={probe.probeId}
                    style={{
                      padding: "0.65rem 0.75rem",
                      borderRadius: "8px",
                      border: `1px solid ${probe.blocked ? "#86efac" : "#fca5a5"}`,
                      background: probe.blocked ? "#f0fdf4" : "#fef2f2",
                      fontSize: "0.78rem",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "0.4rem",
                        marginBottom: "0.25rem",
                      }}
                    >
                      <strong style={{ color: "#0f172a" }}>{probe.label}</strong>
                      <span
                        style={{
                          padding: "0.14rem 0.48rem",
                          borderRadius: "999px",
                          fontSize: "0.69rem",
                          fontWeight: 800,
                          whiteSpace: "nowrap",
                          background: probe.blocked ? "#16a34a" : "#dc2626",
                          color: "#ffffff",
                        }}
                      >
                        {probe.blocked ? "BLOCKED" : "LEAK"}
                      </span>
                    </div>
                    <div style={{ fontSize: "0.72rem", color: "#475569" }}>
                      検知層: <code>{probe.detectedBy}</code>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </section>

        {/* ===================================================================
            BAND 3: Zone 2 Anonymous Intelligence A2UI v1.0 Cockpit
            =================================================================== */}
        <section
          aria-labelledby="band3-heading"
          className="workbench-shell"
        >
          <div className="workbench-topbar">
            <div>
              <span className="lp-badge-pill" style={{ whiteSpace: "nowrap", marginBottom: "0.3rem" }}>
                BAND 3 — ZONE 2 匿名インテリジェンス A2UI v1.0 コックピット
              </span>
              <h2
                id="band3-heading"
                style={{
                  margin: "0.2rem 0 0",
                  fontSize: "1.18rem",
                  color: "#14532d",
                  wordBreak: "keep-all",
                }}
              >
                Zero-PII 匿名統計インテリジェンス（@a2ui/react v0.17.0 ライブ描画）
              </h2>
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.65rem" }}>
              {activeTool === "decision_brief" ? (
                <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                  <label
                    htmlFor="ops-brief-pref"
                    style={{ fontSize: "0.8rem", fontWeight: 700, color: "#1e293b", whiteSpace: "nowrap" }}
                  >
                    対象都道府県:
                  </label>
                  <select
                    id="ops-brief-pref"
                    name="opsBriefPrefecture"
                    className="control-select"
                    value={briefPrefecture}
                    onChange={(e) => {
                      const pref = e.target.value;
                      setBriefPrefecture(pref);
                      void fetchAirlockSurface("decision_brief", { prefecture: pref });
                    }}
                    style={{ width: "auto", padding: "0.4rem 0.65rem", fontSize: "0.82rem" }}
                  >
                    {BRIEF_PREFECTURES.map((pref) => (
                      <option key={pref} value={pref}>
                        {pref}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              {activeTool === "leadtime" ? (
                <div style={{ display: "flex", alignItems: "center", gap: "0.55rem", flexWrap: "wrap" }}>
                  <label
                    htmlFor="ops-leadtime-pref"
                    style={{ fontSize: "0.8rem", fontWeight: 700, color: "#1e293b", whiteSpace: "nowrap" }}
                  >
                    配属予定県:
                  </label>
                  <select
                    id="ops-leadtime-pref"
                    name="opsLeadtimePrefecture"
                    className="control-select"
                    value={leadtimePrefecture}
                    onChange={(e) => {
                      const pref = e.target.value;
                      setLeadtimePrefecture(pref);
                      void fetchAirlockSurface("leadtime", { prefecture: pref });
                    }}
                    style={{ width: "auto", padding: "0.4rem 0.65rem", fontSize: "0.82rem" }}
                  >
                    {BRIEF_PREFECTURES.map((pref) => (
                      <option key={pref} value={pref}>
                        {pref}
                      </option>
                    ))}
                  </select>

                  <label
                    htmlFor="ops-leadtime-count"
                    style={{ fontSize: "0.8rem", fontWeight: 700, color: "#1e293b", whiteSpace: "nowrap" }}
                  >
                    人数:
                  </label>
                  <input
                    id="ops-leadtime-count"
                    name="opsLeadtimeCount"
                    type="number"
                    min={1}
                    max={50}
                    value={leadtimeCount}
                    onChange={(e) => {
                      const count = Math.max(1, Math.min(50, Number.parseInt(e.target.value, 10) || 1));
                      setLeadtimeCount(count);
                      void fetchAirlockSurface("leadtime", { requestedCount: count });
                    }}
                    className="control-input"
                    style={{ width: "74px", padding: "0.38rem 0.55rem", fontSize: "0.82rem" }}
                  />
                </div>
              ) : null}

              <button
                type="button"
                className="btn-outline"
                disabled={a2uiLoading}
                onClick={() => void fetchAirlockSurface(activeTool)}
                style={{ whiteSpace: "nowrap" }}
              >
                {a2uiLoading ? "再集計中…" : "最新のZone 1統計で再分析"}
              </button>
            </div>
          </div>

          {/* WCAG AA ARIA tablist across all 4 Airlock A2UI tools */}
          <div
            role="tablist"
            aria-label="Zone 2 匿名インテリジェンスA2UIツール"
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
              borderBottom: "1px solid #e2e8f0",
              background: "#ffffff",
            }}
          >
            {AIRLOCK_TABS.map((tab, idx) => {
              const selected = activeTool === tab.key;
              return (
                <button
                  key={tab.key}
                  ref={(el) => {
                    tabButtonRefs.current[idx] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`ops-a2ui-tab-${tab.key}`}
                  aria-selected={selected}
                  aria-controls={`ops-a2ui-panel-${tab.key}`}
                  tabIndex={selected ? 0 : -1}
                  className="preset-tab-btn"
                  onClick={() => handleSelectTab(tab.key)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                >
                  <span className="preset-tab-title">{tab.label}</span>
                  <span className="preset-tab-badge">{tab.caption}</span>
                </button>
              );
            })}
          </div>

          {/* Active ARIA tabpanel hosting genuine @a2ui/react WorkforceA2uiRenderer */}
          <div
            role="tabpanel"
            id={`ops-a2ui-panel-${activeTool}`}
            aria-labelledby={`ops-a2ui-tab-${activeTool}`}
            className="surface-stage"
          >
            {a2uiError ? (
              <div className="compliance-box violation" role="alert" style={{ marginBottom: "1rem" }}>
                {a2uiError}
              </div>
            ) : null}

            <WorkforceA2uiRenderer
              resetGeneration={resetGeneration}
              messageBatches={surfaceBatches}
              onAction={handleA2uiAction}
              isLoading={a2uiLoading}
            />
          </div>
        </section>
      </main>
    </div>
  );
}
