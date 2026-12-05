/**
 * Surface B: B2B Live Proposal Room SSR Page (`/proposals/[token]`).
 *
 * Server-renders the executive proposal bundle from Zone 1 (`getPhase3Store()`)
 * and pre-fetches all 3 live A2UI v1.0 surfaces (`intel_generate_sales_pitch_pack`,
 * `intel_simulate_dispatch_unit_economics`, `intel_plan_recruitment_leadtime`)
 * strictly through the Zero-PII airlock (`buildAnonymousIntelArgs`).
 */

import type { A2uiWireMessage } from "@sugukuru/workforce-a2ui-core";
import Link from "next/link";
import React from "react";
import {
  ProposalRoomClient,
  type ProposalEconomicsMetrics,
  type ProposalRoomInitialData,
} from "@/components/ProposalRoomClient";
import { fetchUpstreamSurface, type UpstreamMode } from "@/lib/mcp-upstream";
import { buildAnonymousIntelArgs, getPhase3Store } from "@/lib/phase3";

export const dynamic = "force-dynamic";

function asA2uiMessages(data: unknown): A2uiWireMessage[] {
  return Array.isArray(data) ? (data as A2uiWireMessage[]) : [];
}

function extractMetricsFromEconomics(
  messages: A2uiWireMessage[],
  requestedCount: number,
  fallbackBillingRateYen: number,
): ProposalEconomicsMetrics {
  const out: ProposalEconomicsMetrics = {
    recommendedBillingRateYen: null,
    appliedBillingRateYen: null,
    disclosedMarginRate: null,
    netContributionMarginRate: null,
    kyugyoTeateMonthlyYen: null,
    activeRevenueMonthlyYen: null,
    estimatedTotalMonthlyRevenueYen: null,
    minWageViolation: null,
    minWage2026Yen: null,
  };

  for (const msg of messages) {
    const updateDm = msg.updateDataModel as { value?: Record<string, unknown> } | undefined;
    const val = updateDm?.value;
    if (!val || typeof val !== "object") continue;

    const result = val.result as Record<string, unknown> | undefined;
    const compliance = val.compliance as Record<string, unknown> | undefined;

    if (typeof result?.recommendedBillingRateYen === "number") {
      out.recommendedBillingRateYen = Math.round(result.recommendedBillingRateYen);
    }
    if (typeof result?.appliedBillingRateYen === "number") {
      out.appliedBillingRateYen = Math.round(result.appliedBillingRateYen);
    }
    if (typeof result?.disclosedMarginRate === "number") {
      out.disclosedMarginRate = result.disclosedMarginRate;
    } else if (typeof compliance?.disclosedMarginRate === "number") {
      out.disclosedMarginRate = compliance.disclosedMarginRate;
    }
    if (typeof result?.netContributionMarginRate === "number") {
      out.netContributionMarginRate = result.netContributionMarginRate;
    }
    if (typeof result?.kyugyoTeateMonthlyYen === "number") {
      out.kyugyoTeateMonthlyYen = Math.round(result.kyugyoTeateMonthlyYen);
    }
    if (typeof result?.activeRevenueMonthlyYen === "number") {
      out.activeRevenueMonthlyYen = Math.round(result.activeRevenueMonthlyYen);
    }
    if (typeof compliance?.minWageViolation === "boolean") {
      out.minWageViolation = compliance.minWageViolation;
    }
    if (typeof compliance?.minWage2026Yen === "number") {
      out.minWage2026Yen = compliance.minWage2026Yen;
    }
  }

  const effectiveBilling =
    out.recommendedBillingRateYen ?? out.appliedBillingRateYen ?? fallbackBillingRateYen;
  out.estimatedTotalMonthlyRevenueYen =
    out.activeRevenueMonthlyYen !== null
      ? Math.round(out.activeRevenueMonthlyYen * requestedCount)
      : Math.round(effectiveBilling * 168 * requestedCount);

  return out;
}

export default async function ProposalRoomPage({
  params,
}: {
  params: Promise<{ token: string }>;
}): Promise<React.JSX.Element> {
  const { token } = await params;
  const store = getPhase3Store();
  const bundle = await store.getProposalBundle(token);

  if (!bundle) {
    return (
      <main className="lp-container" style={{ padding: "4rem 1.25rem", maxWidth: "720px" }}>
        <div className="info-card" style={{ textAlign: "center", padding: "2.25rem" }}>
          <div className="lp-badge-pill lp-badge-amber" style={{ marginBottom: "0.75rem" }}>
            HTTP 404 — 提案トークンが見つかりません
          </div>
          <h1 style={{ margin: "0 0 0.75rem", fontSize: "1.45rem", color: "#14532d" }}>
            指定されたB2Bライブ提案ルームは存在しないか有効期限切れです
          </h1>
          <p style={{ margin: "0 0 1.4rem", color: "#475569", fontSize: "0.9rem" }}>
            URLをご確認いただくか、以下のデモ提案ルームまたは公開シミュレーターよりご覧ください。
          </p>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "center",
              gap: "0.75rem",
            }}
          >
            <Link href="/proposals/demo-kumamoto" className="btn-primary" style={{ textDecoration: "none" }}>
              熊本デモ提案ルームを開く
            </Link>
            <Link href="/proposals/demo-miyazaki" className="btn-amber" style={{ textDecoration: "none" }}>
              宮崎デモ提案ルームを開く
            </Link>
            <Link href="/dispatch" className="btn-outline" style={{ textDecoration: "none" }}>
              公開シミュレーターへ戻る
            </Link>
          </div>
        </div>
      </main>
    );
  }

  // Strict Zero-PII Airlock before fetching any Zone 2 MCP surfaces
  const anon = buildAnonymousIntelArgs(bundle.proposal);
  const safeCropTypes = anon.cropTypes.length > 0 ? anon.cropTypes : ["施設園芸"];

  const [pitchPackRes, economicsRes, leadtimeRes] = await Promise.all([
    fetchUpstreamSurface({
      toolName: "intel_generate_sales_pitch_pack",
      arguments: {
        prefecture: anon.prefecture,
        ...(anon.municipality ? { municipality: anon.municipality } : {}),
        cropTypes: safeCropTypes,
        requestedCount: anon.requestedCount,
        targetStartMonth: anon.targetStartDate.slice(0, 7),
        audience: "agri_corp",
      },
      surfaceId: "proposal-pitch-pack-surface",
    }),
    fetchUpstreamSurface({
      toolName: "intel_simulate_dispatch_unit_economics",
      arguments: {
        prefecture: anon.prefecture,
        ...(anon.municipality ? { municipality: anon.municipality } : {}),
        cropTypes: safeCropTypes,
        hourlyRateYen: anon.hourlyRateYen,
        targetNetMarginRate: anon.targetNetMarginRate,
        expectedAnnualStandbyDays: anon.expectedAnnualStandbyDays,
        farmerAlternativeCostMonthlyYen: 360000,
        expectedAvoidedCropLossYenMonthly: 120000,
      },
      surfaceId: "proposal-economics-surface",
    }),
    fetchUpstreamSurface({
      toolName: "intel_plan_recruitment_leadtime",
      arguments: {
        prefecture: anon.prefecture,
        requestedCount: anon.requestedCount,
        targetStartDate: anon.targetStartDate,
        track: "all",
      },
      surfaceId: "proposal-leadtime-surface",
    }),
  ]);

  const pitchPack = asA2uiMessages(pitchPackRes.data);
  const economics = asA2uiMessages(economicsRes.data);
  const leadtime = asA2uiMessages(leadtimeRes.data);

  const upstreamMode: UpstreamMode =
    pitchPackRes.upstreamMode === "remote" &&
    economicsRes.upstreamMode === "remote" &&
    leadtimeRes.upstreamMode === "remote"
      ? "remote"
      : "embedded";

  const initialData: ProposalRoomInitialData = {
    token,
    proposal: bundle.proposal,
    company: bundle.company,
    deal: bundle.deal,
    minWage2026Yen: bundle.minWage2026Yen,
    minWageEvaluation: bundle.minWageEvaluation,
    economicsMetrics: extractMetricsFromEconomics(
      economics,
      bundle.proposal.requested_count,
      bundle.proposal.billing_rate_yen,
    ),
    surfaces: {
      pitchPack,
      economics,
      leadtime,
    },
    upstreamMode,
  };

  return <ProposalRoomClient initialData={initialData} />;
}
