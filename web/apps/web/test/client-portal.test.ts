/**
 * Surface C Integration & Zero-PII Security Tests (`web/apps/web/test/client-portal.test.ts`).
 *
 * Verifies:
 * 1. `GET /api/corporate-number/[number]` valid 13-digit NTA check digit (`200`) vs invalid (`400`).
 * 2. `GET /api/portal/demo-portal-kumamoto` (`200`, `threeDocsPreview`, `overtimeSimulation`,
 *    `complianceCalendar`, live A2UI v1.0 `leadtimeSurface`, and strict Zero-PII upstream airlock).
 * 3. Sequential onboarding Steps 1–6 via `PATCH /api/portal/demo-portal-kumamoto`:
 *    - `deals.portal_progress`: 0 -> 17 -> 33 -> 50 -> 67 -> 83 -> 100
 *    - Step 4 stamps `explanation_confirmed_at` & `explanation_ip_address` (労働者派遣法第36条)
 *    - Step 5 switches `"1日8時間超"` vs `"週40時間超"` & detects freee billing drift (`新保農園パターン`)
 *    - Step 6 sets `company.portal_completed = true` and `deals.stage = "preparation"`
 * 4. Post-onboarding Active Dispatch Ops actions:
 *    - `action: "log_patrol_visit"` (月1回巡回訪問)
 *    - `action: "update_filing_step"` (`dispatch_change` +14d step advancement).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getCorporateNumber } from "../src/app/api/corporate-number/[number]/route";
import {
  GET as getPortal,
  PATCH as patchPortal,
  type PortalApiResponse,
} from "../src/app/api/portal/[token]/route";
import { setUpstreamFetchOverride } from "../src/lib/mcp-upstream";
import { DEMO_PORTAL_TOKENS, resetDemoStoreForTesting } from "../src/lib/phase3";

beforeEach(() => {
  resetDemoStoreForTesting();
  process.env.WORKFORCE_UPSTREAM_MODE = "embedded";
  setUpstreamFetchOverride(null);
});

afterEach(() => {
  setUpstreamFetchOverride(null);
  delete process.env.WORKFORCE_UPSTREAM_MODE;
  resetDemoStoreForTesting();
});

describe("GET /api/corporate-number/[number]", () => {
  it("returns 200 with auto-filled agricultural corporation for valid 13-digit NTA numbers", async () => {
    const res = await getCorporateNumber(
      new Request("http://localhost:3000/api/corporate-number/5330001012345"),
      { params: Promise.resolve({ number: "5330001012345" }) },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      valid: boolean;
      found: boolean;
      corporateNumber: string;
      companyName: string;
      address: string;
      source: string;
    };
    expect(body.valid).toBe(true);
    expect(body.found).toBe(true);
    expect(body.corporateNumber).toBe("5330001012345");
    expect(body.companyName).toBe("株式会社くまもとグリーンファーム");
    expect(body.address).toContain("熊本県八代市");
    expect(body.source).toBe("seeded_registry");

    // Hyphenated valid corporate number is normalized cleanly
    const hyphenRes = await getCorporateNumber(
      new Request("http://localhost:3000/api/corporate-number/9-3500-0102-4681"),
      { params: Promise.resolve({ number: "9-3500-0102-4681" }) },
    );
    expect(hyphenRes.status).toBe(200);
    const hyphenBody = (await hyphenRes.json()) as {
      valid: boolean;
      corporateNumber: string;
      companyName: string;
    };
    expect(hyphenBody.valid).toBe(true);
    expect(hyphenBody.corporateNumber).toBe("9350001024681");
    expect(hyphenBody.companyName).toBe("みやざきサンシャイン農園株式会社");
  });

  it("returns 400 for invalid NTA check digit or malformed corporate number", async () => {
    const badCheckRes = await getCorporateNumber(
      new Request("http://localhost:3000/api/corporate-number/4330001012345"),
      { params: Promise.resolve({ number: "4330001012345" }) },
    );
    expect(badCheckRes.status).toBe(400);
    const badCheckBody = (await badCheckRes.json()) as { valid: boolean; error: string };
    expect(badCheckBody.valid).toBe(false);
    expect(badCheckBody.error).toContain("チェックデジット");

    const shortRes = await getCorporateNumber(
      new Request("http://localhost:3000/api/corporate-number/123456"),
      { params: Promise.resolve({ number: "123456" }) },
    );
    expect(shortRes.status).toBe(400);
    const shortBody = (await shortRes.json()) as { valid: boolean };
    expect(shortBody.valid).toBe(false);
  });
});

describe("GET /api/portal/[token] & Zero-PII Airlock", () => {
  it("loads demo-portal-kumamoto with 3-docs, overtime sim, compliance calendar, and zero PII forwarded to MCP upstream", async () => {
    delete process.env.WORKFORCE_UPSTREAM_MODE;
    const capturedBodies: string[] = [];

    const upstreamSpy = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      if (typeof init?.body === "string") {
        capturedBodies.push(init.body);
      }
      // Return 503 so mcp-upstream cleanly falls back to embedded A2UI v1.0 surface after recording body
      return new Response("upstream unavailable", { status: 503 });
    });
    setUpstreamFetchOverride(upstreamSpy);

    const res = await getPortal(
      new Request(`http://localhost:3000/api/portal/${DEMO_PORTAL_TOKENS.kumamoto}`),
      { params: Promise.resolve({ token: DEMO_PORTAL_TOKENS.kumamoto }) },
    );
    expect(res.status).toBe(200);

    const data = (await res.json()) as PortalApiResponse;
    expect(data.session.token).toBe(DEMO_PORTAL_TOKENS.kumamoto);
    expect(data.company.name).toBe("株式会社くまもとグリーンファーム");
    expect(data.deal.portal_progress).toBe(0);
    expect(data.sites.length).toBeGreaterThanOrEqual(1);
    expect(data.attendanceRule.overtime_calculation).toBe("1日8時間超");

    // 派遣3点セット
    expect(data.threeDocsPreview.documents).toHaveLength(3);
    expect(data.threeDocsPreview.completenessScore).toBe(100);

    // Step 5 Overtime Simulation
    expect(data.overtimeSimulation.dailyRuleBreakdown.method).toBe("1日8時間超");
    expect(data.overtimeSimulation.weeklyRuleBreakdown.method).toBe("週40時間超");
    expect(data.overtimeSimulation.disclosedMarginPercent).toBeGreaterThan(0);

    // Compliance Calendar (patrolVisits + dispatchChangeFilings)
    expect(data.complianceCalendar.patrolVisits.length).toBeGreaterThanOrEqual(1);
    expect(data.complianceCalendar.dispatchChangeFilings.length).toBeGreaterThanOrEqual(3);
    expect(
      data.complianceCalendar.dispatchChangeFilings.some(
        (f) => f.case_type === "dispatch_change",
      ),
    ).toBe(true);

    // Live A2UI v1.0 Leadtime Surface
    expect(data.leadtimeSurface).not.toBeNull();
    expect(data.leadtimeSurface?.toolName).toBe("intel_plan_recruitment_leadtime");
    expect(data.leadtimeSurface?.messages).toHaveLength(3);

    // STRICT ZERO-PII PROOF: Inspect exact payload sent toward MCP upstream
    expect(upstreamSpy).toHaveBeenCalledTimes(1);
    expect(capturedBodies).toHaveLength(1);
    const sentPayload = JSON.parse(capturedBodies[0]!) as {
      toolName: string;
      arguments: Record<string, unknown>;
    };
    expect(sentPayload.toolName).toBe("intel_plan_recruitment_leadtime");
    expect(Object.keys(sentPayload.arguments).sort()).toEqual([
      "prefecture",
      "requestedCount",
      "targetStartDate",
      "track",
    ]);
    const serialized = capturedBodies[0]!;
    expect(serialized).not.toContain("くまもとグリーンファーム");
    expect(serialized).not.toContain("肥後");
    expect(serialized).not.toContain("5330001012345");
    expect(serialized).not.toContain("0965-52-1122");
    expect(serialized).not.toContain("kenichi@kumamoto-green.example.jp");
  });

  it("returns 404 for unknown portal token", async () => {
    const res = await getPortal(
      new Request("http://localhost:3000/api/portal/non-existent-token"),
      { params: Promise.resolve({ token: "non-existent-token" }) },
    );
    expect(res.status).toBe(404);
  });
});

describe("PATCH /api/portal/[token] — Steps 1–6 Onboarding & Active Dispatch Ops", () => {
  it("completes Steps 1–6 sequentially, enforces Step 4 IP audit, Step 5 overtime switch + drift detection, and Step 6 preparation transition", async () => {
    const upstreamSpy = vi.fn(async () => new Response("{}", { status: 200 }));
    setUpstreamFetchOverride(upstreamSpy);
    const token = DEMO_PORTAL_TOKENS.kumamoto;
    const url = `http://localhost:3000/api/portal/${token}`;

    // Step 1: Rejects invalid corporate number with 400
    const badStep1 = await patchPortal(
      new Request(url, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          step: 1,
          corporate_number: "1111111111111",
        }),
      }),
      { params: Promise.resolve({ token }) },
    );
    expect(badStep1.status).toBe(400);

    // Step 1: Valid update -> portal_progress = 17
    const step1Res = await patchPortal(
      new Request(url, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          step: 1,
          corporate_number: "5330001012345",
          name: "株式会社くまもとグリーンファーム",
          representative: "肥後 健一",
          address: "熊本県八代市鏡町上鏡123-4",
          phone: "0965-52-1122",
          email: "kenichi@kumamoto-green.example.jp",
        }),
      }),
      { params: Promise.resolve({ token }) },
    );
    expect(step1Res.status).toBe(200);
    const s1 = (await step1Res.json()) as PortalApiResponse;
    expect(s1.session.step1_completed).toBe(true);
    expect(s1.deal.portal_progress).toBe(17);

    // Step 2: Update dispatch_sites & refresh 派遣3点セット preview -> portal_progress = 33
    const step2Res = await patchPortal(
      new Request(url, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          step: 2,
          site_name: "八代鏡町 第3スマートトマトハウス",
          address: "熊本県八代市鏡町上鏡123-4",
          supervisor_name: "肥後 健一",
          supervisor_contact: "0965-52-9999",
          complaint_handler_name: "肥後 美咲",
          work_description: "スマートハウス内トマト収穫・環境制御補助・選果梱包",
          working_hours: { start: "08:00", end: "17:00", break_minutes: 60 },
          working_days: "月〜金（農繁期シフト制）",
          overtime_expected_hours: 20,
        }),
      }),
      { params: Promise.resolve({ token }) },
    );
    expect(step2Res.status).toBe(200);
    const s2 = (await step2Res.json()) as PortalApiResponse;
    expect(s2.session.step2_completed).toBe(true);
    expect(s2.deal.portal_progress).toBe(33);
    expect(s2.sites[0]?.site_name).toBe("八代鏡町 第3スマートトマトハウス");
    expect(s2.threeDocsPreview.completenessScore).toBe(100);
    expect(
      s2.threeDocsPreview.individualContract.fields.some((f) =>
        f.value.includes("八代鏡町 第3スマートトマトハウス"),
      ),
    ).toBe(true);

    // Step 3: Record required GCS documents -> portal_progress = 50
    const step3Res = await patchPortal(
      new Request(url, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          step: 3,
          documents: [
            { category: "business_license", fileName: "touki_kumamoto_2026.pdf" },
            { category: "labor_agreement", fileName: "roshi_kyotei_2026.pdf" },
          ],
        }),
      }),
      { params: Promise.resolve({ token }) },
    );
    expect(step3Res.status).toBe(200);
    const s3 = (await step3Res.json()) as PortalApiResponse;
    expect(s3.session.step3_completed).toBe(true);
    expect(s3.deal.portal_progress).toBe(50);
    expect(
      s3.session.documents.some((d) =>
        d.gcsPath.startsWith(`gs://sugukuru-visa-docs/${s3.session.id}/business_license_`),
      ),
    ).toBe(true);

    // Step 4: Missing statutory checkbox is rejected (400)
    const badStep4 = await patchPortal(
      new Request(url, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          step: 4,
          confirmedLaw36: true,
          confirmedMarginDisclosure: true,
          confirmedRoshiKyotei: false,
          confirmedAgriCouncil: true,
        }),
      }),
      { params: Promise.resolve({ token }) },
    );
    expect(badStep4.status).toBe(400);

    // Step 4: All 4 statutory confirmations -> stamps explanation_confirmed_at & IP -> portal_progress = 67
    const step4Res = await patchPortal(
      new Request(url, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "203.0.113.77, 10.0.0.1",
        },
        body: JSON.stringify({
          step: 4,
          confirmedLaw36: true,
          confirmedMarginDisclosure: true,
          confirmedRoshiKyotei: true,
          confirmedAgriCouncil: true,
        }),
      }),
      { params: Promise.resolve({ token }) },
    );
    expect(step4Res.status).toBe(200);
    const s4 = (await step4Res.json()) as PortalApiResponse;
    expect(s4.session.step4_completed).toBe(true);
    expect(s4.session.explanation_confirmed_at).not.toBeNull();
    expect(s4.session.explanation_ip_address).toBe("203.0.113.77");
    expect(s4.deal.portal_progress).toBe(67);

    // Step 5: Switch to "週40時間超" & inject +5.5h timecard drift -> portal_progress = 83
    const rawHours = s4.overtimeSimulation.totalHoursMonthlyPerPerson;
    const step5Res = await patchPortal(
      new Request(url, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          step: 5,
          method: "timecard",
          method_details: "AMANO BX2000 + Cybozu打刻照合",
          standard_start: "08:00",
          standard_end: "17:00",
          standard_break: 60,
          standard_days_per_week: 5,
          overtime_calculation: "週40時間超",
          report_method: "タイムカード写真 + Excel集計表",
          report_deadline: "翌月第2営業日 17:00",
          reportedMonthlyHoursPerPerson: rawHours + 5.5,
        }),
      }),
      { params: Promise.resolve({ token }) },
    );
    expect(step5Res.status).toBe(200);
    const s5 = (await step5Res.json()) as PortalApiResponse;
    expect(s5.session.step5_completed).toBe(true);
    expect(s5.deal.portal_progress).toBe(83);
    expect(s5.attendanceRule.overtime_calculation).toBe("週40時間超");
    expect(s5.overtimeSimulation.selectedMethod).toBe("週40時間超");
    expect(s5.overtimeSimulation.ruleComparison.absMonthlyInvoiceDeltaTotalYen).toBeGreaterThan(
      0,
    );
    expect(s5.overtimeSimulation.driftWarning.detected).toBe(true);
    expect(s5.overtimeSimulation.driftWarning.diffHoursPerPerson).toBe(5.5);
    expect(s5.overtimeSimulation.driftWarning.monthlyBillingRiskYen).toBeGreaterThan(0);

    // Step 6: Electronic signature -> portal_completed = true, portal_progress = 100, stage = "preparation"
    const step6Res = await patchPortal(
      new Request(url, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          step: 6,
          signerName: "肥後 健一",
          agreedToContracts: true,
        }),
      }),
      { params: Promise.resolve({ token }) },
    );
    expect(step6Res.status).toBe(200);
    const s6 = (await step6Res.json()) as PortalApiResponse;
    expect(s6.session.step6_completed).toBe(true);
    expect(s6.session.signed_at).not.toBeNull();
    expect(s6.session.signer_name).toBe("肥後 健一");
    expect(s6.company.portal_completed).toBe(true);
    expect(s6.deal.portal_progress).toBe(100);
    expect(s6.deal.stage).toBe("preparation");

    // Zero-PII Guarantee: ZERO MCP upstream calls occurred during Zone 1 PII mutations
    expect(upstreamSpy).not.toHaveBeenCalled();
  });

  it("logs a monthly patrol visit and advances a dispatch_change filing step in Active Dispatch Ops", async () => {
    const token = DEMO_PORTAL_TOKENS.kumamoto;
    const url = `http://localhost:3000/api/portal/${token}`;

    const beforeRes = await getPortal(new Request(`${url}?includeLeadtime=false`), {
      params: Promise.resolve({ token }),
    });
    const before = (await beforeRes.json()) as PortalApiResponse;
    const initialCompletedVisits = before.complianceCalendar.patrolCompliance.totalCompleted;
    const targetFiling = before.complianceCalendar.dispatchChangeFilings.find(
      (f) => f.case_type === "dispatch_change",
    );
    expect(targetFiling).toBeDefined();

    // 1. Log monthly patrol visit
    const today = before.complianceCalendar.asOfDate;
    const patrolRes = await patchPortal(
      new Request(url, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "log_patrol_visit",
          visit: {
            visit_date: today,
            inspector_name: "ヨファ",
            status: "completed",
            summary: "月次定期巡回完了。トマトハウス安全衛生・スタッフ面談良好。",
          },
        }),
      }),
      { params: Promise.resolve({ token }) },
    );
    expect(patrolRes.status).toBe(200);
    const afterPatrol = (await patrolRes.json()) as PortalApiResponse;
    expect(afterPatrol.complianceCalendar.patrolCompliance.totalCompleted).toBe(
      initialCompletedVisits + 1,
    );
    expect(afterPatrol.complianceCalendar.patrolCompliance.status).toBe("compliant");
    expect(afterPatrol.complianceCalendar.patrolVisits[0]?.summary).toContain(
      "月次定期巡回完了",
    );

    // 2. Advance dispatch_change filing step -> SUBMITTED -> COMPLETED
    const submitRes = await patchPortal(
      new Request(url, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "update_filing_step",
          filingId: targetFiling!.id,
          step: "SUBMITTED",
          note: "福岡出入国在留管理局熊本出張所へオンライン提出済。",
        }),
      }),
      { params: Promise.resolve({ token }) },
    );
    expect(submitRes.status).toBe(200);
    const afterSubmit = (await submitRes.json()) as PortalApiResponse;
    const submittedFiling = afterSubmit.complianceCalendar.dispatchChangeFilings.find(
      (f) => f.id === targetFiling!.id,
    );
    expect(submittedFiling?.step).toBe("SUBMITTED");
    expect(submittedFiling?.note).toContain("オンライン提出済");

    const completeRes = await patchPortal(
      new Request(url, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "update_filing_step",
          filingId: targetFiling!.id,
          step: "COMPLETED",
        }),
      }),
      { params: Promise.resolve({ token }) },
    );
    expect(completeRes.status).toBe(200);
    const afterComplete = (await completeRes.json()) as PortalApiResponse;
    const completedFiling = afterComplete.complianceCalendar.dispatchChangeFilings.find(
      (f) => f.id === targetFiling!.id,
    );
    expect(completedFiling?.step).toBe("COMPLETED");
    expect(completedFiling?.isClosed).toBe(true);
    expect(afterComplete.complianceCalendar.summary.activeFilings).toBe(
      before.complianceCalendar.summary.activeFilings - 1,
    );
  });
});
