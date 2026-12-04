import { NodeResolver } from "@a2ui/web_core";
import { describe, expect, it, vi } from "vitest";
import {
  ALL_47_PREFECTURES,
  applySugukuruTheme,
  applyWorkforceMessages,
  assertZeroPii,
  BASIC_CATALOG_ID,
  buildSugukuruThemeCssText,
  containsPiiInValue,
  createWorkforceA2uiRuntime,
  createWorkforceMessageProcessor,
  detectPiiInText,
  evaluateMinWageCompliance,
  FY2026_SUBSIDY_DISCLAIMER,
  getPrefectureMinWage2026,
  getWorkforcePreset,
  PUBLIC_WORKFORCE_CATALOG_ID,
  ROSHI_KYOTEI_NOTICE,
  registerWorkforceWebMcpTools,
  SUGUKURU_WORKFORCE_CATALOG_ID,
  toWireActionMessage,
  WORKFORCE_EXPERIENCE_PRESETS,
  WORKFORCE_PRESET_LIST,
  WorkforceA2uiClient,
  ZeroPiiViolationError,
  type ActionPayload,
} from "../src/index.js";

describe("@sugukuru/workforce-a2ui-core — NFKC Zero-PII Guard", () => {
  it("detects all 6 PII patterns across ASCII and full-width NFKC forms", () => {
    const cases: Array<[string, string]> = [
      ["residenceCardNumber", "在留カード番号: ＡＢ１２３４５６７８ＣＤ"],
      ["passportNumber", "旅券番号 ＴＫ１２３４５６７"],
      ["indonesianNik", "NIK: ３２０１２３４５６７８９０１２３"],
      ["myNumber", "個人番号 １２３４ー５６７８ー９０１２"],
      ["phoneNumber", "連絡先 ０９０－１２３４－５６７８"],
      ["emailAddress", "メール: ｔａｒｏ．ｙａｍａｄａ＠ｅｘａｍｐｌｅ．ｃｏｍ"],
    ];

    for (const [expectedPattern, sample] of cases) {
      const res = detectPiiInText(sample);
      expect(res.detected).toBe(true);
      expect(res.pattern).toBe(expectedPattern);
      expect(() => assertZeroPii(sample)).toThrow(ZeroPiiViolationError);
    }
  });

  it("scans nested objects, arrays, keys, and circular references safely", () => {
    const cyc: Record<string, unknown> = { prefecture: "熊本県", wages: [1150, 1200] };
    cyc.self = cyc;
    expect(containsPiiInValue(cyc).detected).toBe(false);

    const nestedWithPii = {
      prefecture: "宮崎県",
      cohorts: [{ note: "担当電話 0985-12-3456" }],
    };
    const found = containsPiiInValue(nestedWithPii);
    expect(found.detected).toBe(true);
    expect(found.pattern).toBe("phoneNumber");
  });

  it("accepts all 5 curated agricultural dispatch preset arguments with zero false positives", () => {
    expect(WORKFORCE_PRESET_LIST).toHaveLength(5);
    for (const preset of WORKFORCE_PRESET_LIST) {
      expect(containsPiiInValue(preset.defaultArguments).detected).toBe(false);
      expect(getWorkforcePreset(preset.id)?.toolName).toBe(preset.toolName);
      expect(getWorkforcePreset(preset.toolName)?.id).toBe(preset.id);
    }
  });
});

describe("@sugukuru/workforce-a2ui-core — Statutory Guards & Tokens", () => {
  it("exposes mandatory FY2026 statutory notices and all 47 prefectural minimum wages", () => {
    expect(FY2026_SUBSIDY_DISCLAIMER).toContain("社会保険労務士法");
    expect(FY2026_SUBSIDY_DISCLAIMER).toContain("行政書士法");
    expect(ROSHI_KYOTEI_NOTICE).toContain("労働者派遣法第30条の4");
    expect(ALL_47_PREFECTURES).toHaveLength(47);
    expect(getPrefectureMinWage2026("東京都")).toBe(1280);
    expect(getPrefectureMinWage2026("熊本県")).toBe(1092);
    expect(getPrefectureMinWage2026("宮崎")).toBe(1085);
  });

  it("evaluates FY2026 minimum wage compliance and auto-fix recommendations accurately", () => {
    const violation = evaluateMinWageCompliance(1050, 1092);
    expect(violation.minWageViolation).toBe(true);
    expect(violation.compliant).toBe(false);
    expect(violation.quoteActionDisabled).toBe(true);
    expect(violation.shortfallYen).toBe(42);
    expect(violation.recommendedAutoFixYen).toBe(1092);

    const ok = evaluateMinWageCompliance(1200, 1092);
    expect(ok.minWageViolation).toBe(false);
    expect(ok.compliant).toBe(true);
    expect(ok.quoteActionDisabled).toBe(false);
    expect(ok.deltaYen).toBe(108);
  });

  it("applies Sugukuru emerald/amber CSS variables onto host elements", () => {
    const props = new Map<string, string>();
    const attrs = new Map<string, string>();
    const classes = new Set<string>();
    const mockEl = {
      style: { setProperty: (k: string, v: string) => void props.set(k, v) },
      setAttribute: (k: string, v: string) => void attrs.set(k, v),
      classList: {
        add: (...t: string[]) => t.forEach((c) => classes.add(c)),
        remove: (...t: string[]) => t.forEach((c) => classes.delete(c)),
      },
    };

    applySugukuruTheme(mockEl, "light");
    expect(props.get("--sugukuru-brand-primary")).toBe("#14532d");
    expect(props.get("--a2ui-color-primary")).toBe("#14532d");
    expect(attrs.get("data-sugukuru-theme")).toBe("light");
    expect(classes.has("a2ui-light")).toBe(true);

    const cssText = buildSugukuruThemeCssText(":host", "dark");
    expect(cssText).toContain("--a2ui-color-primary: #22c55e;");
    expect(cssText).toContain('[aria-hidden="true"]');
  });
});

describe("@sugukuru/workforce-a2ui-core — v1.0 MessageProcessor Runtime", () => {
  it("processes Phase 1 Workforce v1.0 messages (kebab IDs, @catalogId, @checks, Slider.step, visible, List templates) cleanly", async () => {
    const receivedActions: ActionPayload[] = [];
    const processor = createWorkforceMessageProcessor((action) => {
      receivedActions.push(action);
    });

    const phase1Messages = [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "workforce-simulate-dispatch-unit-economics",
          catalogId: BASIC_CATALOG_ID,
          theme: {
            domainCatalogId: SUGUKURU_WORKFORCE_CATALOG_ID,
            edition: "sugukuru",
            density: "comfortable",
            locale: "ja-JP",
          },
          sendDataModel: true,
        },
      },
      {
        version: "1.0",
        updateComponents: {
          surfaceId: "workforce-simulate-dispatch-unit-economics",
          components: [
            {
              id: "root",
              component: "Column",
              children: [
                "econ-min-wage-alert",
                "econ-controls-card",
                "degraded-reasons-list",
                "public-footer-card",
              ],
              "@metadata": { toolName: "intel_simulate_dispatch_unit_economics" },
            },
            {
              id: "econ-min-wage-alert",
              component: "Card",
              child: "econ-alert-text",
              visible: { "@path": "/compliance/minWageViolation" },
              "@catalogId": SUGUKURU_WORKFORCE_CATALOG_ID,
              "@metadata": {
                domainComponent: "ComplianceGuardBanner",
                nonRemovable: true,
              },
            },
            {
              id: "econ-alert-text",
              component: "Text",
              text: "【法定警告】最低賃金違反リスク",
              variant: "h4",
            },
            {
              id: "econ-controls-card",
              component: "Card",
              child: "econ-controls-col",
            },
            {
              id: "econ-controls-col",
              component: "Column",
              children: ["econ-margin-slider", "econ-confirm-quote-btn"],
            },
            {
              id: "econ-margin-slider",
              component: "Slider",
              label: "目標純利益率",
              value: { "@path": "/inputs/targetNetMarginRate" },
              min: 0,
              max: 0.59,
              step: 0.01,
            },
            {
              id: "econ-confirm-quote-btn",
              component: "Button",
              child: "econ-confirm-quote-label",
              variant: "secondary",
              disabled: { "@path": "/compliance/minWageViolation" },
              "@checks": [
                {
                  condition: {
                    "@call": "not",
                    args: { value: { "@path": "/compliance/minWageViolation" } },
                  },
                  message: "最低賃金未満のため確定不可",
                  severity: "error",
                },
              ],
              action: {
                event: {
                  name: "recalculate_economics",
                  context: {
                    prefecture: { "@path": "/inputs/prefecture" },
                    hourlyRateYen: { "@path": "/inputs/hourlyRateYen" },
                  },
                },
              },
            },
            {
              id: "econ-confirm-quote-label",
              component: "Text",
              text: "推奨請求単価 B* で見積確定",
            },
            {
              id: "degraded-reasons-list",
              component: "List",
              children: {
                path: "/degradedReasons",
                componentId: "degraded-reason-item",
              },
            },
            {
              id: "degraded-reason-item",
              component: "Text",
              text: { "@path": "." },
              variant: "caption",
            },
            {
              id: "public-footer-card",
              component: "Card",
              child: "public-footer-text",
              "@catalogId": PUBLIC_WORKFORCE_CATALOG_ID,
            },
            {
              id: "public-footer-text",
              component: "Text",
              text: { "@call": "formatYen", args: { value: { "@path": "/result/recommendedBillingRateYen" } } },
              variant: "caption",
            },
          ],
        },
      },
      {
        version: "1.0",
        updateDataModel: {
          surfaceId: "workforce-simulate-dispatch-unit-economics",
          path: "/",
          value: {
            inputs: {
              prefecture: "熊本県",
              hourlyRateYen: 1200,
              targetNetMarginRate: 0.18,
            },
            result: {
              recommendedBillingRateYen: 1890,
            },
            compliance: {
              minWageViolation: false,
            },
            degradedReasons: ["テスト注記1"],
          },
        },
      },
    ];

    const surfaces = applyWorkforceMessages(processor, phase1Messages);
    expect(surfaces).toHaveLength(1);

    const surface = processor.getSurface("workforce-simulate-dispatch-unit-economics");
    expect(surface).toBeDefined();
    expect(surface?.dataModel.get("/result/recommendedBillingRateYen")).toBe(1890);

    // Verify NodeResolver resolves the full component tree cleanly
    const resolver = new NodeResolver(surface!);
    expect(resolver.rootNode.value).toBeDefined();
    resolver.dispose();

    // Verify re-applying createSurface for the same surfaceId is idempotent (does not throw)
    expect(() => applyWorkforceMessages(processor, phase1Messages)).not.toThrow();

    // Verify `[updateDataModel]` patch updates state reactively
    const runtimeSurface = processor.getSurface("workforce-simulate-dispatch-unit-economics")!;
    applyWorkforceMessages(processor, [
      {
        version: "1.0",
        updateDataModel: {
          surfaceId: "workforce-simulate-dispatch-unit-economics",
          path: "/result/recommendedBillingRateYen",
          value: 1960,
        },
      },
    ]);
    expect(runtimeSurface.dataModel.get("/result/recommendedBillingRateYen")).toBe(1960);

    // Verify action dispatch invokes listener and normalizes cleanly for wire POST
    await runtimeSurface.dispatchAction(
      { name: "recalculate_economics", context: { prefecture: "熊本県", hourlyRateYen: 1250 } },
      "econ_confirm_quote_btn",
    );
    expect(receivedActions).toHaveLength(1);
    const wire = toWireActionMessage({
      ...receivedActions[0]!,
      catalogId: SUGUKURU_WORKFORCE_CATALOG_ID,
    });
    expect(wire.version).toBe("1.0");
    expect(wire.action.name).toBe("recalculate_economics");
    expect("catalogId" in wire.action).toBe(false);

    processor.dispose();
  });

  it("ingests all 58 real Phase 1 server A2UI v1.0 templates (29 tools x 2 editions) with zero validation errors", async () => {
    const { ALL_WORKFORCE_TOOL_NAMES, buildA2uiTemplate } = await import(
      "../../../../src/a2ui/index.js"
    );
    const processor = createWorkforceMessageProcessor();

    for (const edition of ["sugukuru", "public"] as const) {
      for (const toolName of ALL_WORKFORCE_TOOL_NAMES) {
        const templateMsgs = buildA2uiTemplate(
          toolName,
          edition,
          `surface-${edition}-${toolName}`,
        );
        expect(() => applyWorkforceMessages(processor, templateMsgs)).not.toThrow();
        const surface = processor.getSurface(`surface-${edition}-${toolName}`);
        expect(surface).toBeDefined();
      }
    }

    expect(processor.getSurfaces().size).toBe(58);
    processor.dispose();
  });
});

describe("@sugukuru/workforce-a2ui-core — WorkforceA2uiClient & WebMCP", () => {
  it("enforces pre-flight assertZeroPii before calling fetch", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const client = new WorkforceA2uiClient({
      baseUrl: "http://127.0.0.1:8080",
      fetchImpl: fetchMock,
    });

    await expect(
      client.fetchSurface("intel_simulate_dispatch_unit_economics", {
        prefecture: "熊本県 090-1111-2222",
        hourlyRateYen: 1200,
      }),
    ).rejects.toThrow(ZeroPiiViolationError);

    await expect(
      client.streamAgentPrompt("連絡先は taro@example.com です", () => undefined),
    ).rejects.toThrow(ZeroPiiViolationError);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("drops stale out-of-order responses during rapid slider input via AbortController + sequence counter", async () => {
    const resolvers: Array<(res: Response) => void> = [];
    const signals: AbortSignal[] = [];

    const fetchMock = vi.fn<typeof fetch>((_input, init) => {
      if (init?.signal) {
        signals.push(init.signal);
      }
      return new Promise<Response>((resolve) => {
        resolvers.push(resolve);
      });
    });

    const droppedSeqs: number[] = [];
    const client = new WorkforceA2uiClient({
      baseUrl: "/api",
      fetchImpl: fetchMock,
    });

    const p1 = client.sendAction(
      {
        name: "recalculate_economics",
        surfaceId: "s1",
        sourceComponentId: "slider",
        context: { hourlyRateYen: 1150 },
      },
      { onStaleDrop: (s) => droppedSeqs.push(s) },
    );

    const p2 = client.sendAction(
      {
        name: "recalculate_economics",
        surfaceId: "s1",
        sourceComponentId: "slider",
        context: { hourlyRateYen: 1300 },
      },
      { onStaleDrop: (s) => droppedSeqs.push(s) },
    );

    // First request's signal is immediately aborted when second request starts
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);

    // Resolve newer request #2 FIRST, then resolve slow stale request #1 SECOND
    resolvers[1]!(
      new Response(
        JSON.stringify([
          {
            version: "1.0",
            updateDataModel: { surfaceId: "s1", path: "/", value: { rate: 1300 } },
          },
        ]),
        { status: 200, headers: { "content-type": "application/a2ui+json" } },
      ),
    );
    resolvers[0]!(
      new Response(
        JSON.stringify([
          {
            version: "1.0",
            updateDataModel: { surfaceId: "s1", path: "/", value: { rate: 1150 } },
          },
        ]),
        { status: 200, headers: { "content-type": "application/a2ui+json" } },
      ),
    );

    const [res1, res2] = await Promise.all([p1, p2]);
    expect(res1).toEqual([]);
    expect(droppedSeqs).toContain(1);
    expect(res2).toHaveLength(1);
    expect((res2[0]?.updateDataModel as { value: { rate: number } }).value.rate).toBe(1300);
  });

  it("streams SSE A2UI v1.0 frames in streamAgentPrompt and registers WebMCP tools", async () => {
    const encoder = new TextEncoder();
    const sseBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ version: "1.0", createSurface: { surfaceId: "s-sse", catalogId: BASIC_CATALOG_ID } })}\n\n`,
          ),
        );
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ version: "1.0", updateDataModel: { surfaceId: "s-sse", path: "/", value: { ok: true } } })}\n\n`,
          ),
        );
        controller.close();
      },
    });

    const fetchMock = vi.fn<typeof fetch>(async (url) => {
      const urlStr = String(url);
      if (urlStr.endsWith("/agent/a2ui")) {
        return new Response(sseBody, {
          status: 200,
          headers: { "content-type": "text/event-stream; charset=utf-8" },
        });
      }
      return new Response(
        JSON.stringify([
          {
            version: "1.0",
            createSurface: { surfaceId: WORKFORCE_EXPERIENCE_PRESETS.pricing_roi.surfaceId, catalogId: BASIC_CATALOG_ID },
          },
        ]),
        { status: 200, headers: { "content-type": "application/a2ui+json" } },
      );
    });

    const client = new WorkforceA2uiClient({ baseUrl: "/api", fetchImpl: fetchMock });
    const streamedBatches: number[] = [];
    const allMsgs = await client.streamAgentPrompt(
      "宮崎で冬ピーマン4名を3月から確保できる？",
      (batch) => streamedBatches.push(batch.length),
    );
    expect(allMsgs).toHaveLength(2);
    expect(streamedBatches.reduce((a, b) => a + b, 0)).toBe(2);

    // WebMCP registration + PII block + clean dispose
    const registeredTools = new Map<string, { execute: (args: Record<string, unknown>) => Promise<unknown> }>();
    const surfaceSyncSpy = vi.fn();
    const reg = registerWorkforceWebMcpTools({
      client,
      onSurfaceMessages: surfaceSyncSpy,
      doc: {
        modelContext: {
          registerTool: (tool) => {
            registeredTools.set(tool.name, tool);
            return () => registeredTools.delete(tool.name);
          },
        },
      },
    });

    expect(reg.registered).toBe(true);
    expect(registeredTools.size).toBe(5);

    const roiTool = registeredTools.get("simulate_agri_dispatch_roi")!;
    await expect(
      roiTool.execute({ prefecture: "熊本県", hourlyRateYen: 1200, note: "090-1234-5678" }),
    ).rejects.toThrow(ZeroPiiViolationError);

    const okResult = (await roiTool.execute({
      prefecture: "熊本県",
      hourlyRateYen: 1200,
    })) as { messageCount: number };
    expect(okResult.messageCount).toBe(1);
    expect(surfaceSyncSpy).toHaveBeenCalledTimes(1);

    const runtime = createWorkforceA2uiRuntime();
    runtime.dispose();

    reg.dispose();
    expect(registeredTools.size).toBe(0);
  });
});
