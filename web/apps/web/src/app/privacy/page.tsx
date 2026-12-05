import type { Metadata } from "next";
import React from "react";

export const metadata: Metadata = {
  title: "プライバシーポリシー | スグクル株式会社 特定技能「農業」派遣シミュレーター",
  description:
    "スグクル株式会社が提供する特定技能「農業」派遣シミュレーターおよび Zero-PII MCP / A2UI v1.0 エンドポイントにおける個人情報保護方針。",
  alternates: {
    canonical: "/privacy",
  },
};

export default function PrivacyPolicyPage(): React.JSX.Element {
  return (
    <main className="lp-container" style={{ padding: "2.5rem 1.25rem 4rem", maxWidth: "840px" }}>
      <p style={{ margin: "0 0 1rem" }}>
        <a href="/dispatch">← 特定技能「農業」派遣シミュレーターへ戻る</a>
      </p>

      <article className="info-card" style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
        <div>
          <span className="lp-badge-pill">Zero-PII Airlock 設計準拠</span>
          <h1 style={{ margin: "0.6rem 0 0", fontSize: "1.6rem", color: "#14532d" }}>
            プライバシーポリシー
          </h1>
          <p style={{ margin: "0.35rem 0 0", fontSize: "0.82rem", color: "#64748b" }}>
            スグクル株式会社（Sugukuru Co., Ltd.）｜最終改定日: 2026年12月
          </p>
        </div>

        <section>
          <h2 style={{ fontSize: "1.08rem", color: "#14532d" }}>1. Zone 0（統計・シミュレーター）と Zone 1（顧客管理）の完全分離</h2>
          <p style={{ margin: 0, fontSize: "0.9rem", color: "#334155" }}>
            本サービスの公開統計シミュレーターおよび MCP / A2UI v1.0 エンドポイント（<code>/api/a2ui/*</code>・
            <code>/api/agent/a2ui</code>・<code>/mcp</code>）は、<strong>Zero-PII（個人情報非受領）</strong>の原則に基づき設計されています。
            パスポート番号、在留カード番号、マイナンバー、インドネシア国民ID（NIK）、電話番号、メールアドレス等の個人情報パターンが入力された場合、NFKC正規化ガードにより自動検知し、処理を行わずに即座に遮断（HTTP 400）します。
          </p>
        </section>

        <section>
          <h2 style={{ fontSize: "1.08rem", color: "#14532d" }}>2. 個別相談・導入ポータルにおける連絡先情報の取扱い（Zone 1）</h2>
          <p style={{ margin: 0, fontSize: "0.9rem", color: "#334155" }}>
            個別相談フォーム（<code>/api/leads</code>）または法人向け導入ポータルを通じてお客様が任意に送信された法人名・ご担当者名・メールアドレス・電話番号等の情報は、当社管理下の Zone 1 顧客管理基盤のみに隔離保存され、お見積り・ご提案・派遣契約および法令に基づく手続連絡の目的以外には利用いたしません。これらの個人情報が統計MCPサーバーや外部AIモデルの学習データへ送信されることは一切ありません。
          </p>
        </section>

        <section>
          <h2 style={{ fontSize: "1.08rem", color: "#14532d" }}>3. 法令遵守および安全管理措置</h2>
          <p style={{ margin: 0, fontSize: "0.9rem", color: "#334155" }}>
            当社は個人情報の保護に関する法律、労働者派遣法および出入国管理及び難民認定法等の関係法令を遵守し、アクセス制御・暗号化通信・レート制限等の技術的安全管理措置を講じます。
          </p>
        </section>

        <section>
          <h2 style={{ fontSize: "1.08rem", color: "#14532d" }}>4. お問い合わせ窓口</h2>
          <p style={{ margin: 0, fontSize: "0.9rem", color: "#334155" }}>
            個人情報の開示・訂正・利用停止等のご請求は、スグクル株式会社 個人情報お問い合わせ窓口（
            <a href="mailto:info@sugu-kuru.co.jp">info@sugu-kuru.co.jp</a>）までご連絡ください。
          </p>
        </section>
      </article>
    </main>
  );
}
