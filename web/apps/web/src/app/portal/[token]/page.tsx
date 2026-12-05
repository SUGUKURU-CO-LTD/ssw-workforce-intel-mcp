/**
 * Surface C Server Route (`web/apps/web/src/app/portal/[token]/page.tsx`).
 *
 * Loads the Zone 1 Client Onboarding Portal & Active Dispatch Ops bundle on the server,
 * fetches the optional anonymous A2UI v1.0 `intel_plan_recruitment_leadtime` surface
 * strictly through `buildAnonymousPortalLeadtimeArgs` (Zero-PII Airlock),
 * and renders `<ClientPortalClient />`.
 */

import type { A2uiWireMessage } from "@sugukuru/workforce-a2ui-core";
import type { Metadata } from "next";
import Link from "next/link";
import React from "react";
import type {
  PortalApiResponse,
  PortalLeadtimeSurfacePayload,
} from "@/app/api/portal/[token]/route";
import { ClientPortalClient } from "@/components/ClientPortalClient";
import { fetchUpstreamSurface } from "@/lib/mcp-upstream";
import {
  addCalendarDays,
  buildAnonymousPortalLeadtimeArgs,
  DEMO_PORTAL_TOKENS,
  getPhase3Store,
} from "@/lib/phase3";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "企業導入・稼働後コンプライアンスポータル (/portal) | スグクル株式会社",
  description:
    "特定技能「農業」派遣の導入オンボーディング（Steps 1–6・法人番号13桁自動補完・派遣3点セット・労働者派遣法第36条証跡・勤怠請求ズレ防止）と稼働後コンプライアンス運用ハブ。",
};

export default async function ClientPortalPage(props: {
  params: Promise<{ token: string }>;
}): Promise<React.JSX.Element> {
  const { token: rawToken } = await props.params;
  let token = rawToken ?? "";
  try {
    token = decodeURIComponent(token);
  } catch {
    // Keep raw token if malformed
  }

  const bundle = await getPhase3Store().getPortalBundle(token);

  if (!bundle) {
    return (
      <main
        className="lp-container"
        style={{ padding: "4rem 1.25rem", maxWidth: "680px" }}
      >
        <div className="info-card" style={{ textAlign: "center" }}>
          <span className="lp-badge-pill lp-badge-amber">404 — PORTAL NOT FOUND</span>
          <h1 style={{ margin: "0.75rem 0 0.5rem", fontSize: "1.4rem" }}>
            導入ポータルURLが見つからないか、有効期限が切れています
          </h1>
          <p style={{ color: "var(--slate-600)", fontSize: "0.9rem", marginBottom: "1.4rem" }}>
            URLをご確認いただくか、スグクル株式会社の担当者まで再発行をご依頼ください。
          </p>
          <div style={{ display: "flex", justifyContent: "center", gap: "0.75rem", flexWrap: "wrap" }}>
            <Link
              href={`/portal/${DEMO_PORTAL_TOKENS.kumamoto}`}
              className="btn-primary"
            >
              熊本デモポータルを開く
            </Link>
            <Link href="/dispatch" className="btn-outline">
              公開シミュレーター (/dispatch) へ戻る
            </Link>
          </div>
        </div>
      </main>
    );
  }

  // Strictly Zero-PII anonymous fetch for A2UI v1.0 arrival schedule surface
  let leadtimeSurface: PortalLeadtimeSurfacePayload | null = null;
  try {
    const targetStartDate = addCalendarDays(bundle.complianceCalendar.asOfDate, 180);
    const anonymousArgs = buildAnonymousPortalLeadtimeArgs({
      prefecture: bundle.company.region || "熊本県",
      requestedCount: bundle.deal.requested_count,
      targetStartDate,
    });
    const upstream = await fetchUpstreamSurface({
      toolName: "intel_plan_recruitment_leadtime",
      arguments: {
        prefecture: anonymousArgs.prefecture,
        requestedCount: anonymousArgs.requestedCount,
        targetStartDate: anonymousArgs.targetStartDate,
        track: anonymousArgs.track,
      },
      surfaceId: "portal-leadtime-surface",
    });
    if (upstream.status === 200 && Array.isArray(upstream.data)) {
      leadtimeSurface = {
        surfaceId: "portal-leadtime-surface",
        toolName: "intel_plan_recruitment_leadtime",
        upstreamMode: upstream.upstreamMode,
        anonymousArgs,
        messages: upstream.data as A2uiWireMessage[],
      };
    }
  } catch {
    leadtimeSurface = null;
  }

  const initialData: PortalApiResponse = {
    session: bundle.session,
    company: bundle.company,
    deal: bundle.deal,
    sites: bundle.sites,
    attendanceRule: bundle.attendanceRule,
    patrolVisits: bundle.patrolVisits,
    filings: bundle.filings,
    threeDocsPreview: bundle.threeDocsPreview,
    overtimeSimulation: bundle.overtimeSimulation,
    complianceCalendar: {
      ...bundle.complianceCalendar,
      patrolVisits: bundle.patrolVisits,
      dispatchChangeFilings: bundle.complianceCalendar.filingEvaluations,
    },
    leadtimeSurface,
    persistenceMode: bundle.persistenceMode,
  };

  return <ClientPortalClient key={token} token={token} initialData={initialData} />;
}
