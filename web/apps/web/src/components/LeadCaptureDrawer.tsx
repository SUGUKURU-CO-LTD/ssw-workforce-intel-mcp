"use client";

/**
 * Zone 1 Isolated Lead Capture Drawer (`LeadCaptureDrawer.tsx`).
 *
 * - Automatically disables form submission whenever `minWageViolation === true`!
 * - Submits contact details ONLY to `POST /api/leads` (Zone 1 CRM boundary) —
 *   NEVER sends contact PII to `/api/a2ui/*` or `/mcp`.
 */

import React, { useEffect, useRef, useState } from "react";

export interface SimulationLeadSnapshot {
  prefecture: string;
  hourlyRateYen: number;
  minWage2026Yen: number;
  minWageViolation: boolean;
  headcount: number;
  recommendedTrack: string;
  recommendedBillingRateYen?: number;
  cropTypes?: string[];
}

export interface LeadCaptureDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  snapshot: SimulationLeadSnapshot;
  onAutoFixMinWage: () => void;
}

export function LeadCaptureDrawer({
  isOpen,
  onClose,
  snapshot,
  onAutoFixMinWage,
}: LeadCaptureDrawerProps): React.JSX.Element | null {
  const [companyName, setCompanyName] = useState("");
  const [contactName, setContactName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [resultMsg, setResultMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const companyInputRef = useRef<HTMLInputElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef<boolean>(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const isBlocked =
    snapshot.minWageViolation || snapshot.hourlyRateYen < snapshot.minWage2026Yen;

  // Manage reopen reset, initial focus move, focus restoration on close, and Escape-to-close
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      previousFocusRef.current =
        typeof document !== "undefined" && document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      setResultMsg(null);
      const focusTarget =
        !isBlocked && companyInputRef.current ? companyInputRef.current : closeButtonRef.current;
      focusTarget?.focus();
    } else if (!isOpen && wasOpenRef.current) {
      previousFocusRef.current?.focus();
      previousFocusRef.current = null;
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, isBlocked]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isBlocked) return;

    setSubmitting(true);
    setResultMsg(null);
    try {
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyName,
          contactName,
          email,
          ...(phone.trim() ? { phone: phone.trim() } : {}),
          prefecture: snapshot.prefecture,
          ...(notes.trim() ? { notes: notes.trim() } : {}),
          simulationSnapshot: {
            hourlyRateYen: snapshot.hourlyRateYen,
            minWage2026Yen: snapshot.minWage2026Yen,
            minWageViolation: snapshot.minWageViolation,
            headcount: snapshot.headcount,
            recommendedTrack: snapshot.recommendedTrack,
            ...(snapshot.recommendedBillingRateYen !== undefined
              ? { recommendedBillingRateYen: snapshot.recommendedBillingRateYen }
              : {}),
            ...(snapshot.cropTypes ? { cropTypes: snapshot.cropTypes } : {}),
          },
        }),
      });

      const body = (await res.json()) as { message?: string; leadId?: string };
      if (!res.ok) {
        setResultMsg({
          ok: false,
          text: body.message ?? `送信エラー (HTTP ${res.status})`,
        });
      } else {
        setResultMsg({
          ok: true,
          text: `${body.message ?? "受付完了"}（受付番号: ${body.leadId ?? "発行済"}）`,
        });
      }
    } catch {
      setResultMsg({
        ok: false,
        text: "通信エラーが発生しました。時間をおいて再度お試しください。",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lead-drawer-title"
    >
      <div className="drawer-panel">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <span className="lp-badge-pill">Zone 1 顧客情報隔離フォーム</span>
            <h2 id="lead-drawer-title" style={{ margin: "0.4rem 0 0", fontSize: "1.2rem" }}>
              試算条件を添付して正式見積・受入相談
            </h2>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            className="btn-outline"
            onClick={onClose}
          >
            閉じる
          </button>
        </div>

        <div
          style={{
            background: "#f8fafc",
            border: "1px solid #e2e8f0",
            borderRadius: "10px",
            padding: "0.85rem",
            fontSize: "0.82rem",
          }}
        >
          <strong>添付される匿名試算スナップショット:</strong>
          <div style={{ marginTop: "0.35rem", color: "#334155" }}>
            配属予定地: <strong>{snapshot.prefecture}</strong> ／ 希望人数:{" "}
            <strong>{snapshot.headcount}名</strong> ／ 設定時給:{" "}
            <strong>{snapshot.hourlyRateYen.toLocaleString("ja-JP")}円/時</strong>（FY2026最賃{" "}
            {snapshot.minWage2026Yen.toLocaleString("ja-JP")}円/時）
            {snapshot.recommendedBillingRateYen ? (
              <>
                {" "}
                ／ 推奨請求単価 B*:{" "}
                <strong>{snapshot.recommendedBillingRateYen.toLocaleString("ja-JP")}円/時</strong>
              </>
            ) : null}
          </div>
        </div>

        {isBlocked ? (
          <div className="compliance-box violation" role="alert">
            <strong>【送信ロック中】令和8年度（FY2026）地域別最低賃金未満</strong>
            <p style={{ margin: "0.35rem 0 0.6rem" }}>
              設定時給（{snapshot.hourlyRateYen.toLocaleString("ja-JP")}円）が{snapshot.prefecture}
              の最低賃金（{snapshot.minWage2026Yen.toLocaleString("ja-JP")}
              円）を下回っているため、法令遵守ガードによりお見積り依頼は送信できません。
            </p>
            <button type="button" className="btn-primary" onClick={onAutoFixMinWage}>
              最低賃金（{snapshot.minWage2026Yen.toLocaleString("ja-JP")}円）へワンクリック補正
            </button>
          </div>
        ) : null}

        <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
          <div className="control-group">
            <label htmlFor="lead-company">農業法人名・農園名・JA名 *</label>
            <input
              ref={companyInputRef}
              id="lead-company"
              className="control-input"
              required
              disabled={isBlocked || submitting}
              placeholder="例: 株式会社ひなたアグリファーム"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
            />
          </div>

          <div className="control-group">
            <label htmlFor="lead-contact">ご担当者氏名 *</label>
            <input
              id="lead-contact"
              className="control-input"
              required
              disabled={isBlocked || submitting}
              placeholder="例: 農園 太郎"
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
            />
          </div>

          <div className="control-group">
            <label htmlFor="lead-email">メールアドレス *</label>
            <input
              id="lead-email"
              type="email"
              className="control-input"
              required
              disabled={isBlocked || submitting}
              placeholder="info@example-farm.jp"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          <div className="control-group">
            <label htmlFor="lead-phone">お電話番号（任意）</label>
            <input
              id="lead-phone"
              type="tel"
              className="control-input"
              disabled={isBlocked || submitting}
              placeholder="0985-00-0000"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </div>

          <div className="control-group">
            <label htmlFor="lead-notes">作目・ハウス面積・宿舎状況などのご相談メモ（任意）</label>
            <textarea
              id="lead-notes"
              className="control-input"
              rows={3}
              disabled={isBlocked || submitting}
              placeholder="例: 冬春ピーマン40a、空き社員寮2室あり。3月定植に間に合わせたい"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          <p style={{ margin: 0, fontSize: "0.74rem", color: "#64748b" }}>
            ※ご入力いただいた連絡先情報は Zone 1（顧客管理基盤）でのみ厳重に保護され、統計MCPサーバーや外部AIモデルへは一切送信されません（Zero-PII Airlock設計）。
          </p>

          {resultMsg ? (
            <div
              className={`compliance-box ${resultMsg.ok ? "ok" : "violation"}`}
              role="status"
            >
              {resultMsg.text}
            </div>
          ) : null}

          <button
            type="submit"
            className="btn-amber"
            disabled={isBlocked || submitting}
          >
            {isBlocked
              ? "最低賃金適合後に相談送信が可能になります"
              : submitting
                ? "送信中…"
                : "この試算条件で無料個別相談・正式見積を依頼する"}
          </button>
        </form>
      </div>
    </div>
  );
}
