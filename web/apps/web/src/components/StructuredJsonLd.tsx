/**
 * Structured JSON-LD (`Service` + `Dataset` + `FAQPage`) for SEO & Generative Engine Optimization (GEO).
 * Cites official 2025–2026 statistical releases (e-Stat, ISA 2026-06-30, MAFF 2025 Agri Census, MHLW FY2026 Minimum Wage).
 */

import React from "react";

export function StructuredJsonLd(): React.JSX.Element {
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Service",
        name: "特定技能「農業」派遣 × A2UI リアルタイム経営シミュレーター",
        serviceType: "特定技能外国人 農業労働者派遣・登録支援機関提携支援サービス",
        areaServed: {
          "@type": "Country",
          name: "Japan",
        },
        provider: {
          "@type": "Organization",
          name: "スグクル株式会社",
          url: "https://sugu-kuru.co.jp",
        },
        description:
          "農業分野の労働者派遣特例（農業特定技能協議会加入・派遣3点セット・月1回巡回訪問代行）とインドネシア・ロンボクLPK育成（KP2MI連携）、九州冬春×関東・高冷地夏秋の12ヶ月季節リレー派遣を組み合わせた農業専門人材サービス。",
      },
      {
        "@type": "Dataset",
        name: "特定技能「農業」労働市場・令和8年度地域別最低賃金・2025年農林業センサス統合統計モデル",
        description:
          "農林水産省「2025年農林業センサス」（基幹的農業従事者5年間で-24.0%減少・65歳以上高齢化率69.6%）、令和6年（2024年）市町村別農業産出額、出入国在留管理庁（2026-06-30特定技能在留統計・2026-01-23閣議決定5か年受入見込19分野805,700人/農業73,300人）、厚生労働省「令和8年度（FY2026）地域別最低賃金」（全国加重平均1,177円）を統合したZero-PII公開分析データセット。",
        license: "https://www.digital.go.jp/resources/open_data/public_data_license_v1.0",
        creator: [
          { "@type": "GovernmentOrganization", name: "総務省統計局（e-Stat）" },
          { "@type": "GovernmentOrganization", name: "出入国在留管理庁（ISA）" },
          { "@type": "GovernmentOrganization", name: "農林水産省（MAFF）" },
          { "@type": "GovernmentOrganization", name: "厚生労働省（MHLW）" },
        ],
      },
      {
        "@type": "FAQPage",
        mainEntity: [
          {
            "@type": "Question",
            name: "なぜ農業分野では特定技能1号の「労働者派遣」が法的に認められているのですか？",
            acceptedAnswer: {
              "@type": "Answer",
              text: "出入国管理及び難民認定法上の特例により、特定技能19分野のうち「農業」と「漁業」のみ、繁閑差や複数産地間のリレー需要に対応するため労働者派遣形態での受入れが認められています。派遣元が農業特定技能協議会への加入、派遣法上の3点セット整備、月1回以上の定期巡回訪問・生活支援を実施することで、農家・農業法人の管理負担を大幅に軽減できます。",
            },
          },
          {
            "@type": "Question",
            name: "2025年農林業センサスにおける日本の農業担い手不足はどの程度深刻ですか？",
            acceptedAnswer: {
              "@type": "Answer",
              text: "農林水産省「2025年農林業センサス」では、基幹的農業従事者が前回比-24.0%減少し、65歳以上の割合は69.6%に達しています。これに対し政府は2026年1月23日閣議決定により、特定技能全体で805,700人、うち農業分野で73,300人の5か年受入見込数を設定しています。",
            },
          },
          {
            "@type": "Question",
            name: "令和8年度（FY2026）最低賃金や労使協定方式への適合はどのように担保されますか？",
            acceptedAnswer: {
              "@type": "Answer",
              text: "本シミュレーターは47都道府県すべての令和8年度（FY2026）地域別最低賃金（全国加重平均1,177円）および労働者派遣法第30条の4（労使協定方式）を自動判定し、最低賃金を下回る条件では見積確定および相談送信をシステム上でハードブロック（HTTP 422）します。",
            },
          },
          {
            "@type": "Question",
            name: "季節リレー派遣における入管への届出期限（dispatch_change）は何日以内ですか？",
            acceptedAnswer: {
              "@type": "Answer",
              text: "既に特定技能「農業」の在留資格を有する派遣スタッフを別産地の派遣先へ配置転換（社内リレー）する場合、事前の在留資格変更許可は不要ですが、異動開始日（transferDate）から14日以内に管轄出入国在留管理局へ「派遣先の変更（dispatch_change）」随時届出を行う法的義務があります。",
            },
          },
        ],
      },
    ],
  };

  const safeJsonLd = JSON.stringify(jsonLd).replace(/</g, "\\u003c");

  return (
    <script
      type="application/ld+json"
      // Safe static server-serialized JSON-LD graph with '<' escaped to prevent script-tag breakout
      dangerouslySetInnerHTML={{ __html: safeJsonLd }}
    />
  );
}
