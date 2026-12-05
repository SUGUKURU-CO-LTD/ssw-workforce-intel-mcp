import { describe, expect, it } from "vitest";
import {
  A2UI_MIME_TYPE,
  A2UI_URIS,
  A2UI_VERSION,
  A2uiActionMessageSchema,
  A2uiAgentToRendererMessageSchema,
  ALL_WORKFORCE_TOOL_NAMES,
  BASIC_CATALOG_ID,
  buildA2uiDataPatch,
  buildA2uiFullMessages,
  buildA2uiTemplate,
  ChildListSchema,
  CreateSurfaceMessageSchema,
  DataBindingSchema,
  DeleteSurfaceMessageSchema,
  findPublicEditionLeaks,
  FunctionCallSchema,
  getWorkforceCatalog,
  getWorkforceCatalogId,
  normalizeConfidenceSummary,
  normalizeInboundAction,
  PUBLIC_FORBIDDEN_PATTERNS,
  resolveActionToToolCall,
  UpdateComponentsMessageSchema,
  UpdateDataModelMessageSchema,
} from "../../src/a2ui/index.js";
import { FY2026_SUBSIDY_DISCLAIMER } from "../../src/tools/official-data-cache.js";

describe("A2UI v1.0 Wire Spec Schema Compliance", () => {
  it("uses exact wire version '1.0' (no 'v' prefix) and MIME 'application/a2ui+json'", () => {
    expect(A2UI_VERSION).toBe("1.0");
    expect(A2UI_MIME_TYPE).toBe("application/a2ui+json");
  });

  it("enforces @path on DataBinding (including RFC 6901 root '') and @call on FunctionCall", () => {
    expect(DataBindingSchema.safeParse({ "@path": "/result/minWage2026Yen" }).success).toBe(true);
    expect(DataBindingSchema.safeParse({ "@path": "" }).success).toBe(true);
    expect(DataBindingSchema.safeParse({ path: "/result/minWage2026Yen" }).success).toBe(false);
    expect(DataBindingSchema.safeParse({ "@path": 123 }).success).toBe(false);

    expect(
      FunctionCallSchema.safeParse({
        "@call": "not",
        args: { value: { "@path": "/compliance/minWageViolation" } },
      }).success,
    ).toBe(true);
    expect(FunctionCallSchema.safeParse({ call: "not", args: {} }).success).toBe(false);
  });

  it("enforces unprefixed 'path' on ChildList templates (rejects '@path')", () => {
    expect(ChildListSchema.safeParse(["child-a", "child-b"]).success).toBe(true);
    expect(
      ChildListSchema.safeParse({ path: "/view/rows", componentId: "row-card" }).success,
    ).toBe(true);
    expect(
      ChildListSchema.safeParse({ "@path": "/view/rows", componentId: "row-card" }).success,
    ).toBe(false);
  });

  it("requires unprefixed 'path' AND required 'value' (null allowed) on updateDataModel", () => {
    expect(
      UpdateDataModelMessageSchema.safeParse({
        version: "1.0",
        updateDataModel: { surfaceId: "s1", path: "/", value: { ok: true } },
      }).success,
    ).toBe(true);

    // null deletes key in A2UI v1.0
    expect(
      UpdateDataModelMessageSchema.safeParse({
        version: "1.0",
        updateDataModel: { surfaceId: "s1", path: "/temp", value: null },
      }).success,
    ).toBe(true);

    // omitting value MUST fail
    expect(
      UpdateDataModelMessageSchema.safeParse({
        version: "1.0",
        updateDataModel: { surfaceId: "s1", path: "/" },
      }).success,
    ).toBe(false);

    // explicit undefined value MUST fail
    expect(
      UpdateDataModelMessageSchema.safeParse({
        version: "1.0",
        updateDataModel: { surfaceId: "s1", path: "/", value: undefined },
      }).success,
    ).toBe(false);

    // prefixed @path on updateDataModel MUST fail
    expect(
      UpdateDataModelMessageSchema.safeParse({
        version: "1.0",
        updateDataModel: { surfaceId: "s1", "@path": "/", value: {} },
      }).success,
    ).toBe(false);

    // "v1.0" with 'v' prefix MUST fail
    expect(
      UpdateDataModelMessageSchema.safeParse({
        version: "v1.0",
        updateDataModel: { surfaceId: "s1", path: "/", value: {} },
      }).success,
    ).toBe(false);
  });

  it("validates createSurface, updateComponents, deleteSurface, and union schema", () => {
    const createMsg = {
      version: "1.0" as const,
      createSurface: { surfaceId: "s1", catalogId: BASIC_CATALOG_ID },
    };
    const deleteMsg = {
      version: "1.0" as const,
      deleteSurface: { surfaceId: "s1" },
    };
    expect(CreateSurfaceMessageSchema.safeParse(createMsg).success).toBe(true);
    expect(DeleteSurfaceMessageSchema.safeParse(deleteMsg).success).toBe(true);
    expect(A2uiAgentToRendererMessageSchema.safeParse(createMsg).success).toBe(true);
    expect(A2uiAgentToRendererMessageSchema.safeParse(deleteMsg).success).toBe(true);
  });

  it("accepts canonical v1.0 action and normalizes legacy v0.8 userAction", () => {
    const canonical = {
      version: "1.0" as const,
      action: {
        name: "recalculate_economics",
        surfaceId: "workforce-simulate-dispatch-unit-economics",
        sourceComponentId: "econ-recalc-btn",
        timestamp: "2026-12-01T00:00:00Z",
        context: { prefecture: "愛知県", hourlyRateYen: 1200 },
        userMessage: "Recalculate",
      },
    };
    expect(A2uiActionMessageSchema.safeParse(canonical).success).toBe(true);
    expect(normalizeInboundAction(canonical)).toEqual(canonical);

    const legacy = {
      userAction: {
        name: "auto_fix_min_wage",
        surfaceId: "workforce-simulate-dispatch-unit-economics",
        sourceComponentId: "econ-auto-fix-min-wage-btn",
        context: { prefecture: "東京都", hourlyRateYen: 1000, minWage2026Yen: 1230 },
      },
    };
    const normalized = normalizeInboundAction(legacy);
    expect(normalized).not.toBeNull();
    expect(normalized?.version).toBe("1.0");
    expect(normalized?.action.name).toBe("auto_fix_min_wage");
    expect(normalized?.action.context).toEqual(legacy.userAction.context);
    expect(normalized?.action.metadata).toEqual({ normalizedFrom: "v0.8" });

    expect(normalizeInboundAction({ invalid: true })).toBeNull();
  });
});

describe("Edition-Aware A2UI Catalog & Public Zero-Leak Isolation", () => {
  it("returns edition-specific catalog IDs and trusted components/actions", () => {
    expect(getWorkforceCatalogId("sugukuru")).toBe(
      "https://sugu-kuru.co.jp/a2ui/v1/workforce-catalog.json",
    );
    expect(getWorkforceCatalogId("public")).toBe(
      "urn:japan-foreign-workforce-data:a2ui:v1:catalog",
    );

    const expectedComponents = [
      "PricingSimulatorCard",
      "RelayMatrix12M",
      "LeadtimeGantt",
      "JapanCartogram47",
      "BranchAxisRadar",
      "SubsidyCatalogCard",
      "ComplianceGuardBanner",
      "AttributionFooter",
    ];
    const expectedActions = [
      "recalculate_economics",
      "auto_fix_min_wage",
      "optimize_relay",
      "plan_leadtime",
      "refresh_tool",
    ];

    for (const edition of ["sugukuru", "public"] as const) {
      const cat = getWorkforceCatalog(edition);
      expect(cat.version).toBe("1.0");
      expect(cat.extendsCatalogId).toBe(BASIC_CATALOG_ID);
      for (const comp of expectedComponents) {
        expect(cat.components[comp]).toBeDefined();
      }
      for (const act of expectedActions) {
        expect(cat.actions[act]).toBeDefined();
      }
    }
  });

  it("has ZERO forbidden proprietary patterns in public edition catalog", () => {
    const publicCatalog = getWorkforceCatalog("public");
    expect(findPublicEditionLeaks(publicCatalog)).toEqual([]);
  });
});

describe("All 29 Tool Surface Templates & Data Patches", () => {
  it("registers all 29 exact Workforce Intel tool names and A2UI URIs", () => {
    expect(ALL_WORKFORCE_TOOL_NAMES).toHaveLength(29);
    expect(new Set(ALL_WORKFORCE_TOOL_NAMES).size).toBe(29);
    expect(A2UI_URIS.catalog).toBe("a2ui://workforce/catalog");
    expect(A2UI_URIS.surfaceTemplate).toBe("a2ui://workforce/surface/{toolName}");
    expect(A2UI_URIS.surfaceForTool("intel_get_ssw_stats")).toBe(
      "a2ui://workforce/surface/intel_get_ssw_stats",
    );
  });

  it("builds valid A2UI v1.0 templates for all 29 tools in both editions with zero public leaks", () => {
    for (const toolName of ALL_WORKFORCE_TOOL_NAMES) {
      for (const edition of ["sugukuru", "public"] as const) {
        const [createMsg, componentsMsg] = buildA2uiTemplate(toolName, edition);
        expect(CreateSurfaceMessageSchema.safeParse(createMsg).success).toBe(true);
        expect(UpdateComponentsMessageSchema.safeParse(componentsMsg).success).toBe(true);
        expect(createMsg.version).toBe("1.0");
        expect(createMsg.createSurface.catalogId).toBe(BASIC_CATALOG_ID);

        const components = componentsMsg.updateComponents.components;
        expect(components.some((c) => c.id === "root")).toBe(true);
        expect(components.some((c) => c.id === "degraded-banner")).toBe(true);
        expect(
          components.some(
            (c) =>
              c.id === "attribution-footer" &&
              c["@metadata"]?.domainComponent === "AttributionFooter",
          ),
        ).toBe(true);

        if (edition === "public") {
          expect(findPublicEditionLeaks([createMsg, componentsMsg])).toEqual([]);
        }
      }
    }
  });

  it("sanitizes forbidden strings from public edition DataModel patches", () => {
    const dirtyContent = {
      prefecture: "愛知県",
      attribution: {
        source: `スグクル ${PUBLIC_FORBIDDEN_PATTERNS.join(" ")}`,
        sourceUrl: "https://github.com/SUGUKURU-CO-LTD/ssw-workforce-intel-mcp",
      },
      degraded: true,
      degradedReasons: ["sugukuru-contracts.json 読込失敗"],
    };

    const [patch] = buildA2uiDataPatch(
      "intel_get_ssw_stats",
      { industry: "農業" },
      dirtyContent,
      "public",
    );
    expect(UpdateDataModelMessageSchema.safeParse(patch).success).toBe(true);
    expect(findPublicEditionLeaks(patch)).toEqual([]);
  });
});

describe("Statutory Guardrails & Confidence Normalization", () => {
  it("enforces FY2026 minWageViolation @checks, auto_fix_min_wage, and statutory fields on unit economics", () => {
    const [createMsg, componentsMsg, dataMsg] = buildA2uiFullMessages(
      "intel_simulate_dispatch_unit_economics",
      { prefecture: "東京都", hourlyRateYen: 1000, expectedAnnualStandbyDays: 10 },
      {
        prefecture: "東京都",
        recommendedBillingRateYen: 2150,
        appliedBillingRateYen: 2150,
        disclosedMarginRate: 0.34,
        kyugyoTeateMonthlyYen: 12400,
        minWage2026Yen: 1230,
        minWageViolation: true,
        roshiKyoteiNotice: "【労使協定方式・最賃遵守注記】最低賃金法違反リスク。",
        farmerRoi: {
          netMonthlyCostToClientYen: 380000,
          costPerEffectiveWorkHourYen: 2250,
          savingsVsAlternativeOrLossYen: 45000,
          paybackAssessment: "黒字ROI",
        },
        degraded: false,
        degradedReasons: [],
      },
      "public",
    );

    expect(A2uiAgentToRendererMessageSchema.safeParse(createMsg).success).toBe(true);
    expect(A2uiAgentToRendererMessageSchema.safeParse(componentsMsg).success).toBe(true);
    expect(A2uiAgentToRendererMessageSchema.safeParse(dataMsg).success).toBe(true);

    const comps = componentsMsg.updateComponents.components;
    const quoteBtn = comps.find((c) => c.id === "econ-confirm-quote-btn");
    expect(quoteBtn?.["@checks"]).toBeDefined();
    expect(quoteBtn?.["@checks"]?.[0]?.condition).toEqual({
      "@call": "not",
      args: { value: { "@path": "/compliance/minWageViolation" } },
    });

    const autoFixBtn = comps.find((c) => c.id === "econ-auto-fix-min-wage-btn");
    expect(autoFixBtn?.action?.event.name).toBe("auto_fix_min_wage");

    const model = dataMsg.updateDataModel.value as Record<string, Record<string, unknown>>;
    expect(model.compliance?.minWageViolation).toBe(true);
    expect(model.compliance?.minWage2026Yen).toBe(1230);
    expect(model.compliance?.roshiKyoteiNotice).toContain("労使協定方式");
    expect(model.compliance?.disclosedMarginRate).toBe(0.34);
    expect(model.compliance?.kyugyoTeateMonthlyYen).toBe(12400);
    expect(findPublicEditionLeaks([createMsg, componentsMsg, dataMsg])).toEqual([]);
  });

  it("enforces non-removable FY2026_SUBSIDY_DISCLAIMER on intel_find_subsidies_for_employer", () => {
    const [, componentsMsg, dataMsg] = buildA2uiFullMessages(
      "intel_find_subsidies_for_employer",
      { industry: "農業" },
      {
        subsidies: [],
        officialReferenceCatalog: [],
        degraded: true,
        degradedReasons: ["Gateway未接続"],
      },
      "public",
    );

    const disclaimerBanner = componentsMsg.updateComponents.components.find(
      (c) => c.id === "subsidy-statutory-disclaimer",
    );
    expect(disclaimerBanner?.["@metadata"]?.nonRemovable).toBe(true);
    const model = dataMsg.updateDataModel.value as Record<string, Record<string, unknown>>;
    expect(model.compliance?.disclaimer).toBe(FY2026_SUBSIDY_DISCLAIMER);
    expect(String(model.compliance?.disclaimer)).toContain("社会保険労務士法");
  });

  it("enforces dispatch_change +14d and domestic_transfer prohibition guardrails on relay & leadtime", () => {
    const [, relayComps, relayData] = buildA2uiFullMessages(
      "intel_optimize_dispatch_relay",
      { standbyHeadcount: 2 },
      {
        relayPairs: [],
        monthlyUtilizationForecast: [],
        totalSavedKyugyoTeateYen: 150000,
        totalEstimatedStandbyDaysSaved: 20,
        complianceActions: [
          {
            caseType: "dispatch_change",
            headcount: 2,
            transferMonth: "2027-04",
            filingRule: "異動日から14日以内にdispatch_change随時届出",
          },
        ],
        portfolioMixRecommendation: "通年65-70% / 季節30-35%",
      },
      "public",
    );
    expect(
      relayComps.updateComponents.components.some((c) => c.id === "relay-compliance-card"),
    ).toBe(true);
    const relayModel = relayData.updateDataModel.value as Record<string, Record<string, unknown>>;
    expect(String(relayModel.compliance?.dispatchChangeNotice)).toContain("14日以内");

    const [, leadComps, leadData] = buildA2uiFullMessages(
      "intel_plan_recruitment_leadtime",
      { targetStartDate: "2027-07-01", prefecture: "愛知県", requestedCount: 3, track: "all" },
      {
        targetStartDate: "2027-07-01",
        currentDate: "2026-12-01",
        prefecture: "愛知県",
        requestedCount: 3,
        tracks: [],
        recommendedTrack: "lombok_lpk",
        lpkCapacityStatus: {
          availableAnnualCapacity: 180,
          sufficientForRequest: true,
          note: "収容可能",
        },
      },
      "public",
    );
    expect(
      leadComps.updateComponents.components.some(
        (c) => c.id === "leadtime-badge-domestic-transfer",
      ),
    ).toBe(true);
    const leadModel = leadData.updateDataModel.value as Record<string, Record<string, unknown>>;
    expect(String(leadModel.compliance?.domesticTransferProhibitionBadge)).toContain("許可前就労不可");
    expect(String(leadModel.compliance?.internalRelayDispatchChangeBadge)).toContain("14日以内");
    expect(findPublicEditionLeaks([leadComps, leadData])).toEqual([]);
  });

  it("normalizes confidenceSummary on regional_dashboard and validate_hypothesis", () => {
    const regSummary = normalizeConfidenceSummary(
      "intel_get_regional_dashboard",
      {
        confidence: { overall: "high", perField: { ssw: "high" } },
        dataConfidence: { overall: "actual", perField: { ssw: "actual" } },
        degraded: false,
      },
      "public",
    );
    expect(regSummary.level).toBe("high");
    expect(regSummary.rawOverall).toBe("high");
    expect(regSummary.dataConfidenceOverall).toBe("actual");

    const hypSummary = normalizeConfidenceSummary(
      "intel_validate_hypothesis",
      {
        confidence: 0.75,
        dataConfidence: { overall: "mixed", perField: { sswStats: "actual" } },
        degraded: false,
      },
      "public",
    );
    expect(hypSummary.level).toBe("high");
    expect(hypSummary.score).toBe(0.75);
    expect(hypSummary.dataConfidenceOverall).toBe("mixed");
  });

  it("resolves A2UI actions to strict MCP tool arguments (including auto_fix_min_wage)", () => {
    const fixed = resolveActionToToolCall({
      version: "1.0",
      action: {
        name: "auto_fix_min_wage",
        surfaceId: "workforce-simulate-dispatch-unit-economics",
        sourceComponentId: "econ-auto-fix-min-wage-btn",
        context: {
          prefecture: "東京都",
          hourlyRateYen: "950",
          billingRateYen: 1900,
          minWage2026Yen: 1230,
          targetNetMarginRate: "0.18",
        },
      },
    });
    expect(fixed).toEqual({
      toolName: "intel_simulate_dispatch_unit_economics",
      arguments: {
        prefecture: "東京都",
        hourlyRateYen: 1280,
        targetNetMarginRate: 0.18,
      },
    });
    expect("minWage2026Yen" in (fixed?.arguments ?? {})).toBe(false);
    expect("billingRateYen" in (fixed?.arguments ?? {})).toBe(false);

    // Omitting minWage2026Yen must still resolve authoritative FY2026 minimum wages (never 1200)
    for (const [pref, expectedMin] of [
      ["東京都", 1280],
      ["神奈川県", 1279],
      ["大阪府", 1231],
    ] as const) {
      const autoFixed = resolveActionToToolCall({
        name: "auto_fix_min_wage",
        surfaceId: "s1",
        sourceComponentId: "econ-auto-fix-min-wage-btn",
        context: { prefecture: pref, hourlyRateYen: 900, billingRateYen: 1800 },
      });
      expect(autoFixed?.arguments.hourlyRateYen).toBe(expectedMin);
      expect("billingRateYen" in (autoFixed?.arguments ?? {})).toBe(false);
    }

    const refreshed = resolveActionToToolCall({
      name: "refresh_tool",
      surfaceId: "workforce-get-ssw-stats",
      sourceComponentId: "surface-refresh-btn",
      context: {
        toolName: "intel_get_ssw_stats",
        arguments: { industry: "農業" },
      },
    });
    expect(refreshed).toEqual({
      toolName: "intel_get_ssw_stats",
      arguments: { industry: "農業" },
    });

    const direct = resolveActionToToolCall({
      name: "intel_get_quota_status",
      surfaceId: "s1",
      sourceComponentId: "btn",
      context: { industry: "農業" },
    });
    expect(direct).toEqual({
      toolName: "intel_get_quota_status",
      arguments: { industry: "農業" },
    });

    expect(
      resolveActionToToolCall({
        name: "unknown_action",
        surfaceId: "s1",
        sourceComponentId: "btn",
      }),
    ).toBeNull();
  });
});
