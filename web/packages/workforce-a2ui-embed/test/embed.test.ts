// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BASIC_CATALOG_ID,
  defineSugukuruWorkforceSurface,
  FY2026_SUBSIDY_DISCLAIMER,
  SUGUKURU_SURFACE_TAG,
  SugukuruWorkforceSurface,
  ZeroPiiViolationError,
  type SugukuruA2uiActionEventDetail,
  type SugukuruA2uiErrorEventDetail,
} from "../src/index.js";

describe("<sugukuru-workforce-surface> (@sugukuru/workforce-a2ui-embed)", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    delete (document as unknown as Record<string, unknown>).modelContext;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("registers <sugukuru-workforce-surface> and <a2ui-surface> custom elements with documented defaults", async () => {
    expect(customElements.get(SUGUKURU_SURFACE_TAG)).toBe(SugukuruWorkforceSurface);
    expect(customElements.get("a2ui-surface")).toBeDefined();

    const el = document.createElement("sugukuru-workforce-surface") as SugukuruWorkforceSurface;
    el.autoLoad = false;
    document.body.appendChild(el);
    await el.updateComplete;

    expect(el.endpoint).toBe("http://127.0.0.1:8081");
    expect(el.tool).toBe("intel_simulate_dispatch_unit_economics");
    expect(el.prefecture).toBe("熊本県");
    expect(el.hourlyRate).toBe(1200);
    expect(el.theme).toBe("light");
    expect(el.enableWebmcp).toBe(false);

    // Verify HTML attribute reactivity & dark theme CSS custom properties
    el.setAttribute("hourly-rate", "1350");
    el.setAttribute("theme", "dark");
    await el.updateComplete;

    expect(el.hourlyRate).toBe(1350);
    expect(el.theme).toBe("dark");
    expect(el.getAttribute("data-sugukuru-theme")).toBe("dark");
    expect(el.style.getPropertyValue("--a2ui-color-primary")).toBe("#22c55e");
  });

  it("applies inline A2UI v1.0 [createSurface, updateComponents, updateDataModel] cleanly and renders statutory & degraded chrome", async () => {
    const el = document.createElement("sugukuru-workforce-surface") as SugukuruWorkforceSurface;
    el.setAttribute("auto-load", "false");
    document.body.appendChild(el);
    await el.updateComplete;

    const inlineMessages = [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "inline-subsidy-surface",
          catalogId: BASIC_CATALOG_ID,
          sendDataModel: true,
        },
      },
      {
        version: "1.0",
        updateComponents: {
          surfaceId: "inline-subsidy-surface",
          components: [
            {
              id: "root",
              component: "Column",
              children: ["header-card", "subsidy-summary"],
            },
            {
              id: "header-card",
              component: "Card",
              child: "header-title",
            },
            {
              id: "header-title",
              component: "Text",
              text: { "@path": "/title" },
              variant: "h2",
            },
            {
              id: "subsidy-summary",
              component: "Text",
              text: { "@path": "/view/summary" },
              variant: "body",
            },
          ],
        },
      },
      {
        version: "1.0",
        updateDataModel: {
          surfaceId: "inline-subsidy-surface",
          path: "/",
          value: {
            toolName: "intel_find_subsidies_for_employer",
            title: "令和8年度 農業雇用補助金カタログ",
            degraded: true,
            degradedReasons: ["J-Grants ゲートウェイ未接続のため公式カタログのみ表示"],
            view: {
              summary: "雇用就農資金（年間最大60万円/人）ほか4制度",
            },
            attribution: {
              summaryLine: "出典: 農林水産省・厚生労働省 令和8年度公募要領",
            },
          },
        },
      },
    ];

    await el.applyMessages(inlineMessages);

    expect(el.surface).toBeDefined();
    expect(el.surface?.id).toBe("inline-subsidy-surface");
    expect(el.surface?.dataModel.get("/title")).toBe("令和8年度 農業雇用補助金カタログ");
    expect(el.surface?.dataModel.get("/view/summary")).toBe(
      "雇用就農資金（年間最大60万円/人）ほか4制度",
    );
    expect(el.degraded).toBe(true);
    expect(el.degradedReasons).toEqual([
      "J-Grants ゲートウェイ未接続のため公式カタログのみ表示",
    ]);

    const a2uiSurfaceEl = el.shadowRoot?.querySelector("a2ui-surface");
    expect(a2uiSurfaceEl).not.toBeNull();

    const degradedBadge = el.shadowRoot?.querySelector('[data-status="degraded"]');
    expect(degradedBadge).not.toBeNull();
    expect(degradedBadge?.textContent).toContain("縮退モード");

    const disclaimerEl = el.shadowRoot?.querySelector('[data-guard="subsidy-disclaimer"]');
    expect(disclaimerEl).not.toBeNull();
    expect(disclaimerEl?.textContent).toContain(FY2026_SUBSIDY_DISCLAIMER.slice(0, 24));
  });

  it("blocks NFKC-obfuscated PII before network fetch and dispatches composed sugukuru-a2ui-error", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const hostWrapper = document.createElement("div");
    const el = document.createElement("sugukuru-workforce-surface") as SugukuruWorkforceSurface;
    el.autoLoad = false;
    hostWrapper.appendChild(el);
    document.body.appendChild(hostWrapper);
    await el.updateComplete;

    const capturedErrors: SugukuruA2uiErrorEventDetail[] = [];
    // Attach listener on ancestor wrapper to verify bubbles: true & composed: true
    hostWrapper.addEventListener("sugukuru-a2ui-error", (ev) => {
      capturedErrors.push((ev as CustomEvent<SugukuruA2uiErrorEventDetail>).detail);
    });

    // Case 1: Full-width email in loadSurface arguments
    await expect(
      el.loadSurface("intel_simulate_dispatch_unit_economics", {
        prefecture: "熊本県",
        municipality: "連絡先：ｔａｒｏ＠ｅｘａｍｐｌｅ．ｃｏｍ",
        hourlyRateYen: 1200,
      }),
    ).rejects.toBeInstanceOf(ZeroPiiViolationError);

    // Case 2: Full-width Residence Card number in prefecture attribute
    el.prefecture = "在留カード ＡＢ１２３４５６７８ＣＤ";
    await expect(el.loadSurface("intel_plan_recruitment_leadtime")).rejects.toBeInstanceOf(
      ZeroPiiViolationError,
    );

    // Case 3: Full-width MyNumber in outbound A2UI action context
    await expect(
      el.sendSurfaceAction({
        version: "1.0",
        action: {
          name: "recalculate_economics",
          surfaceId: "workforce-simulate-dispatch-unit-economics",
          sourceComponentId: "econ_recalc_btn",
          context: {
            note: "マイナンバー １２３４ー５６７８ー９０１２",
          },
        },
      }),
    ).rejects.toBeInstanceOf(ZeroPiiViolationError);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(capturedErrors).toHaveLength(3);
    expect(capturedErrors[0]?.code).toBe("pii_detected");
    expect(capturedErrors[0]?.pattern).toBe("emailAddress");
    expect(capturedErrors[1]?.pattern).toBe("residenceCardNumber");
    expect(capturedErrors[2]?.pattern).toBe("myNumber");
    expect(capturedErrors[2]?.phase).toBe("action");

    await el.updateComplete;
    const errorBanner = el.shadowRoot?.querySelector('[part="error-banner"]');
    expect(errorBanner).not.toBeNull();
    expect(errorBanner?.textContent).toContain("Zero-PII");
  });

  it("executes loadSurface and <a2ui-surface> action callback round-trip updating DataModel via [updateDataModel]", async () => {
    const surfaceId = "workforce-simulate-dispatch-unit-economics";

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "http://127.0.0.1:8081/a2ui/surface") {
        const reqBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        expect(reqBody.toolName).toBe("intel_simulate_dispatch_unit_economics");

        return new Response(
          JSON.stringify([
            {
              version: "1.0",
              createSurface: {
                surfaceId,
                catalogId: BASIC_CATALOG_ID,
                sendDataModel: true,
              },
            },
            {
              version: "1.0",
              updateComponents: {
                surfaceId,
                components: [
                  {
                    id: "root",
                    component: "Column",
                    children: ["rate-text", "auto-fix-btn"],
                  },
                  {
                    id: "rate-text",
                    component: "Text",
                    text: { "@path": "/view/recommendedBillingRateLabel" },
                    variant: "h3",
                  },
                  {
                    id: "auto-fix-btn",
                    component: "Button",
                    child: "auto-fix-label",
                    variant: "primary",
                    action: {
                      event: {
                        name: "auto_fix_min_wage",
                        context: {
                          prefecture: { "@path": "/inputs/prefecture" },
                          minWage2026Yen: { "@path": "/compliance/minWage2026Yen" },
                          hourlyRateYen: { "@path": "/inputs/hourlyRateYen" },
                        },
                      },
                    },
                  },
                  {
                    id: "auto-fix-label",
                    component: "Text",
                    text: "FY2026最低賃金へ自動補正",
                  },
                ],
              },
            },
            {
              version: "1.0",
              updateDataModel: {
                surfaceId,
                path: "/",
                value: {
                  toolName: "intel_simulate_dispatch_unit_economics",
                  title: "派遣単価シミュレーター",
                  degraded: false,
                  degradedReasons: [],
                  inputs: {
                    prefecture: "東京都",
                    hourlyRateYen: 1150,
                  },
                  result: {
                    recommendedBillingRateYen: 1840,
                    minWageViolation: true,
                  },
                  view: {
                    recommendedBillingRateLabel: "1,840円/時",
                  },
                  compliance: {
                    minWageViolation: true,
                    minWage2026Yen: 1280,
                    minWageStatusLabel: "最賃違反警告: 東京都 1,280円/時 未満",
                  },
                  attribution: {
                    summaryLine: "出典: 厚生労働省 令和8年度地域別最低賃金",
                  },
                },
              },
            },
          ]),
          {
            status: 200,
            headers: { "content-type": "application/a2ui+json" },
          },
        );
      }

      if (url === "http://127.0.0.1:8081/a2ui/action") {
        const actionMsg = JSON.parse(String(init?.body ?? "{}")) as {
          version: string;
          action: { name: string; surfaceId: string; context?: Record<string, unknown> };
        };
        expect(actionMsg.version).toBe("1.0");
        expect(actionMsg.action.name).toBe("auto_fix_min_wage");
        expect(actionMsg.action.surfaceId).toBe(surfaceId);

        return new Response(
          JSON.stringify([
            {
              version: "1.0",
              updateDataModel: {
                surfaceId,
                path: "/",
                value: {
                  toolName: "intel_simulate_dispatch_unit_economics",
                  title: "派遣単価シミュレーター",
                  degraded: false,
                  degradedReasons: [],
                  inputs: {
                    prefecture: "東京都",
                    hourlyRateYen: 1280,
                  },
                  result: {
                    recommendedBillingRateYen: 2048,
                    minWageViolation: false,
                  },
                  view: {
                    recommendedBillingRateLabel: "2,048円/時",
                  },
                  compliance: {
                    minWageViolation: false,
                    minWage2026Yen: 1280,
                    minWageStatusLabel: "最賃適合: 令和8年度 東京都最低賃金 1,280円/時 以上",
                  },
                  attribution: {
                    summaryLine: "出典: 厚生労働省 令和8年度地域別最低賃金",
                  },
                },
              },
            },
          ]),
          {
            status: 200,
            headers: { "content-type": "application/a2ui+json" },
          },
        );
      }

      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    vi.stubGlobal("fetch", fetchMock);

    const wrapper = document.createElement("div");
    const el = document.createElement("sugukuru-workforce-surface") as SugukuruWorkforceSurface;
    el.autoLoad = false;
    wrapper.appendChild(el);
    document.body.appendChild(wrapper);
    await el.updateComplete;

    const actionEvents: SugukuruA2uiActionEventDetail[] = [];
    wrapper.addEventListener("sugukuru-a2ui-action", (ev) => {
      actionEvents.push((ev as CustomEvent<SugukuruA2uiActionEventDetail>).detail);
    });

    // Step 1: Load initial surface
    await el.loadSurface("intel_simulate_dispatch_unit_economics", {
      prefecture: "東京都",
      hourlyRateYen: 1150,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(el.surface?.id).toBe(surfaceId);
    expect(el.surface?.dataModel.get("/result/recommendedBillingRateYen")).toBe(1840);
    expect(el.surface?.dataModel.get("/compliance/minWageViolation")).toBe(true);
    expect(el.shadowRoot?.querySelector('[data-guard="min-wage-violation"]')).not.toBeNull();

    // Step 2: Dispatch A2UI v1.0 action directly from the active SurfaceModel (same path used by <a2ui-button>)
    await el.surface!.dispatchAction(
      {
        name: "auto_fix_min_wage",
        context: {
          prefecture: "東京都",
          minWage2026Yen: 1280,
          hourlyRateYen: 1150,
        },
      },
      "auto_fix_btn",
    );
    await el.updateComplete;

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(actionEvents).toHaveLength(1);
    expect(actionEvents[0]?.action.name).toBe("auto_fix_min_wage");
    expect(actionEvents[0]?.wireMessage.version).toBe("1.0");

    // Step 3: Verify [updateDataModel] patch updated DataModel and cleared min-wage violation guard
    expect(el.surface?.dataModel.get("/result/recommendedBillingRateYen")).toBe(2048);
    expect(el.surface?.dataModel.get("/inputs/hourlyRateYen")).toBe(1280);
    expect(el.surface?.dataModel.get("/compliance/minWageViolation")).toBe(false);
    expect(el.shadowRoot?.querySelector('[data-guard="min-wage-violation"]')).toBeNull();
  });

  it("registers and disposes WebMCP tools when enable-webmcp is toggled", async () => {
    const registeredTools: string[] = [];
    const unregisteredTools: string[] = [];

    (document as unknown as Record<string, unknown>).modelContext = {
      registerTool(tool: { name: string }) {
        registeredTools.push(tool.name);
        return () => unregisteredTools.push(tool.name);
      },
    };

    const el = document.createElement("sugukuru-workforce-surface") as SugukuruWorkforceSurface;
    el.autoLoad = false;
    el.enableWebmcp = true;
    document.body.appendChild(el);
    await el.updateComplete;

    expect(registeredTools).toContain("simulate_agri_dispatch_roi");
    expect(registeredTools).toHaveLength(5);

    el.remove();
    expect(unregisteredTools).toHaveLength(5);
  });

  it("supports custom tag subclassing, DOM reparenting with processor disposal/recovery, reactive attributes, and stale action guarding", async () => {
    // 1. Subclassing for custom tag name must not throw NotSupportedError
    const customCtor = defineSugukuruWorkforceSurface("partner-agri-surface");
    expect(customCtor).not.toBe(SugukuruWorkforceSurface);
    expect(customElements.get("partner-agri-surface")).toBe(customCtor);

    // 2. Dark-mode brand pill uses --a2ui-color-on-primary for readable contrast
    const styleText = SugukuruWorkforceSurface.styles.cssText;
    expect(styleText).toContain("var(--a2ui-color-on-primary");

    // 3. DOM reparenting: disposes processor on disconnect and restores surface on reconnect
    const containerA = document.createElement("div");
    const containerB = document.createElement("div");
    document.body.append(containerA, containerB);

    const el = document.createElement("sugukuru-workforce-surface") as SugukuruWorkforceSurface;
    el.autoLoad = false;
    containerA.appendChild(el);
    await el.updateComplete;

    await el.applyMessages([
      {
        version: "1.0",
        createSurface: { surfaceId: "reparent-s", catalogId: BASIC_CATALOG_ID },
      },
      {
        version: "1.0",
        updateComponents: {
          surfaceId: "reparent-s",
          components: [{ id: "root", component: "Text", text: "OK" }],
        },
      },
      {
        version: "1.0",
        updateDataModel: {
          surfaceId: "reparent-s",
          path: "/",
          value: { toolName: "intel_simulate_dispatch_unit_economics", title: "Reparent Test" },
        },
      },
    ]);
    const originalProcessor = el.processor;
    expect(el.surface?.id).toBe("reparent-s");

    // Move element to containerB -> triggers disconnectedCallback (disposes processor) then connectedCallback
    containerB.appendChild(el);
    await el.updateComplete;
    expect(el.processor).not.toBe(originalProcessor);
    expect(el.surface?.id).toBe("reparent-s");
    expect(el.surface?.dataModel.get("/title")).toBe("Reparent Test");

    // 4. Stale action round-trip is dropped when surface generation advances or element disconnects
    let resolveAction!: (res: Response) => void;
    const actionFetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveAction = resolve;
        }),
    );
    vi.stubGlobal("fetch", actionFetchMock);

    const pendingAction = el.sendSurfaceAction({
      version: "1.0",
      action: {
        name: "recalculate_economics",
        surfaceId: "reparent-s",
        sourceComponentId: "btn",
        context: { prefecture: "熊本県", hourlyRateYen: 1200 },
      },
    });
    // Disconnect while action is in flight -> bumps _surfaceGeneration & sets isConnected=false
    el.remove();
    resolveAction(
      new Response(
        JSON.stringify([
          {
            version: "1.0",
            updateDataModel: {
              surfaceId: "reparent-s",
              path: "/",
              value: { title: "Stale Patch Should Not Apply" },
            },
          },
        ]),
        { status: 200, headers: { "content-type": "application/a2ui+json" } },
      ),
    );
    const staleResult = await pendingAction;
    expect(staleResult).toEqual([]);
    expect(el.loading).toBe(false);

    // 5. Reactive attribute updates trigger reload when autoLoad=true
    const reactiveFetch = vi.fn(async () =>
      new Response(
        JSON.stringify([
          {
            version: "1.0",
            createSurface: { surfaceId: "reactive-s", catalogId: BASIC_CATALOG_ID },
          },
          {
            version: "1.0",
            updateComponents: {
              surfaceId: "reactive-s",
              components: [{ id: "root", component: "Text", text: "Reactive" }],
            },
          },
          {
            version: "1.0",
            updateDataModel: {
              surfaceId: "reactive-s",
              path: "/",
              value: { toolName: "intel_simulate_dispatch_unit_economics" },
            },
          },
        ]),
        { status: 200, headers: { "content-type": "application/a2ui+json" } },
      ),
    );
    vi.stubGlobal("fetch", reactiveFetch);

    const reactiveEl = document.createElement("sugukuru-workforce-surface") as SugukuruWorkforceSurface;
    document.body.appendChild(reactiveEl);
    await reactiveEl.updateComplete;
    // Wait for initial auto-load microtask
    await new Promise((r) => setTimeout(r, 20));
    expect(reactiveFetch).toHaveBeenCalledTimes(1);

    reactiveEl.setAttribute("prefecture", "宮崎県");
    await reactiveEl.updateComplete;
    await new Promise((r) => setTimeout(r, 20));
    expect(reactiveFetch).toHaveBeenCalledTimes(2);
  });
});
