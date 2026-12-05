import type { Metadata } from "next";
import React from "react";
import { FY2026_SUBSIDY_DISCLAIMER, ROSHI_KYOTEI_NOTICE } from "@sugukuru/workforce-a2ui-core";

export const metadata: Metadata = {
  title: "利用規約 | スグクル株式会社 特定技能「農業」派遣シミュレーター",
  description:
    "特定技能「農業」派遣シミュレーター、MCP / A2UI v1.0 API、および公的統計データ引用に関する利用規約・法定免責事項。",
  alternates: {
    canonical: "/terms",
  },
};

export default function TermsOfServicePage(): React.JSX.Element {
  return (
    <main className="lp-container" style={{ padding: "2.5rem 1.25rem 4rem", maxWidth: "840px" }}>
      <p style={{ margin: "0 0 1rem" }}>
        <a href="/dispatch">← 特定技能「農業」派遣シミュレーターへ戻る</a>
      </p>

      <article className="info-card" style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
        <div>
          <span className="lp-badge-pill">公的統計オープンデータ準拠</span>
          <h1 style={{ margin: "0.6rem 0 0", fontSize: "1.6rem", color: "#14532d" }}>
            利用規約・法令遵守に関するご留意事項
          </h1>
          <p style={{ margin: "0.35rem 0 0", fontSize: "0.82rem", color: "#64748b" }}>
            スグクル株式会社（Sugukuru Co., Ltd.）｜最終改定日: 2026年12月
          </p>
        </div>

        <section>
          <h2 style={{ fontSize: "1.08rem", color: "#14532d" }}>1. 本サービスの位置づけと試算結果の取扱い</h2>
          <p style={{ margin: 0, fontSize: "0.9rem", color: "#334155" }}>
            本サービスが提供する派遣単価・農家ROI・季節リレー・リードタイムおよび補助金に関する出力は、政府公開統計および標準モデルに基づく意思決定支援の参考情報です。実際の労働者派遣契約および受入条件は、個別の就業条件明示書・労働者派遣個別契約書および関係法令に基づき確定します。
          </p>
        </section>

        <section>
          <h2 style={{ fontSize: "1.08rem", color: "#14532d" }}>2. 最低賃金法・労働者派遣法・入管法上の遵守事項</h2>
          <p style={{ margin: "0 0 0.65rem", fontSize: "0.9rem", color: "#334155" }}>
            {ROSHI_KYOTEI_NOTICE}
          </p>
          <p style={{ margin: 0, fontSize: "0.9rem", color: "#334155" }}>
            {FY2026_SUBSIDY_DISCLAIMER}
          </p>
        </section>

        <section>
          <h2 style={{ fontSize: "1.08rem", color: "#14532d" }}>3. 禁止事項（Zero-PII・過負荷アクセス防止）</h2>
          <p style={{ margin: 0, fontSize: "0.9rem", color: "#334155" }}>
            利用者は、公開シミュレーター・MCPサーバー・A2UIエンドポイントに対して個人識別情報（氏名、パスポート番号、在留カード番号、マイナンバー、電話番号、メールアドレス等）を送信してはならず、またレート制限を回避する自動大量アクセスを行ってはなりません。
          </p>
        </section>

        <section>
          <h2 style={{ fontSize: "1.08rem", color: "#14532d" }}>4. 公的統計データの出典とライセンス</h2>
          <p style={{ margin: 0, fontSize: "0.9rem", color: "#334155" }}>
            本サービスは、総務省統計局（e-Stat）、出入国在留管理庁（ISA）、農林水産省（MAFF）、厚生労働省（MHLW）、国際交流基金（JPF）、全国農業会議所（NCA）、およびインドネシア共和国海外労働者保護省（KP2MI / SISKOP2MI）の公表資料を政府標準利用規約 第2.0版（CC BY 4.0 互換）等に準拠して加工・引用しています。
          </p>
        </section>
      </article>
    </main>
  );
}
