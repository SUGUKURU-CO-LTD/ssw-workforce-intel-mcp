/**
 * End-to-end integration tests for ALL 29 Workforce Intel MCP tools dispatched
 * through `dispatchToolCall` + `buildA2uiFullMessages` across both `"public"` and `"sugukuru"` editions.
 */

import { describe, expect, it } from "vitest";
import {
  A2UI_VERSION,
  A2uiAgentToRendererMessageSchema,
  ALL_WORKFORCE_TOOL_NAMES,
  buildA2uiFullMessages,
  findPublicEditionLeaks,
  type WorkforceToolName,
} from "../../src/a2ui/index.js";
import { CsvDataFetcher } from "../../src/adapters/csv-data-fetcher.js";
import type { McpEdition } from "../../src/core/index.js";
import { createMcpServer } from "../../src/mcp-server.js";
import {
  dispatchToolCall,
  getToolDispatcher,
} from "../../src/tools/register-standard-tool.js";

const SAMPLE_ARGS_BY_TOOL: Record<WorkforceToolName, Record<string, unknown>> = {
  intel_get_ssw_stats: { industry: "農業", prefecture: "鹿児島県" },
  intel_find_underserved_regions: { industry: "農業" },
  intel_compare_prefectures: {
    prefectures: ["鹿児島県", "熊本県", "茨城県"],
    industry: "農業",
  },
  intel_get_industry_growth: { industry: "農業" },
  intel_recommend_target_regions: { industry: "農業", topN: 5 },
  intel_get_competition_density: { industry: "農業", prefecture: "鹿児島県" },
  intel_get_quota_status: { industry: "農業", includeNew2024: true },
  intel_find_branch_candidates: { industry: "農業", topN: 5 },
  intel_find_branch_candidates_v2: { industry: "農業", topN: 5 },
  intel_forecast_ssw_demand: { industry: "農業", prefecture: "鹿児島県" },
  intel_generate_insight_article: { industry: "農業", targetPlatform: "internal" },
  intel_get_indonesian_supply: { industry: "農業" },
  intel_get_sending_org_capacity: { industry: "農業" },
  intel_get_regional_dashboard: { prefecture: "鹿児島県", industry: "農業" },
  intel_compare_kyushu_prefectures: { industry: "農業" },
  intel_find_business_opportunities: { industry: "農業", prefecture: "鹿児島県" },
  intel_validate_hypothesis: {
    hypothesis: "鹿児島県の農業分野では特定技能人材の需要が拡大している",
    industry: "農業",
    prefecture: "鹿児島県",
  },
  intel_competitor_intel: { prefecture: "鹿児島県", industry: "農業" },
  intel_get_decision_brief: { prefecture: "鹿児島県", industry: "農業" },
  intel_get_wage_by_visa_status: {},
  intel_get_wage_by_industry: { industry: "農業" },
  intel_get_wage_by_industry_tenure: { industry: "農業" },
  intel_get_agricultural_output: { prefecture: "鹿児島県" },
  intel_get_minimum_wage_premium: { prefecture: "鹿児島県" },
  intel_find_subsidies_for_employer: { prefecture: "鹿児島県", industry: "農業" },
  intel_simulate_dispatch_unit_economics: {
    prefecture: "鹿児島県",
    cropTypes: ["さつまいも"],
    hourlyRateYen: 1200,
  },
  intel_generate_sales_pitch_pack: {
    prefecture: "愛知県",
    cropTypes: ["露地野菜"],
    requestedCount: 5,
    targetStartMonth: "2027-07",
  },
  intel_optimize_dispatch_relay: {
    standbyHeadcount: 2,
    activeSiteCohorts: [
      {
        siteKey: "site-a",
        prefecture: "鹿児島県",
        cropTypes: ["さつまいも"],
        staffCount: 3,
        contractEndMonth: "2027-04",
      },
    ],
    openDealDemands: [
      {
        dealKey: "deal-b",
        prefecture: "茨城県",
        cropTypes: ["さつまいも"],
        requestedCount: 3,
        startMonth: "2027-04",
        endMonth: "2027-10",
      },
    ],
  },
  intel_plan_recruitment_leadtime: {
    targetStartDate: "2027-07-01",
    currentDate: "2026-12-01",
    prefecture: "愛知県",
    requestedCount: 5,
    track: "all",
  },
};

function createTestServer(edition: McpEdition) {
  return createMcpServer(new CsvDataFetcher(), null, null, null, null, {
    isCsvFallback: true,
    edition,
  });
}

describe("A2UI v1.0 builders across all 29 Workforce Intel tools", () => {
  for (const edition of ["public", "sugukuru"] as const) {
    it(`dispatches all 29 tools and builds valid A2UI v1.0 surfaces in edition="${edition}"`, async () => {
      const server = createTestServer(edition);
      const dispatcher = getToolDispatcher(server);
      expect(dispatcher.size).toBe(29);
      expect(ALL_WORKFORCE_TOOL_NAMES).toHaveLength(29);

      for (const toolName of ALL_WORKFORCE_TOOL_NAMES) {
        const args = SAMPLE_ARGS_BY_TOOL[toolName];
        const result = await dispatchToolCall(server, toolName, args);

        expect(result.isError, `${toolName} (${edition}) returned error: ${JSON.stringify(result.content)}`).toBeUndefined();
        expect(result.structuredContent, `${toolName} missing structuredContent`).toBeDefined();

        const messages = buildA2uiFullMessages(
          toolName,
          args,
          result.structuredContent as Record<string, unknown>,
          edition,
        );
        expect(messages).toHaveLength(3);

        for (const msg of messages) {
          const parsed = A2uiAgentToRendererMessageSchema.safeParse(msg);
          expect(parsed.success, `${toolName} (${edition}) invalid v1.0 message`).toBe(true);
          expect(msg.version).toBe(A2UI_VERSION);
        }

        const [createMsg, componentsMsg, dataMsg] = messages;
        expect("createSurface" in createMsg).toBe(true);
        expect("updateComponents" in componentsMsg).toBe(true);
        expect("updateDataModel" in dataMsg).toBe(true);

        // Verify unprefixed `path` and required `value` on updateDataModel
        expect(dataMsg.updateDataModel.path).toBe("/");
        expect(dataMsg.updateDataModel.value).toBeDefined();
        expect(dataMsg.updateDataModel.value).not.toBeNull();

        // Verify AttributionFooter and degraded warning components exist on every surface
        const componentIds = componentsMsg.updateComponents.components.map((c) => c.id);
        expect(
          componentIds.some((id) => id.includes("attribution")),
          `${toolName} missing attribution component`,
        ).toBe(true);
        expect(
          componentIds.some((id) => id.includes("degraded")),
          `${toolName} missing degraded warning component`,
        ).toBe(true);

        // Verify ZERO proprietary leaks in public edition
        if (edition === "public") {
          const leaks = findPublicEditionLeaks(messages);
          expect(leaks, `${toolName} leaked forbidden strings in public edition: ${leaks.join(", ")}`).toEqual([]);
        }
      }
    });
  }

  it("enforces statutory guardrails on intel_simulate_dispatch_unit_economics when minWageViolation=true", async () => {
    const server = createTestServer("public");
    const args = {
      prefecture: "東京都",
      cropTypes: ["施設園芸"],
      hourlyRateYen: 900, // Deliberately below FY2026 Tokyo minimum wage
    };
    const result = await dispatchToolCall(server, "intel_simulate_dispatch_unit_economics", args);
    expect(result.isError).toBeUndefined();

    const [, componentsMsg, dataMsg] = buildA2uiFullMessages(
      "intel_simulate_dispatch_unit_economics",
      args,
      result.structuredContent as Record<string, unknown>,
      "public",
    );

    const model = dataMsg.updateDataModel.value as Record<string, unknown>;
    const compliance = model.compliance as Record<string, unknown>;
    const simResult = model.result as Record<string, unknown>;

    expect(compliance.minWageViolation).toBe(true);
    expect(Number(compliance.minWage2026Yen)).toBeGreaterThan(900);
    expect(String(compliance.roshiKyoteiNotice ?? "")).toContain("労使協定");
    expect(typeof simResult.disclosedMarginRate).toBe("number");
    expect(typeof simResult.kyugyoTeateMonthlyYen).toBe("number");
    expect(typeof simResult.recommendedBillingRateYen).toBe("number");
    expect(simResult.farmerRoi).toBeDefined();

    // Check @checks guard + 1-click auto_fix_min_wage button
    const components = componentsMsg.updateComponents.components;
    const hasMinWageCheck = components.some(
      (c) =>
        Array.isArray(c["@checks"]) &&
        c["@checks"].some((chk) => JSON.stringify(chk).includes("/compliance/minWageViolation")),
    );
    expect(hasMinWageCheck).toBe(true);

    const hasAutoFixButton = components.some(
      (c) => c.action?.event?.name === "auto_fix_min_wage",
    );
    expect(hasAutoFixButton).toBe(true);
    expect(findPublicEditionLeaks([componentsMsg, dataMsg])).toEqual([]);
  });

  it("binds dispatch_change (+14d) compliance alerts on intel_optimize_dispatch_relay and intel_plan_recruitment_leadtime", async () => {
    const server = createTestServer("sugukuru");

    // 1. Relay optimizer
    const relayRes = await dispatchToolCall(
      server,
      "intel_optimize_dispatch_relay",
      SAMPLE_ARGS_BY_TOOL.intel_optimize_dispatch_relay,
    );
    expect(relayRes.isError).toBeUndefined();
    const relayMessages = buildA2uiFullMessages(
      "intel_optimize_dispatch_relay",
      SAMPLE_ARGS_BY_TOOL.intel_optimize_dispatch_relay,
      relayRes.structuredContent as Record<string, unknown>,
      "sugukuru",
    );
    const relayModel = relayMessages[2].updateDataModel.value as Record<string, unknown>;
    const relayResult = relayModel.result as Record<string, unknown>;
    expect(Array.isArray(relayResult.relayPairs)).toBe(true);
    expect(Array.isArray(relayResult.monthlyUtilizationForecast)).toBe(true);
    expect(typeof relayResult.totalSavedKyugyoTeateYen).toBe("number");
    expect(JSON.stringify(relayMessages)).toContain("dispatch_change");
    expect(JSON.stringify(relayMessages)).toContain("14");

    // 2. Recruitment leadtime planner
    const ltRes = await dispatchToolCall(
      server,
      "intel_plan_recruitment_leadtime",
      SAMPLE_ARGS_BY_TOOL.intel_plan_recruitment_leadtime,
    );
    expect(ltRes.isError).toBeUndefined();
    const ltMessages = buildA2uiFullMessages(
      "intel_plan_recruitment_leadtime",
      SAMPLE_ARGS_BY_TOOL.intel_plan_recruitment_leadtime,
      ltRes.structuredContent as Record<string, unknown>,
      "sugukuru",
    );
    const ltSerialized = JSON.stringify(ltMessages);
    expect(ltSerialized).toContain("lombok_lpk");
    expect(ltSerialized).toContain("domestic_transfer");
    expect(ltSerialized).toContain("internal_relay");
    expect(ltSerialized).toContain("dispatch_change");
    expect(ltSerialized).toContain("就労不可");
  });

  it("renders non-removable FY2026 statutory disclaimer on intel_find_subsidies_for_employer", async () => {
    const server = createTestServer("public");
    const subRes = await dispatchToolCall(
      server,
      "intel_find_subsidies_for_employer",
      SAMPLE_ARGS_BY_TOOL.intel_find_subsidies_for_employer,
    );
    expect(subRes.isError).toBeUndefined();

    const subMessages = buildA2uiFullMessages(
      "intel_find_subsidies_for_employer",
      SAMPLE_ARGS_BY_TOOL.intel_find_subsidies_for_employer,
      subRes.structuredContent as Record<string, unknown>,
      "public",
    );
    const subSerialized = JSON.stringify(subMessages);
    expect(subSerialized).toContain("社会保険労務士法");
    expect(findPublicEditionLeaks(subMessages)).toEqual([]);
  });

  it("surfaces degraded banner and normalizes confidenceSummary across regional_dashboard & validate_hypothesis", async () => {
    const server = createTestServer("public");

    // CSV fallback sets degraded=true on intel_get_ssw_stats
    const statsRes = await dispatchToolCall(server, "intel_get_ssw_stats", {
      industry: "農業",
      prefecture: "鹿児島県",
    });
    const statsMsgs = buildA2uiFullMessages(
      "intel_get_ssw_stats",
      { industry: "農業", prefecture: "鹿児島県" },
      statsRes.structuredContent as Record<string, unknown>,
      "public",
    );
    const statsModel = statsMsgs[2].updateDataModel.value as Record<string, unknown>;
    expect(statsModel.degraded).toBe(true);
    expect(Array.isArray(statsModel.degradedReasons)).toBe(true);
    expect((statsModel.degradedReasons as string[]).length).toBeGreaterThan(0);

    // Regional dashboard confidence.overall normalization
    const dashRes = await dispatchToolCall(
      server,
      "intel_get_regional_dashboard",
      SAMPLE_ARGS_BY_TOOL.intel_get_regional_dashboard,
    );
    const dashMsgs = buildA2uiFullMessages(
      "intel_get_regional_dashboard",
      SAMPLE_ARGS_BY_TOOL.intel_get_regional_dashboard,
      dashRes.structuredContent as Record<string, unknown>,
      "public",
    );
    const dashModel = dashMsgs[2].updateDataModel.value as Record<string, unknown>;
    expect(dashModel.confidenceSummary).toBeDefined();

    // Validate hypothesis numeric confidence + dataConfidence normalization
    const hypRes = await dispatchToolCall(
      server,
      "intel_validate_hypothesis",
      SAMPLE_ARGS_BY_TOOL.intel_validate_hypothesis,
    );
    const hypMsgs = buildA2uiFullMessages(
      "intel_validate_hypothesis",
      SAMPLE_ARGS_BY_TOOL.intel_validate_hypothesis,
      hypRes.structuredContent as Record<string, unknown>,
      "public",
    );
    const hypModel = hypMsgs[2].updateDataModel.value as Record<string, unknown>;
    expect(hypModel.confidenceSummary).toBeDefined();
  });
});
