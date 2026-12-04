import type { Metadata } from "next";
import React from "react";
import { DispatchLandingPage } from "@/components/DispatchLandingPage";

export const metadata: Metadata = {
  title: "特定技能「農業」派遣シミュレーター (/dispatch) | スグクル株式会社",
  description:
    "特定技能「農業」派遣の単価・農家ROI・47都道府県人手不足マップ・12ヶ月季節リレー・収穫期逆算リードタイム・令和8年度補助金をA2UI v1.0とWebMCPで提供する公開シミュレーター。",
  alternates: {
    canonical: "/dispatch",
  },
};

export default function DispatchRoutePage(): React.JSX.Element {
  return <DispatchLandingPage />;
}
