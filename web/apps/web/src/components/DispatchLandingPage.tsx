/**
 * Server-Side Rendered (SSR) Public Agricultural Dispatch Landing Page (`DispatchLandingPage.tsx`).
 *
 * Shared between `/` and `/dispatch` so human agricultural employers, search engines,
 * and external AI agents (`/.well-known/mcp.json`, JSON-LD, WebMCP) get a rich,
 * citation-backed Japanese-first experience with zero client-only blank shells.
 */

import React from "react";
import { DispatchWorkbench } from "./DispatchWorkbench";
import { StructuredJsonLd } from "./StructuredJsonLd";

export function DispatchLandingPage(): React.JSX.Element {
  return (
    <>
      <StructuredJsonLd />

      <header className="lp-header">
        <div className="lp-container lp-header-inner">
          <div className="lp-brand">
            <div className="lp-brand-mark" aria-hidden="true">
              SG
            </div>
            <div className="lp-brand-text">
              <strong>スグクル株式会社 — 特定技能「農業」派遣インテリジェンス</strong>
              <span>労働者派遣事業（派46-300262）・有料職業紹介事業（46-ユ-300203） ／ インドネシア KP2MI・ロンボクLPK直結</span>
            </div>
          </div>

          <nav className="lp-nav-links" aria-label="ページ内ナビゲーション">
            <a href="#simulator">リアルタイム経営試算</a>
            <a href="#exemptions">農業派遣3つの特例</a>
            <a href="#faq">よくあるご質問</a>
            <a href="/proposals/demo-kumamoto">B2Bライブ提案</a>
            <a href="/portal/demo-portal-kumamoto">導入ポータル</a>
            <a href="/ops" style={{ whiteSpace: "nowrap" }}>
              社内Airlock
            </a>
            <a href="/.well-known/mcp.json" className="lp-badge-pill">
              MCP / A2UI v1.0 対応
            </a>
          </nav>
        </div>
      </header>

      <main>
        {/* Hero Section */}
        <section className="lp-hero">
          <div className="lp-container lp-hero-grid">
            <div>
              <div className="lp-hero-eyebrow">
                <span>2026年1月閣議決定（農業枠 73,300人）対応</span>
                <span>・</span>
                <span>令和8年度（FY2026）47都道府県最低賃金完全準拠</span>
              </div>
              <h1>
                特定技能「農業」派遣 × A2UI
                <br />
                リアルタイム経営シミュレーター
              </h1>
              <p className="lp-hero-lead">
                個人情報の入力は一切不要。都道府県・作目・希望時給を選ぶだけで、
                <strong>推奨請求単価 B*</strong>・<strong>農家ROI</strong>・
                <strong>九州冬春 ⇄ 関東高冷地の12ヶ月季節リレー</strong>・
                <strong>収穫期からの逆算リードタイム</strong>・
                <strong>令和8年度公的補助金</strong>を政府公開統計と法定式から即座に算出します。
              </p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem" }}>
                <a
                  href="#simulator"
                  className="btn-amber"
                  style={{ textDecoration: "none", padding: "0.85rem 1.45rem" }}
                >
                  今すぐ30秒で派遣単価・ROIを試算する
                </a>
                <a
                  href="/.well-known/mcp.json"
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    padding: "0.82rem 1.2rem",
                    borderRadius: "10px",
                    border: "1px solid rgba(255,255,255,0.35)",
                    color: "#ffffff",
                    fontSize: "0.86rem",
                    fontWeight: 600,
                    textDecoration: "none",
                  }}
                >
                  AIエージェント向け /.well-known/mcp.json
                </a>
              </div>
            </div>

            <div className="lp-hero-stats" aria-label="公的統計ハイライト">
              <div className="lp-stat-card">
                <div className="stat-kicker">2025年農林業センサス（農水省）</div>
                <div className="stat-number">-24.0%</div>
                <div className="stat-caption">基幹的農業従事者の5年間減少率（深刻な担い手不足）</div>
              </div>
              <div className="lp-stat-card">
                <div className="stat-kicker">2025年農林業センサス（農水省）</div>
                <div className="stat-number">69.6%</div>
                <div className="stat-caption">基幹的農業従事者に占める65歳以上の高齢化比率</div>
              </div>
              <div className="lp-stat-card">
                <div className="stat-kicker">2026-01-23 閣議決定受入見込</div>
                <div className="stat-number">73,300人</div>
                <div className="stat-caption">特定技能「農業」5か年受入枠（全19分野合計 805,700人）</div>
              </div>
              <div className="lp-stat-card">
                <div className="stat-kicker">厚労省 令和8年度（FY2026）</div>
                <div className="stat-number">1,177円</div>
                <div className="stat-caption">地域別最低賃金 全国加重平均（全47都道府県自動判定）</div>
              </div>
            </div>
          </div>
        </section>

        {/* Interactive 5-Tab A2UI v1.0 Workbench */}
        <section className="workbench-section">
          <div className="lp-container">
            <DispatchWorkbench />
          </div>
        </section>

        {/* Agricultural Dispatch Statutory Strengths */}
        <section id="exemptions" style={{ padding: "1.5rem 0 2.5rem" }}>
          <div className="lp-container">
            <h2 style={{ fontSize: "1.45rem", color: "#14532d", marginBottom: "0.4rem" }}>
              農業法人・JAに選ばれる「特定技能・農業派遣」3つの運用基盤
            </h2>
            <p style={{ marginTop: 0, marginBottom: "1.4rem", color: "#475569", fontSize: "0.92rem" }}>
              特定技能19分野のうち「労働者派遣」が法的に認められている農業分野だからこそ、繁閑期に合わせた柔軟かつ適法な戦力確保が可能です。
            </p>

            <div className="section-grid-3">
              <article className="info-card">
                <h3>1. 農業派遣特例・法令手続きワンストップ代行</h3>
                <p style={{ margin: 0, fontSize: "0.88rem", color: "#334155" }}>
                  労働者派遣法上の「派遣3点セット（労働者派遣個別契約書・就業条件明示書・派遣先管理台帳）」整備、農業特定技能協議会への加入手続き、および月1回以上の定期巡回訪問・多言語生活支援を派遣元として一貫遂行します。
                </p>
              </article>

              <article className="info-card">
                <h3>2. 九州冬春 × 関東・高冷地夏秋「待機ゼロ」季節リレー</h3>
                <p style={{ margin: 0, fontSize: "0.88rem", color: "#334155" }}>
                  冬春ピーマン・トマト（宮崎・熊本等）と夏秋レタス・高原野菜（茨城・長野・北海道等）を12ヶ月労働強度マトリクスで接続。端境期の休業手当（労基法第26条）負担を抑えつつ、異動後14日以内の入管随時届出（dispatch_change）を厳格管理します。
                </p>
              </article>

              <article className="info-card">
                <h3>3. インドネシア・ロンボクLPK直結 &amp; 高水準試験合格率</h3>
                <p style={{ margin: 0, fontSize: "0.88rem", color: "#334155" }}>
                  特定技能在留者の主要国籍であるインドネシア（シェア25.2%・ISA統計）において、KP2MI/SISKOP2MI準拠のロンボク島提携LPKと連携。JFT-Basic（合格率54.4%）および農業技能測定試験（ASAT Tier1 90.1%）合格済人材を計画育成します。
                </p>
              </article>
            </div>
          </div>
        </section>

        {/* FAQ Section matching JSON-LD FAQPage */}
        <section id="faq" style={{ padding: "1rem 0 2rem" }}>
          <div className="lp-container">
            <h2 style={{ fontSize: "1.35rem", color: "#14532d", marginBottom: "1rem" }}>
              よくあるご質問（法令遵守・公的統計根拠）
            </h2>
            <div style={{ display: "grid", gap: "0.9rem" }}>
              <div className="info-card">
                <h3>Q. なぜ農業分野では特定技能1号の「労働者派遣」が可能なのですか？</h3>
                <p style={{ margin: 0, fontSize: "0.88rem", color: "#334155" }}>
                  農業は季節ごとの繁閑差が大きく、複数産地間でのリレー就労ニーズが高いため、特定技能制度上の特例として労働者派遣が認められています。受入農家様は収穫・定植ピークに合わせた期間設計が可能になり、入管届出や生活支援も派遣元が担います。
                </p>
              </div>
              <div className="info-card">
                <h3>Q. シミュレーターに入力した情報は外部に保存されますか？</h3>
                <p style={{ margin: 0, fontSize: "0.88rem", color: "#334155" }}>
                  いいえ。本ページのA2UIシミュレーターおよびMCPエンドポイントは厳格な
                  <strong> NFKC Zero-PII Airlock </strong>
                  を備えており、パスポート番号・在留カード番号・マイナンバー・電話番号・メールアドレス等の個人情報を検知した時点で即座に遮断（HTTP 400）します。個別相談フォーム（Zone 1）に入力された連絡先も統計エンジンへは一切送信されません。
                </p>
              </div>
              <div className="info-card">
                <h3>Q. 補助金チェッカーの結果だけで助成金を申請できますか？</h3>
                <p style={{ margin: 0, fontSize: "0.88rem", color: "#334155" }}>
                  いいえ。厚生労働省の雇用関係助成金の申請代行は社会保険労務士法上の専管業務であり、農林水産省「雇用就農資金」等も公募回次や自治体ごとの要件確認が必須です。本ツールは令和8年度公式公募要領の概要参照を目的としており、個別申請は必ず管轄労働局・農政局または社会保険労務士等の有資格者へご確認ください。
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-container">
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: "1rem" }}>
            <div>
              <strong style={{ color: "#ffffff", fontSize: "0.95rem" }}>
                スグクル株式会社（Sugukuru Co., Ltd.）
              </strong>
              <p style={{ margin: "0.35rem 0 0", maxWidth: "70ch" }}>
                出典統計: 総務省統計局（e-Stat）／出入国在留管理庁（2026-06-30特定技能在留外国人統計・登録支援機関登録簿）／農林水産省（2025年農林業センサス・令和6年市町村別農業産出額）／厚生労働省（令和8年度地域別最低賃金・令和7年賃金構造基本統計調査）／国際交流基金（JFT-Basic）／全国農業会議所（ASAT）／インドネシアKP2MI（SISKOP2MI）
              </p>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "0.3rem" }}>
              <a href="/.well-known/mcp.json" style={{ color: "#86efac" }}>
                /.well-known/mcp.json (Agent Discovery)
              </a>
              <div style={{ display: "flex", gap: "0.85rem", flexWrap: "wrap" }}>
                <a href="/privacy" style={{ color: "#cbd5e1" }}>
                  プライバシーポリシー
                </a>
                <a href="/terms" style={{ color: "#cbd5e1" }}>
                  利用規約
                </a>
              </div>
              <span style={{ color: "#94a3b8" }}>A2UI Wire Protocol v1.0 (`application/a2ui+json`)</span>
            </div>
          </div>
        </div>
      </footer>
    </>
  );
}
