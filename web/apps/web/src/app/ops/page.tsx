/**
 * Surface D Internal Zero-PII Airlock Cockpit SSR Route (`web/apps/web/src/app/ops/page.tsx`).
 *
 * - `robots: { index: false, follow: false }` so search engines never index internal ops.
 * - `dynamic = "force-dynamic"` for fresh JST Zone 1 radar & Airlock receipts per load.
 * - Strictly routes Zone 2 initial A2UI surface (`intel_optimize_dispatch_relay`) through
 *   `aggregateZeroStandbyRelayPayload` (Zero-PII Airlock) wrapped in safe `try/catch`.
 */

import type { A2uiWireMessage } from "@sugukuru/workforce-a2ui-core";
import type { Metadata } from "next";
import React from "react";
import type { OpsCockpitZone1Payload } from "@/app/api/ops/cockpit/route";
import { OpsCockpitClient } from "@/components/OpsCockpitClient";
import { fetchUpstreamSurface, type UpstreamMode } from "@/lib/mcp-upstream";
import {
  aggregateZeroStandbyRelayPayload,
  getAirlockAuditLog,
  getZone1OpsDashboardSnapshot,
  getZone1OpsStoreState,
  type AirlockAuditEntry,
} from "@/lib/phase4";

const OPS_SSOT_BANNER =
  "Zone 1 (Supabase SSOT — Slack List 直接編集禁止・個人情報Zone 2送信遮断)";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "社内Airlock 統合オペレーションコックピット (/ops) | スグクル株式会社",
  description:
    "Zone 1（社内SSOT）とZone 2（Zero-PII 匿名統計MCP）を厳格に分離するスグクル社内専用オペレーション・コンプライアンス・Airlockコックピット。",
  robots: {
    index: false,
    follow: false,
  },
};

export default async function InternalOpsCockpitPage(): Promise<React.JSX.Element> {
  let initialZone1: OpsCockpitZone1Payload;
  let initialAirlockReceipt: AirlockAuditEntry | null = null;
  let initialSurface: A2uiWireMessage[] = [];
  let initialUpstreamMode: UpstreamMode = "embedded";

  try {
    const storeState = getZone1OpsStoreState();
    const snapshot = getZone1OpsDashboardSnapshot();

    // STRICT ZERO-PII AIRLOCK: ONLY sanitized anonymous aggregate args pass to Zone 2
    const airlockBuild = aggregateZeroStandbyRelayPayload(storeState, {
      operatorRole: "ops_admin",
    });
    initialAirlockReceipt = airlockBuild.auditReceipt;

    const upstream = await fetchUpstreamSurface({
      toolName: airlockBuild.toolName,
      arguments: airlockBuild.arguments,
      surfaceId: "ops-cockpit-relay",
    });

    initialUpstreamMode = upstream.upstreamMode;
    if (upstream.status === 200 && Array.isArray(upstream.data)) {
      initialSurface = upstream.data as A2uiWireMessage[];
    }

    initialZone1 = {
      todayJst: snapshot.todayJst,
      generatedAtJst: snapshot.generatedAtJst,
      staff: snapshot.staff,
      effectiveStandby: snapshot.standby,
      visaRadar: snapshot.visaRadar,
      openDeals: snapshot.openDeals,
      auditLog: getAirlockAuditLog(20),
    };
  } catch (err) {
    console.error("[ops/page] SSR fallback recovery:", err);
    const snapshot = getZone1OpsDashboardSnapshot();
    initialZone1 = {
      todayJst: snapshot.todayJst,
      generatedAtJst: snapshot.generatedAtJst,
      staff: snapshot.staff,
      effectiveStandby: snapshot.standby,
      visaRadar: snapshot.visaRadar,
      openDeals: snapshot.openDeals,
      auditLog: getAirlockAuditLog(20),
    };
  }

  return (
    <OpsCockpitClient
      key="ops-cockpit"
      initialRole="ops_admin"
      ssotBanner={OPS_SSOT_BANNER}
      initialZone1={initialZone1}
      initialAirlockReceipt={initialAirlockReceipt}
      initialSurface={initialSurface}
      initialUpstreamMode={initialUpstreamMode}
    />
  );
}
