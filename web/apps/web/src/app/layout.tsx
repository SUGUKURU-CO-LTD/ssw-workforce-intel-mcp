import type { Metadata } from "next";
import React from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "特定技能「農業」派遣 × A2UI リアルタイム経営シミュレーター | スグクル株式会社",
  description:
    "2025年農林業センサス・令和8年度（FY2026）47都道府県最低賃金・出入国在留管理庁統計に基づくZero-PII農業派遣単価・農家ROI・12ヶ月季節リレー・収穫期逆算リードタイム・公的補助金シミュレーター。",
  openGraph: {
    title: "特定技能「農業」派遣 × A2UI リアルタイム経営シミュレーター",
    description:
      "個人情報入力不要。30秒で農業派遣の推奨単価 B*・農家ROI・季節リレー・逆算リードタイム・令和8年度補助金を算出。",
    locale: "ja_JP",
    type: "website",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>): React.JSX.Element {
  return (
    <html lang="ja">
      <head>
        <link rel="mcp-server" href="/.well-known/mcp.json" />
      </head>
      <body>{children}</body>
    </html>
  );
}
