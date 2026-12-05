/**
 * Phase 3 Shared Server HTTP & A2UI Extraction Helpers
 * (`src/lib/phase3/http-helpers.ts`).
 *
 * Server-only module (uses `node:net` for `isIP` validation).
 * Do NOT import runtime exports from `"use client"` components.
 */

import { isIP } from "node:net";
import type { A2uiWireMessage } from "@sugukuru/workforce-a2ui-core";

export interface ExtractedEconomicsMetrics {
  recommendedBillingRateYen: number | null;
  appliedBillingRateYen: number | null;
  disclosedMarginRate: number | null;
  netContributionMarginRate: number | null;
  kyugyoTeateMonthlyYen: number | null;
  activeRevenueMonthlyYen: number | null;
  estimatedTotalMonthlyRevenueYen: number | null;
  minWageViolation: boolean | null;
  minWage2026Yen: number | null;
}

const STANDARD_MONTHLY_BILLABLE_HOURS = 168;

/**
 * Shared extractor for Surface B economics metrics from A2UI v1.0 wire messages.
 * Used by both `GET`/`PATCH /api/proposals/[token]` and `/proposals/[token]/page.tsx`.
 */
export function extractMetricsFromEconomics(
  messages: A2uiWireMessage[],
  requestedCount: number,
  fallbackBillingRateYen: number,
): ExtractedEconomicsMetrics {
  const out: ExtractedEconomicsMetrics = {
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
    } else if (typeof compliance?.kyugyoTeateMonthlyYen === "number") {
      out.kyugyoTeateMonthlyYen = Math.round(compliance.kyugyoTeateMonthlyYen);
    }
    if (typeof result?.activeRevenueMonthlyYen === "number") {
      out.activeRevenueMonthlyYen = Math.round(result.activeRevenueMonthlyYen);
    }
    if (typeof compliance?.minWageViolation === "boolean") {
      out.minWageViolation = compliance.minWageViolation;
    } else if (typeof result?.minWageViolation === "boolean") {
      out.minWageViolation = result.minWageViolation;
    }
    if (typeof compliance?.minWage2026Yen === "number") {
      out.minWage2026Yen = compliance.minWage2026Yen;
    } else if (typeof result?.minWage2026Yen === "number") {
      out.minWage2026Yen = result.minWage2026Yen;
    }
  }

  const effectiveBilling =
    out.recommendedBillingRateYen ?? out.appliedBillingRateYen ?? fallbackBillingRateYen;
  out.estimatedTotalMonthlyRevenueYen =
    out.activeRevenueMonthlyYen !== null
      ? Math.round(out.activeRevenueMonthlyYen * requestedCount)
      : Math.round(effectiveBilling * STANDARD_MONTHLY_BILLABLE_HOURS * requestedCount);

  return out;
}

function getTrustProxyHops(): number {
  const parsed = Number.parseInt((process.env.TRUST_PROXY_HOPS ?? "1").trim(), 10);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;
}

function stripOptionalPort(rawIp: string): string {
  const trimmed = rawIp.trim();
  if (!trimmed) return "";

  // Bracketed IPv6 with optional port: [2001:db8::1]:443
  if (trimmed.startsWith("[")) {
    const closeBracket = trimmed.indexOf("]");
    if (closeBracket > 1) {
      return trimmed.slice(1, closeBracket).trim();
    }
    return "";
  }

  // IPv4 with optional port: 203.0.113.10:54321
  const firstColon = trimmed.indexOf(":");
  const lastColon = trimmed.lastIndexOf(":");
  if (firstColon > 0 && firstColon === lastColon) {
    const portPart = trimmed.slice(firstColon + 1);
    if (/^\d{1,5}$/.test(portPart)) {
      return trimmed.slice(0, firstColon);
    }
  }

  return trimmed;
}

/**
 * Validates an IP string (or comma-delimited XFF chain) using `node:net` `isIP`,
 * selecting the rightmost untrusted proxy hop per `TRUST_PROXY_HOPS` (default 1).
 * Falls back to `"unknown"` when no valid IP address is present.
 */
export function normalizeClientIp(raw: string | null | undefined): string {
  if (typeof raw !== "string" || !raw.trim()) {
    return "unknown";
  }

  const parts = raw
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  if (parts.length === 0) {
    return "unknown";
  }

  const hops = getTrustProxyHops();
  const targetIdx = Math.max(0, parts.length - hops);
  const candidate = stripOptionalPort(parts[targetIdx] ?? "");
  if (candidate && isIP(candidate) !== 0) {
    return candidate;
  }

  return "unknown";
}

/**
 * Extracts the trusted client IP from an incoming HTTP `Request`:
 * 1. Rightmost untrusted proxy hop in `x-forwarded-for` (`TRUST_PROXY_HOPS`, default 1)
 * 2. Fallback to `x-real-ip`
 * 3. Validated with `isIP` from `node:net`, falling back to `"unknown"`.
 */
export function extractTrustedClientIp(request: Request): string {
  const xff = request.headers.get("x-forwarded-for");
  if (xff) {
    const fromXff = normalizeClientIp(xff);
    if (fromXff !== "unknown") {
      return fromXff;
    }
  }

  const realIp = request.headers.get("x-real-ip");
  if (realIp) {
    const cleaned = stripOptionalPort(realIp);
    if (cleaned && isIP(cleaned) !== 0) {
      return cleaned;
    }
  }

  return "unknown";
}

/**
 * Safely URL-decodes a dynamic route token parameter, falling back to the raw string
 * if malformed percent-encoding is supplied.
 */
export function safeDecodeToken(raw: string | null | undefined): string {
  const input = typeof raw === "string" ? raw : "";
  try {
    return decodeURIComponent(input);
  } catch {
    return input;
  }
}
