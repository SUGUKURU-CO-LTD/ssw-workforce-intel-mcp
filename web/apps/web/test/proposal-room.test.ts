/**
 * Surface B: B2B Live Proposal Room Integration & Zero-PII Airlock Tests (`proposal-room.test.ts`).
 *
 * Verifies:
 * 1. `GET /api/proposals/demo-kumamoto` (`200`), valid A2UI v1.0 surfaces for
 *    `intel_generate_sales_pitch_pack`, `intel_simulate_dispatch_unit_economics`, and
 *    `intel_plan_recruitment_leadtime`, plus strict `upstreamSpy` proof that ZERO
 *    company/contact PII ever leaves Zone 1.
 * 2. Unknown token -> `404`.
 * 3. `PATCH /api/proposals/demo-kumamoto` updating wage & headcount -> updates
 *    `deal.expected_revenue` and returns live A2UI v1.0 `updateDataModel` patches in `<50ms`.
 * 4. `POST /api/proposals/demo-kumamoto/accept` with below-FY2026-min-wage (`980`) ->
 *    HTTP `422` statutory block (`MIN_WAGE_VIOLATION`) and zero MCP calls.
 * 5. `POST /api/proposals/demo-kumamoto/accept` with compliant wage -> HTTP `200`,
 *    `dealStage === "agreement"`, zero MCP calls, and auto-generated `portalToken`
 *    resolvable via `getPhase3Store().getPortalBundle(portalToken)`.
 * 6. Standalone embedded fallback mode (`ECONNREFUSED`) works seamlessly on `demo-miyazaki`.
 */

import {
  createWorkforceA2uiRuntime,
  type A2uiWireMessage,
} from "@sugukuru/workforce-a2ui-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimitStore } from "../../../../src/http-security.js";
import { app as phase1HonoApp } from "../../../../src/index.js";
import { POST as postProposalAccept } from "../src/app/api/proposals/[token]/accept/route";
import {
  GET as getProposal,
  PATCH as patchProposal,
} from "../src/app/api/proposals/[token]/route";
import { setUpstreamFetchOverride } from "../src/lib/mcp-upstream";
import {
  getPhase3Store,
  resetDemoStoreForTesting,
} from "../src/lib/phase3";

const KUMAMOTO_ZONE1_PII_MARKERS = [
  "株式会社くまもとグリーンファーム",
  "カブシキガイシャクマモトグリーンファーム",
  "肥後 健一",
  "肥後 美咲",
  "5330001012345",
  "0965-52-1122",
  "kenichi@kumamoto-green.example.jp",
  "鏡町上鏡",
] as const;

function makeTokenContext(token: string): { params: Promise<{ token: string }> } {
  return { params: Promise.resolve({ token }) };
}

beforeEach(() => {
  resetRateLimitStore();
  resetDemoStoreForTesting();
  delete process.env.WORKFORCE_UPSTREAM_MODE;

  setUpstreamFetchOverride(async (input, init) => {
    const req = input instanceof Request ? input : new Request(String(input), init);
    return phase1HonoApp.fetch(req);
  });
});

afterEach(() => {
  setUpstreamFetchOverride(null);
  resetRateLimitStore();
  resetDemoStoreForTesting();
  delete process.env.WORKFORCE_UPSTREAM_MODE;
});

describe("Surface B: /api/proposals/[token] & /api/proposals/[token]/accept", () => {
  it("GET /api/proposals/demo-kumamoto returns 200 with 3 valid A2UI v1.0 surfaces and sends ZERO company/contact PII to MCP upstream", async () => {
    const capturedBodies: string[] = [];
    const upstreamSpy = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (typeof init?.body === "string") {
        capturedBodies.push(init.body);
      }
      const req = input instanceof Request ? input : new Request(String(input), init);
      return phase1HonoApp.fetch(req);
    });
    setUpstreamFetchOverride(upstreamSpy);

    const res = await getProposal(
      new Request("http://localhost:3000/api/proposals/demo-kumamoto"),
      makeTokenContext("demo-kumamoto"),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("x-workforce-upstream-mode")).toBe("remote");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");

    const body = (await res.json()) as {
      proposal: { token: string; prefecture: string; hourly_rate_yen: number; requested_count: number };
      company: { name: string; corporate_number: string; email: string };
      deal: { stage: string; expected_revenue: number };
      minWage2026Yen: number;
      minWageEvaluation: { minWageViolation: boolean };
      surfaces: {
        pitchPack: A2uiWireMessage[];
        economics: A2uiWireMessage[];
        leadtime: A2uiWireMessage[];
      };
      upstreamMode: string;
    };

    expect(body.proposal.token).toBe("demo-kumamoto");
    expect(body.company.name).toBe("株式会社くまもとグリーンファーム");
    expect(body.company.corporate_number).toBe("5330001012345");
    expect(body.deal.stage).toBe("proposal");
    expect(body.minWage2026Yen).toBe(1092);
    expect(body.minWageEvaluation.minWageViolation).toBe(false);
    expect(body.upstreamMode).toBe("remote");

    // Verify all 3 surfaces are genuine A2UI v1.0 wire payloads and parse into MessageProcessor
    const runtime = createWorkforceA2uiRuntime();
    for (const [key, messages] of Object.entries(body.surfaces)) {
      expect(messages.length, `surface ${key} should have 3 A2UI messages`).toBe(3);
      expect(messages[0]?.version).toBe("1.0");
      expect(messages[0]?.createSurface).toBeDefined();
      expect(messages[1]?.updateComponents).toBeDefined();
      expect(messages[2]?.updateDataModel).toBeDefined();
      const rendered = runtime.applyMessages(messages);
      expect(rendered.length).toBeGreaterThanOrEqual(1);
    }
    runtime.dispose();

    // STRICT ZERO-PII PROOF: 3 upstream tool calls executed, ZERO PII markers ever transmitted!
    expect(upstreamSpy).toHaveBeenCalledTimes(3);
    const allOutboundPayload = capturedBodies.join("\n");
    for (const pii of KUMAMOTO_ZONE1_PII_MARKERS) {
      expect(allOutboundPayload).not.toContain(pii);
    }
    expect(allOutboundPayload).toContain("熊本県");
    expect(allOutboundPayload).toContain("八代市");
  });

  it("GET /api/proposals/unknown-token returns 404 without calling MCP upstream", async () => {
    const upstreamSpy = vi.fn(async () => new Response("{}"));
    setUpstreamFetchOverride(upstreamSpy);

    const res = await getProposal(
      new Request("http://localhost:3000/api/proposals/unknown-token-404"),
      makeTokenContext("unknown-token-404"),
    );

    expect(res.status).toBe(404);
    expect(upstreamSpy).not.toHaveBeenCalled();
  });

  it("PATCH /api/proposals/demo-kumamoto updates wage & headcount, recalculates expected_revenue, and returns live A2UI patch in <50ms with zero PII", async () => {
    const capturedBodies: string[] = [];
    const upstreamSpy = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (typeof init?.body === "string") {
        capturedBodies.push(init.body);
      }
      const req = input instanceof Request ? input : new Request(String(input), init);
      return phase1HonoApp.fetch(req);
    });
    setUpstreamFetchOverride(upstreamSpy);

    const initialBundle = await getPhase3Store().getProposalBundle("demo-kumamoto");
    expect(initialBundle).not.toBeNull();
    const initialRevenue = initialBundle!.deal.expected_revenue;

    // Warmup first PATCH call so JIT/module initialization is excluded from <50ms hot-path measurement
    const warmupRes = await patchProposal(
      new Request("http://localhost:3000/api/proposals/demo-kumamoto", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          hourlyRateYen: 1250,
          requestedCount: 5,
        }),
      }),
      makeTokenContext("demo-kumamoto"),
    );
    expect(warmupRes.status).toBe(200);

    // Hot-path slider PATCH measurement (<50ms)
    const t0 = performance.now();
    const res = await patchProposal(
      new Request("http://localhost:3000/api/proposals/demo-kumamoto", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          hourlyRateYen: 1320,
          requestedCount: 6,
          expectedAnnualStandbyDays: 8,
          targetNetMarginRate: 0.2,
        }),
      }),
      makeTokenContext("demo-kumamoto"),
    );
    const elapsedMs = performance.now() - t0;

    expect(res.status).toBe(200);
    expect(elapsedMs).toBeLessThan(50);

    const data = (await res.json()) as {
      proposal: {
        hourly_rate_yen: number;
        requested_count: number;
        billing_rate_yen: number;
        expected_annual_standby_days: number;
      };
      deal: { expected_revenue: number };
      economicsMetrics: {
        recommendedBillingRateYen: number | null;
        disclosedMarginRate: number | null;
      };
      a2uiMessages: A2uiWireMessage[];
      upstreamMode: string;
    };

    expect(data.proposal.hourly_rate_yen).toBe(1320);
    expect(data.proposal.requested_count).toBe(6);
    expect(data.proposal.expected_annual_standby_days).toBe(8);
    expect(data.deal.expected_revenue).toBeGreaterThan(initialRevenue);
    expect(data.economicsMetrics.recommendedBillingRateYen).toBeGreaterThan(1320);
    expect(data.economicsMetrics.disclosedMarginRate).toBeGreaterThan(0);

    // Confirm valid A2UI v1.0 `updateDataModel` patch
    expect(data.a2uiMessages.length).toBeGreaterThanOrEqual(1);
    expect(data.a2uiMessages[0]?.version).toBe("1.0");
    expect(data.a2uiMessages[0]?.updateDataModel).toBeDefined();

    // Confirm ZERO Zone 1 PII escaped during PATCH calls
    const allOutbound = capturedBodies.join("\n");
    for (const pii of KUMAMOTO_ZONE1_PII_MARKERS) {
      expect(allOutbound).not.toContain(pii);
    }
  });

  it("POST /api/proposals/demo-kumamoto/accept returns HTTP 422 statutory block when hourlyRateYen (980) is below FY2026 Kumamoto min wage (1,092)", async () => {
    // Lower proposal hourly rate below FY2026 Kumamoto minimum wage (1,092 JPY)
    const patchRes = await patchProposal(
      new Request("http://localhost:3000/api/proposals/demo-kumamoto", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ hourlyRateYen: 980 }),
      }),
      makeTokenContext("demo-kumamoto"),
    );
    expect(patchRes.status).toBe(200);

    const upstreamSpy = vi.fn(async () => new Response("{}"));
    setUpstreamFetchOverride(upstreamSpy);

    const acceptRes = await postProposalAccept(
      new Request("http://localhost:3000/api/proposals/demo-kumamoto/accept", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          acceptedBy: "肥後 健一",
          confirmTerms: true,
        }),
      }),
      makeTokenContext("demo-kumamoto"),
    );

    expect(acceptRes.status).toBe(422);
    const errBody = (await acceptRes.json()) as {
      error: string;
      minWage2026Yen: number;
      hourlyRateYen: number;
      shortfallYen: number;
    };
    expect(errBody.error).toBe("MIN_WAGE_VIOLATION");
    expect(errBody.minWage2026Yen).toBe(1092);
    expect(errBody.hourlyRateYen).toBe(980);
    expect(errBody.shortfallYen).toBe(112);

    // Confirm deal stage remained "proposal" and ZERO MCP calls occurred
    const afterBundle = await getPhase3Store().getProposalBundle("demo-kumamoto");
    expect(afterBundle?.deal.stage).toBe("proposal");
    expect(afterBundle?.proposal.portal_token).toBeNull();
    expect(upstreamSpy).not.toHaveBeenCalled();
  });

  it("POST /api/proposals/demo-kumamoto/accept with compliant wage returns 200, transitions deal to agreement, and auto-creates a valid portal session with zero MCP calls", async () => {
    const upstreamSpy = vi.fn(async () => new Response("{}"));
    setUpstreamFetchOverride(upstreamSpy);

    const acceptRes = await postProposalAccept(
      new Request("http://localhost:3000/api/proposals/demo-kumamoto/accept", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          acceptedBy: "肥後 健一",
          confirmTerms: true,
        }),
      }),
      makeTokenContext("demo-kumamoto"),
    );

    expect(acceptRes.status).toBe(200);
    const body = (await acceptRes.json()) as {
      ok: boolean;
      dealStage: string;
      portalToken: string;
      portalUrl: string;
      acceptedAt: string;
    };

    expect(body.ok).toBe(true);
    expect(body.dealStage).toBe("agreement");
    expect(body.portalToken).toMatch(/^portal_[A-Za-z0-9_-]{32}$/);
    expect(body.portalUrl).toBe(`/portal/${body.portalToken}`);
    expect(Number.isNaN(Date.parse(body.acceptedAt))).toBe(false);

    // STRICT ZONE 1 PROOF: ZERO MCP upstream calls occurred during agreement/signing!
    expect(upstreamSpy).not.toHaveBeenCalled();

    // C2: Subsequent PATCH and duplicate POST /accept return HTTP 409 Conflict (immutability)
    const postAcceptPatch = await patchProposal(
      new Request("http://localhost:3000/api/proposals/demo-kumamoto", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ hourlyRateYen: 1500 }),
      }),
      makeTokenContext("demo-kumamoto"),
    );
    expect(postAcceptPatch.status).toBe(409);

    const duplicateAccept = await postProposalAccept(
      new Request("http://localhost:3000/api/proposals/demo-kumamoto/accept", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          acceptedBy: "別担当者",
          confirmTerms: true,
        }),
      }),
      makeTokenContext("demo-kumamoto"),
    );
    expect(duplicateAccept.status).toBe(409);

    // Verify auto-generated portalToken exists in Zone 1 store and links to the agreed deal
    const portalBundle = await getPhase3Store().getPortalBundle(body.portalToken);
    expect(portalBundle).not.toBeNull();
    expect(portalBundle?.company.id).toBe("comp_kumamoto_green");
    expect(portalBundle?.deal.stage).toBe("agreement");
    expect(portalBundle?.session.contact_name).toBe("肥後 健一");
    expect(portalBundle?.deal.portal_progress).toBe(0);
  });

  it("rejects PII/digits in cropTypes via PATCH with 400 BEFORE mutating the store (H3)", async () => {
    const badPatchRes = await patchProposal(
      new Request("http://localhost:3000/api/proposals/demo-kumamoto", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          cropTypes: ["トマト", "kenichi@example.jp"],
        }),
      }),
      makeTokenContext("demo-kumamoto"),
    );
    expect(badPatchRes.status).toBe(400);

    // Subsequent GET MUST still succeed (store was NOT poisoned)
    const getRes = await getProposal(
      new Request("http://localhost:3000/api/proposals/demo-kumamoto"),
      makeTokenContext("demo-kumamoto"),
    );
    expect(getRes.status).toBe(200);
    const data = (await getRes.json()) as { proposal: { crop_types: string[] } };
    expect(data.proposal.crop_types).toEqual(["施設園芸", "トマト"]);
  });

  it("falls back cleanly to deterministic embedded engine when MCP server is unreachable on demo-miyazaki", async () => {
    setUpstreamFetchOverride(async () => {
      throw new TypeError("fetch failed: ECONNREFUSED 127.0.0.1:8081");
    });

    const getRes = await getProposal(
      new Request("http://localhost:3000/api/proposals/demo-miyazaki"),
      makeTokenContext("demo-miyazaki"),
    );
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("x-workforce-upstream-mode")).toBe("embedded");
    const getBody = (await getRes.json()) as {
      minWage2026Yen: number;
      surfaces: { pitchPack: unknown[]; economics: unknown[]; leadtime: unknown[] };
      upstreamMode: string;
    };
    expect(getBody.minWage2026Yen).toBe(1085);
    expect(getBody.upstreamMode).toBe("embedded");
    expect(getBody.surfaces.pitchPack).toHaveLength(3);
    expect(getBody.surfaces.economics).toHaveLength(3);
    expect(getBody.surfaces.leadtime).toHaveLength(3);

    const patchRes = await patchProposal(
      new Request("http://localhost:3000/api/proposals/demo-miyazaki", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ hourlyRateYen: 1220, requestedCount: 8 }),
      }),
      makeTokenContext("demo-miyazaki"),
    );
    expect(patchRes.status).toBe(200);
    expect(patchRes.headers.get("x-workforce-upstream-mode")).toBe("embedded");
  });
});
