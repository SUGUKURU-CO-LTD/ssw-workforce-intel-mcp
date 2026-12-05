/**
 * `<sugukuru-workforce-surface>` — 1-Tag Embeddable A2UI v1.0 Web Component
 *
 * Built with `LitElement` (`lit`), `@a2ui/lit@0.17.0` (`<a2ui-surface>`), and
 * `@sugukuru/workforce-a2ui-core` (`WorkforceA2uiClient`, v1.0 `MessageProcessor`,
 * NFKC Zero-PII guard, Sugukuru design tokens, FY2026 statutory compliance guards,
 * and W3C/Chromium WebMCP bridge).
 *
 * Designed for zero-bundler 1-tag embedding on external websites, JA / agricultural
 * partner portals, WordPress / STUDIO CMS pages, AI Dojo static HTML, and Pattern 4
 * `ui://` MCP App bridges.
 */

import { A2uiSurface, type LitComponentApi } from "@a2ui/lit";
import {
  type A2uiWireActionMessage,
  type A2uiWireActionPayload,
  type A2uiWireMessage,
  type ActionPayload,
  applySugukuruTheme,
  applyWorkforceMessages,
  assertZeroPii,
  buildSugukuruThemeCssText,
  containsPiiInValue,
  createWorkforceMessageProcessor,
  DISPATCH_CHANGE_14D_NOTICE,
  ensureBasicCatalogStyles,
  ensureWorkforceMarkdownRenderer,
  FY2026_SUBSIDY_DISCLAIMER,
  getWorkforcePreset,
  type MessageProcessor,
  type PiiPatternName,
  registerWorkforceWebMcpTools,
  ROSHI_KYOTEI_NOTICE,
  type SugukuruThemeMode,
  type SurfaceModel,
  toWireActionMessage,
  type WebComponentImplementation,
  WORKFORCE_EXPERIENCE_PRESETS,
  WORKFORCE_PRESET_LIST,
  WorkforceA2uiClient,
  WorkforceA2uiHttpError,
  type WorkforceExperiencePreset,
  type WorkforceWebMcpRegistration,
  ZeroPiiViolationError,
} from "@sugukuru/workforce-a2ui-core";
import { css, html, LitElement, nothing, type PropertyValues } from "lit";

/**
 * Keep an explicit runtime reference to `A2uiSurface` so bundlers never tree-shake
 * the `@a2ui/lit` custom element registration (`<a2ui-surface>`).
 */
export const A2UI_SURFACE_ELEMENT_CTOR: typeof A2uiSurface = A2uiSurface;

export const SUGUKURU_SURFACE_TAG = "sugukuru-workforce-surface" as const;

export const DEFAULT_EMBED_ENDPOINT = "http://127.0.0.1:8081" as const;
export const DEFAULT_EMBED_TOOL = "intel_simulate_dispatch_unit_economics" as const;
export const DEFAULT_EMBED_PREFECTURE = "熊本県" as const;
export const DEFAULT_EMBED_HOURLY_RATE = 1200 as const;

export interface SugukuruA2uiActionEventDetail {
  action: A2uiWireActionPayload;
  wireMessage: A2uiWireActionMessage;
  toolName: string;
}

export interface SugukuruA2uiErrorEventDetail {
  code: "pii_detected" | "http_error" | "network_error" | "message_error";
  message: string;
  phase: "loadSurface" | "action" | "applyMessages";
  reason?: string;
  pattern?: PiiPatternName;
  status?: number;
  toolName?: string;
  actionName?: string;
}

interface SurfaceComplianceSummary {
  toolName: string;
  title: string;
  degraded: boolean;
  degradedReasons: string[];
  minWageViolation: boolean;
  minWageStatusLabel: string;
  roshiKyoteiNotice: string;
  subsidyDisclaimer: string;
  dispatchChangeNotice: string;
  attributionSummary: string;
}

const DEFAULT_ATTRIBUTION_SUMMARY =
  "出典: 出入国在留管理庁（ISA）・総務省統計局（e-Stat）・農林水産省（MAFF）・厚生労働省（MHLW）・KP2MI | 政府標準利用規約 第2.0版（CC BY 4.0 互換）";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const booleanAttrWithFalseSupport = {
  fromAttribute(value: string | null): boolean {
    if (value === null) return false;
    const normalized = value.trim().toLowerCase();
    return normalized !== "false" && normalized !== "0";
  },
  toAttribute(value: boolean): string | null {
    return value ? "" : null;
  },
};

const autoLoadAttrConverter = {
  fromAttribute(value: string | null): boolean {
    if (value === null) return true;
    const normalized = value.trim().toLowerCase();
    return normalized !== "false" && normalized !== "0";
  },
};

function ensureA2uiSurfaceDefined(): void {
  if (typeof customElements !== "undefined" && !customElements.get("a2ui-surface")) {
    customElements.define("a2ui-surface", A2UI_SURFACE_ELEMENT_CTOR);
  }
}

/**
 * `<sugukuru-workforce-surface>` — 1-tag embeddable Workforce Intelligence A2UI v1.0 surface.
 *
 * @fires sugukuru-a2ui-action - Dispatched before/when an A2UI v1.0 user action is sent (`{ detail, bubbles: true, composed: true }`).
 * @fires sugukuru-a2ui-error - Dispatched on NFKC Zero-PII rejection, HTTP error, or message failure (`{ detail, bubbles: true, composed: true }`).
 */
export class SugukuruWorkforceSurface extends LitElement {
  static override properties = {
    endpoint: { type: String, attribute: "endpoint" },
    tool: { type: String, attribute: "tool" },
    prefecture: { type: String, attribute: "prefecture" },
    hourlyRate: { type: Number, attribute: "hourly-rate" },
    theme: { type: String, attribute: "theme", reflect: true },
    enableWebmcp: {
      type: Boolean,
      attribute: "enable-webmcp",
      converter: booleanAttrWithFalseSupport,
    },
    autoLoad: {
      type: Boolean,
      attribute: "auto-load",
      converter: autoLoadAttrConverter,
    },
    bearerToken: { type: String, attribute: "bearer-token" },
    _surface: { state: true },
    _loading: { state: true },
    _errorDetail: { state: true },
    _compliance: { state: true },
    _activeTool: { state: true },
  };

  static override styles = css`
    :host {
      display: block;
      box-sizing: border-box;
      font-family: var(
        --sugukuru-font-sans,
        "Noto Sans JP",
        "Hiragino Kaku Gothic ProN",
        "Yu Gothic UI",
        system-ui,
        sans-serif
      );
      color: var(--sugukuru-text-primary, #0f172a);
      background: var(--sugukuru-surface-bg, #ffffff);
      border: 1px solid var(--sugukuru-border-subtle, #e2e8f0);
      border-radius: var(--sugukuru-radius-card, 12px);
      overflow: hidden;
      box-shadow: 0 4px 20px rgba(15, 23, 42, 0.06);
    }

    *,
    *::before,
    *::after {
      box-sizing: border-box;
    }

    .sws-shell {
      display: flex;
      flex-direction: column;
      min-height: 180px;
      background: var(--sugukuru-surface-bg, #ffffff);
      color: var(--sugukuru-text-primary, #0f172a);
    }

    /* Compact Header Bar */
    .sws-header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 10px 14px;
      background: var(--sugukuru-surface-muted, #f8fafc);
      border-bottom: 1px solid var(--sugukuru-border-subtle, #e2e8f0);
    }

    .sws-brand-group {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .sws-brand-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 9px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.02em;
      background: var(--sugukuru-brand-primary, #14532d);
      color: var(--a2ui-color-on-primary, #ffffff);
    }

    .sws-preset-nav {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
      align-items: center;
    }

    .sws-preset-btn {
      appearance: none;
      border: 1px solid var(--sugukuru-border-subtle, #cbd5e1);
      background: var(--sugukuru-surface-elevated, #ffffff);
      color: var(--sugukuru-text-secondary, #475569);
      font-family: inherit;
      font-size: 12px;
      font-weight: 600;
      line-height: 1.25;
      padding: 5px 10px;
      border-radius: var(--sugukuru-radius-control, 8px);
      cursor: pointer;
      transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease;
    }

    .sws-preset-btn:hover {
      border-color: var(--sugukuru-brand-primary, #14532d);
      color: var(--sugukuru-text-primary, #0f172a);
    }

    .sws-preset-btn[aria-pressed="true"] {
      background: var(--sugukuru-brand-primary-soft, #f0fdf4);
      border-color: var(--sugukuru-brand-primary, #14532d);
      color: var(--sugukuru-brand-primary, #14532d);
    }

    .sws-status-group {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 11px;
      font-weight: 600;
    }

    .sws-badge {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 3px 8px;
      border-radius: 999px;
      border: 1px solid transparent;
      white-space: nowrap;
    }

    .sws-badge-loading {
      background: var(--sugukuru-brand-accent-soft, #fffbeb);
      color: var(--sugukuru-brand-accent, #b45309);
      border-color: rgba(180, 83, 9, 0.3);
    }

    .sws-badge-degraded {
      background: var(--sugukuru-brand-accent-soft, #fffbeb);
      color: var(--sugukuru-brand-accent, #b45309);
      border-color: rgba(180, 83, 9, 0.45);
    }

    .sws-badge-ok {
      background: var(--sugukuru-brand-primary-soft, #f0fdf4);
      color: var(--sugukuru-brand-primary, #14532d);
      border-color: rgba(20, 83, 45, 0.25);
    }

    .sws-badge-webmcp {
      background: rgba(15, 23, 42, 0.06);
      color: var(--sugukuru-text-secondary, #475569);
      border-color: var(--sugukuru-border-subtle, #e2e8f0);
    }

    .sws-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: currentColor;
    }

    /* Error / Zero-PII Guard Banner */
    .sws-error-banner {
      margin: 12px 14px 0;
      padding: 10px 12px;
      border-radius: 8px;
      border: 1px solid rgba(185, 28, 28, 0.35);
      background: var(--sugukuru-status-danger-bg, #fef2f2);
      color: var(--sugukuru-status-danger, #b91c1c);
      font-size: 12.5px;
      line-height: 1.5;
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 10px;
    }

    .sws-error-dismiss {
      appearance: none;
      border: 1px solid currentColor;
      background: transparent;
      color: inherit;
      border-radius: 6px;
      padding: 2px 8px;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      flex-shrink: 0;
    }

    /* Live A2UI v1.0 Surface Stage */
    .sws-stage {
      padding: 14px;
      flex: 1 1 auto;
      background: var(--sugukuru-surface-bg, #ffffff);
    }

    .sws-empty {
      padding: 24px 16px;
      text-align: center;
      border: 1px dashed var(--sugukuru-border-subtle, #cbd5e1);
      border-radius: 10px;
      color: var(--sugukuru-text-secondary, #475569);
      font-size: 13px;
      line-height: 1.6;
    }

    a2ui-surface {
      display: block;
      width: 100%;
    }

    /* Non-Removable Statutory Compliance & Attribution Footer */
    .sws-footer {
      padding: 10px 14px;
      background: var(--sugukuru-surface-muted, #f8fafc);
      border-top: 1px solid var(--sugukuru-border-subtle, #e2e8f0);
      font-size: 11.5px;
      line-height: 1.55;
      color: var(--sugukuru-text-secondary, #475569);
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .sws-statutory-box {
      padding: 7px 10px;
      border-radius: 7px;
      background: var(--sugukuru-brand-accent-soft, #fffbeb);
      border-left: 3px solid var(--sugukuru-brand-accent, #b45309);
      color: var(--sugukuru-text-primary, #0f172a);
    }

    .sws-statutory-danger {
      background: var(--sugukuru-status-danger-bg, #fef2f2);
      border-left-color: var(--sugukuru-status-danger, #b91c1c);
      color: var(--sugukuru-status-danger, #b91c1c);
      font-weight: 600;
    }

    .sws-attribution-row {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      font-size: 11px;
    }
  `;

  endpoint: string = DEFAULT_EMBED_ENDPOINT;
  tool: string = DEFAULT_EMBED_TOOL;
  prefecture: string = DEFAULT_EMBED_PREFECTURE;
  hourlyRate: number = DEFAULT_EMBED_HOURLY_RATE;
  theme: SugukuruThemeMode = "light";
  enableWebmcp = false;
  autoLoad = true;
  bearerToken = "";

  private _processor: MessageProcessor<WebComponentImplementation>;
  private _surface: SurfaceModel<LitComponentApi> | undefined = undefined;
  private _loading = false;
  private _errorDetail: SugukuruA2uiErrorEventDetail | null = null;
  private _activeTool: string = DEFAULT_EMBED_TOOL;
  private _compliance: SurfaceComplianceSummary = {
    toolName: DEFAULT_EMBED_TOOL,
    title: "",
    degraded: false,
    degradedReasons: [],
    minWageViolation: false,
    minWageStatusLabel: "",
    roshiKyoteiNotice: "",
    subsidyDisclaimer: "",
    dispatchChangeNotice: "",
    attributionSummary: DEFAULT_ATTRIBUTION_SUMMARY,
  };

  private _client: WorkforceA2uiClient | null = null;
  private _clientKey = "";
  private _webMcpRegistration: WorkforceWebMcpRegistration | null = null;
  private _webMcpActiveKey = "";
  private _dataSubscription: { unsubscribe: () => void } | null = null;
  private _hasManualOrExplicitSurface = false;
  private _surfaceGeneration = 0;
  private _hasFirstUpdated = false;
  private _processorDisposed = false;
  private _isInternalToolSync = false;
  private _lastMessageBatches: unknown[][] = [];

  constructor() {
    super();
    ensureA2uiSurfaceDefined();
    ensureWorkforceMarkdownRenderer();
    this._processor = createWorkforceMessageProcessor({
      onAction: (action) => this._handleProcessorAction(action),
    });
  }

  /**
   * Active A2UI v1.0 `SurfaceModel` currently rendered inside `<a2ui-surface>`.
   */
  get surface(): SurfaceModel<LitComponentApi> | undefined {
    return this._surface;
  }

  /**
   * All active `SurfaceModel` instances managed by this element's `MessageProcessor`.
   */
  get surfaces(): SurfaceModel<LitComponentApi>[] {
    return Array.from(this._processor.getSurfaces().values());
  }

  /**
   * Underlying `@a2ui/web_core` v1.0 `MessageProcessor`.
   */
  get processor(): MessageProcessor<WebComponentImplementation> {
    return this._processor;
  }

  /**
   * Root DataModel snapshot (`"/"`) of the active surface, if loaded.
   */
  get dataModelSnapshot(): Record<string, unknown> | undefined {
    if (!this._surface) return undefined;
    const raw = this._surface.dataModel.get<unknown>("/");
    return isPlainRecord(raw) ? raw : undefined;
  }

  /**
   * Whether an HTTP surface fetch or action round-trip is currently in flight.
   */
  get loading(): boolean {
    return this._loading;
  }

  /**
   * Reactive degraded flag derived from the active surface DataModel (`/degraded`).
   */
  get degraded(): boolean {
    return this._compliance.degraded;
  }

  /**
   * Degraded reasons derived from the active surface DataModel (`/degradedReasons`).
   */
  get degradedReasons(): readonly string[] {
    return this._compliance.degradedReasons;
  }

  /**
   * Most recent error detail emitted via `sugukuru-a2ui-error`, if any.
   */
  get lastError(): SugukuruA2uiErrorEventDetail | null {
    return this._errorDetail;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    ensureA2uiSurfaceDefined();
    if (this._processorDisposed) {
      this._processor = createWorkforceMessageProcessor({
        onAction: (action) => this._handleProcessorAction(action),
      });
      this._processorDisposed = false;
    }
    applySugukuruTheme(this, this.normalizedTheme);
    if (this._hasFirstUpdated) {
      ensureBasicCatalogStyles(this.shadowRoot);
      this._syncWebMcpRegistration();
      if (this._lastMessageBatches.length > 0) {
        for (const batch of this._lastMessageBatches) {
          this._ingestMessagesSync(batch, this._activeTool || this.tool, false);
        }
      } else if (this.autoLoad && !this._hasManualOrExplicitSurface) {
        void this._runInitialAutoLoad();
      }
    }
  }

  protected override firstUpdated(): void {
    this._hasFirstUpdated = true;
    applySugukuruTheme(this, this.normalizedTheme);
    ensureBasicCatalogStyles(this.shadowRoot);
    ensureBasicCatalogStyles(typeof document !== "undefined" ? document : null);
    this._syncWebMcpRegistration();

    if (this.autoLoad && !this._hasManualOrExplicitSurface) {
      void this._runInitialAutoLoad();
    }
  }

  protected override updated(changedProperties: PropertyValues): void {
    if (changedProperties.has("theme")) {
      applySugukuruTheme(this, this.normalizedTheme);
    }
    if (
      changedProperties.has("enableWebmcp") ||
      (this.enableWebmcp &&
        (changedProperties.has("endpoint") || changedProperties.has("bearerToken")))
    ) {
      this._syncWebMcpRegistration();
    }

    if (this._hasFirstUpdated && this.autoLoad && !this._isInternalToolSync) {
      const reactiveConfigKeys = ["endpoint", "tool", "prefecture", "hourlyRate", "bearerToken"];
      const hasReactiveChange = reactiveConfigKeys.some(
        (key) => changedProperties.has(key) && changedProperties.get(key) !== undefined,
      );
      if (hasReactiveChange) {
        void this._runInitialAutoLoad();
      }
    }
    this._isInternalToolSync = false;
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._surfaceGeneration++;
    this._loading = false;
    this._dataSubscription?.unsubscribe();
    this._dataSubscription = null;
    this._webMcpRegistration?.dispose();
    this._webMcpRegistration = null;
    this._webMcpActiveKey = "";
    this._client?.abortAll();
    if (!this._processorDisposed) {
      this._processor.dispose();
      this._processorDisposed = true;
    }
    this._surface = undefined;
  }

  private get normalizedTheme(): SugukuruThemeMode {
    return this.theme === "dark" ? "dark" : "light";
  }

  private _getClient(): WorkforceA2uiClient {
    const resolvedEndpoint = (this.endpoint ?? DEFAULT_EMBED_ENDPOINT).trim();
    const resolvedToken = (this.bearerToken ?? "").trim();
    const nextKey = `${resolvedEndpoint}::${resolvedToken}`;

    if (!this._client || this._clientKey !== nextKey) {
      this._client?.abortAll();
      this._client = new WorkforceA2uiClient({
        baseUrl: resolvedEndpoint,
        ...(resolvedToken ? { bearerToken: resolvedToken } : {}),
      });
      this._clientKey = nextKey;
    }
    return this._client;
  }

  private _syncWebMcpRegistration(): void {
    if (!this.enableWebmcp) {
      this._webMcpRegistration?.dispose();
      this._webMcpRegistration = null;
      this._webMcpActiveKey = "";
      return;
    }

    const nextKey = `${(this.endpoint ?? DEFAULT_EMBED_ENDPOINT).trim()}::${(this.bearerToken ?? "").trim()}`;
    if (this._webMcpRegistration && this._webMcpActiveKey === nextKey) {
      return;
    }

    this._webMcpRegistration?.dispose();
    this._webMcpActiveKey = nextKey;
    this._webMcpRegistration = registerWorkforceWebMcpTools({
      client: this._getClient(),
      onSurfaceMessages: (messages, meta) => {
        this._hasManualOrExplicitSurface = true;
        this._surfaceGeneration++;
        this._activeTool = meta.mcpToolName;
        this._isInternalToolSync = true;
        this.tool = meta.mcpToolName;
        this._ingestMessagesSync(messages, meta.mcpToolName);
      },
    });
  }

  private _buildDefaultArgumentsForTool(toolName: string): Record<string, unknown> {
    const safeHourly =
      typeof this.hourlyRate === "number" && Number.isFinite(this.hourlyRate) && this.hourlyRate > 0
        ? this.hourlyRate
        : DEFAULT_EMBED_HOURLY_RATE;
    const safePrefecture = (this.prefecture || DEFAULT_EMBED_PREFECTURE).trim();

    switch (toolName) {
      case "intel_simulate_dispatch_unit_economics":
        return {
          ...WORKFORCE_EXPERIENCE_PRESETS.pricing_roi.defaultArguments,
          prefecture: safePrefecture,
          hourlyRateYen: safeHourly,
        };
      case "intel_optimize_dispatch_relay":
        return {
          ...WORKFORCE_EXPERIENCE_PRESETS.seasonal_relay.defaultArguments,
          avgHourlyRateYen: safeHourly,
        };
      case "intel_plan_recruitment_leadtime":
        return {
          ...WORKFORCE_EXPERIENCE_PRESETS.harvest_leadtime.defaultArguments,
          prefecture: safePrefecture,
        };
      case "intel_find_subsidies_for_employer":
        return {
          ...WORKFORCE_EXPERIENCE_PRESETS.fy2026_subsidies.defaultArguments,
          prefecture: safePrefecture,
        };
      case "intel_find_underserved_regions":
        return {
          ...WORKFORCE_EXPERIENCE_PRESETS.agri_crisis_map.defaultArguments,
        };
      default: {
        const preset = getWorkforcePreset(toolName);
        if (preset) {
          return { ...preset.defaultArguments };
        }
        return {};
      }
    }
  }

  private _emitError(detail: SugukuruA2uiErrorEventDetail): void {
    this._errorDetail = detail;
    this.dispatchEvent(
      new CustomEvent<SugukuruA2uiErrorEventDetail>("sugukuru-a2ui-error", {
        detail,
        bubbles: true,
        composed: true,
      }),
    );
  }

  private _bindSurfaceDataModel(surface: SurfaceModel<LitComponentApi> | undefined, toolHint: string): void {
    this._dataSubscription?.unsubscribe();
    this._dataSubscription = null;
    this._surface = surface;

    if (!surface) {
      this._compliance = this._extractComplianceSummary(undefined, toolHint);
      return;
    }

    this._compliance = this._extractComplianceSummary(surface, toolHint);
    this._dataSubscription = surface.dataModel.subscribe("/", () => {
      this._compliance = this._extractComplianceSummary(surface, this._activeTool);
      this.requestUpdate();
    });
  }

  private _extractComplianceSummary(
    surface: SurfaceModel<LitComponentApi> | undefined,
    toolHint: string,
  ): SurfaceComplianceSummary {
    const rawRoot = surface ? surface.dataModel.get<unknown>("/") : undefined;
    const root = isPlainRecord(rawRoot) ? rawRoot : {};
    const compliance = isPlainRecord(root.compliance) ? root.compliance : {};
    const result = isPlainRecord(root.result) ? root.result : {};
    const attribution = isPlainRecord(root.attribution) ? root.attribution : {};

    const resolvedTool =
      typeof root.toolName === "string" && root.toolName.trim().length > 0
        ? root.toolName.trim()
        : toolHint;
    const preset = getWorkforcePreset(resolvedTool);

    const rawReasons = Array.isArray(root.degradedReasons)
      ? root.degradedReasons.filter((r): r is string => typeof r === "string" && r.trim().length > 0)
      : [];
    const degraded = root.degraded === true || rawReasons.length > 0;

    const minWageViolation =
      compliance.minWageViolation === true || result.minWageViolation === true;
    const minWageStatusLabel =
      typeof compliance.minWageStatusLabel === "string" ? compliance.minWageStatusLabel : "";

    const roshiKyoteiNotice =
      typeof compliance.roshiKyoteiNotice === "string" && compliance.roshiKyoteiNotice
        ? compliance.roshiKyoteiNotice
        : typeof result.roshiKyoteiNotice === "string" && result.roshiKyoteiNotice
          ? result.roshiKyoteiNotice
          : resolvedTool === "intel_simulate_dispatch_unit_economics"
            ? ROSHI_KYOTEI_NOTICE
            : "";

    const needsSubsidyDisclaimer =
      preset?.requiresSubsidyDisclaimer === true ||
      resolvedTool === "intel_find_subsidies_for_employer" ||
      resolvedTool === "intel_find_business_opportunities" ||
      typeof compliance.disclaimer === "string";
    const subsidyDisclaimer = needsSubsidyDisclaimer
      ? typeof compliance.disclaimer === "string" && compliance.disclaimer.trim().length > 0
        ? compliance.disclaimer
        : FY2026_SUBSIDY_DISCLAIMER
      : "";

    const dispatchChangeNotice =
      typeof compliance.dispatchChangeNotice === "string" && compliance.dispatchChangeNotice
        ? compliance.dispatchChangeNotice
        : resolvedTool === "intel_optimize_dispatch_relay"
          ? DISPATCH_CHANGE_14D_NOTICE
          : "";

    let attributionSummary = DEFAULT_ATTRIBUTION_SUMMARY;
    if (typeof attribution.summaryLine === "string" && attribution.summaryLine.trim().length > 0) {
      attributionSummary = attribution.summaryLine;
    } else if (typeof attribution.source === "string" && attribution.source.trim().length > 0) {
      const licensePart =
        typeof attribution.license === "string" && attribution.license
          ? ` | ライセンス: ${attribution.license}`
          : "";
      const asOfPart =
        typeof attribution.asOf === "string" && attribution.asOf
          ? ` | 基準日: ${attribution.asOf}`
          : "";
      attributionSummary = `出典: ${attribution.source}${licensePart}${asOfPart}`;
    }

    return {
      toolName: resolvedTool,
      title: typeof root.title === "string" ? root.title : preset?.titleJa ?? "",
      degraded,
      degradedReasons: rawReasons,
      minWageViolation,
      minWageStatusLabel,
      roshiKyoteiNotice,
      subsidyDisclaimer,
      dispatchChangeNotice,
      attributionSummary,
    };
  }

  private _selectTargetSurface(
    surfaces: SurfaceModel<LitComponentApi>[],
    messages: readonly unknown[],
  ): SurfaceModel<LitComponentApi> | undefined {
    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i];
      if (!isPlainRecord(msg)) continue;
      for (const key of ["createSurface", "updateComponents", "updateDataModel"] as const) {
        const payload = msg[key];
        if (isPlainRecord(payload) && typeof payload.surfaceId === "string") {
          const matched = this._processor.getSurface(payload.surfaceId);
          if (matched) return matched;
        }
      }
    }
    return surfaces[surfaces.length - 1];
  }

  private _ingestMessagesSync(
    messages: readonly unknown[],
    toolHint: string,
    recordHistory = true,
  ): void {
    if (this._processorDisposed) {
      this._processor = createWorkforceMessageProcessor({
        onAction: (action) => this._handleProcessorAction(action),
      });
      this._processorDisposed = false;
    }
    if (recordHistory) {
      const resetsSurface = messages.some(
        (m) => isPlainRecord(m) && ("createSurface" in m || "deleteSurface" in m),
      );
      if (resetsSurface) {
        this._lastMessageBatches = [[...messages]];
      } else if (messages.length > 0) {
        this._lastMessageBatches = [...this._lastMessageBatches, [...messages]];
      }
    }
    ensureBasicCatalogStyles(this.shadowRoot);
    const surfaces = applyWorkforceMessages(this._processor, messages);
    const target = this._selectTargetSurface(surfaces, messages);
    this._bindSurfaceDataModel(target, toolHint);
    this.requestUpdate();
  }

  private async _runInitialAutoLoad(): Promise<void> {
    const gen = ++this._surfaceGeneration;
    const resolvedTool = (this.tool || DEFAULT_EMBED_TOOL).trim();
    this._activeTool = resolvedTool;
    const effectiveArgs = this._buildDefaultArgumentsForTool(resolvedTool);

    const piiCheck = containsPiiInValue({
      toolName: resolvedTool,
      arguments: effectiveArgs,
      prefecture: this.prefecture,
    });
    if (piiCheck.detected) {
      this._emitError({
        code: "pii_detected",
        message: `PII detected in input: ${piiCheck.reason ?? "PII pattern detected"}`,
        phase: "loadSurface",
        reason: piiCheck.reason,
        pattern: piiCheck.pattern,
        toolName: resolvedTool,
      });
      return;
    }

    this._loading = true;
    try {
      const messages = await this._getClient().fetchSurface(resolvedTool, effectiveArgs);
      if (gen !== this._surfaceGeneration || !this.isConnected) {
        return;
      }
      if (messages.length > 0) {
        this._errorDetail = null;
        this._ingestMessagesSync(messages, resolvedTool);
      }
    } catch (err) {
      if (gen !== this._surfaceGeneration || !this.isConnected) {
        return;
      }
      const detail = this._errorToDetail(err, "loadSurface", resolvedTool);
      this._emitError(detail);
    } finally {
      if (gen === this._surfaceGeneration) {
        this._loading = false;
      }
    }
  }

  private _errorToDetail(
    err: unknown,
    phase: SugukuruA2uiErrorEventDetail["phase"],
    toolName?: string,
    actionName?: string,
  ): SugukuruA2uiErrorEventDetail {
    if (err instanceof ZeroPiiViolationError) {
      return {
        code: "pii_detected",
        message: err.message,
        phase,
        reason: err.reason,
        pattern: err.pattern,
        toolName,
        actionName,
      };
    }
    if (err instanceof WorkforceA2uiHttpError) {
      return {
        code: "http_error",
        message: err.message,
        phase,
        status: err.status,
        toolName,
        actionName,
      };
    }
    const message = err instanceof Error ? err.message : String(err);
    return {
      code: phase === "applyMessages" ? "message_error" : "network_error",
      message,
      phase,
      toolName,
      actionName,
    };
  }

  /**
   * Public imperative API: Fetches and renders an A2UI v1.0 surface from `endpoint`.
   *
   * Enforces NFKC Zero-PII verification BEFORE touching network `fetch`.
   * On error or PII detection, dispatches `sugukuru-a2ui-error` and rejects.
   */
  async loadSurface(toolName?: string, args?: Record<string, unknown>): Promise<void> {
    this._hasManualOrExplicitSurface = true;
    const gen = ++this._surfaceGeneration;

    const resolvedTool = (toolName ?? this.tool ?? DEFAULT_EMBED_TOOL).trim() || DEFAULT_EMBED_TOOL;
    this._isInternalToolSync = true;
    this.tool = resolvedTool;
    this._activeTool = resolvedTool;

    const effectiveArgs =
      args !== undefined ? { ...args } : this._buildDefaultArgumentsForTool(resolvedTool);

    // Pre-flight NFKC Zero-PII check BEFORE network fetch
    const piiTarget =
      args !== undefined
        ? { toolName: resolvedTool, arguments: effectiveArgs }
        : { toolName: resolvedTool, arguments: effectiveArgs, prefecture: this.prefecture };
    const piiCheck = containsPiiInValue(piiTarget);
    if (piiCheck.detected) {
      this._loading = false;
      let piiErr: ZeroPiiViolationError;
      try {
        assertZeroPii(piiTarget, "loadSurface");
        piiErr = new ZeroPiiViolationError(piiCheck.reason ?? "PII pattern detected", piiCheck.pattern);
      } catch (caught) {
        piiErr =
          caught instanceof ZeroPiiViolationError
            ? caught
            : new ZeroPiiViolationError(piiCheck.reason ?? "PII pattern detected", piiCheck.pattern);
      }
      this._emitError(this._errorToDetail(piiErr, "loadSurface", resolvedTool));
      throw piiErr;
    }

    this._loading = true;
    this._errorDetail = null;

    try {
      const messages = await this._getClient().fetchSurface(resolvedTool, effectiveArgs);
      if (gen !== this._surfaceGeneration) {
        return;
      }
      if (messages.length > 0) {
        this._ingestMessagesSync(messages, resolvedTool);
      }
      await this.updateComplete;
    } catch (err) {
      if (gen === this._surfaceGeneration) {
        this._emitError(this._errorToDetail(err, "loadSurface", resolvedTool));
      }
      throw err;
    } finally {
      if (gen === this._surfaceGeneration) {
        this._loading = false;
      }
    }
  }

  /**
   * Public imperative API: Directly applies offline/inline A2UI v1.0 wire messages
   * (`[createSurface, updateComponents, updateDataModel]`, `[updateDataModel]`, or `[deleteSurface]`)
   * without requiring a network round-trip. Ready for static demos and Pattern 4 `ui://` bridges.
   */
  async applyMessages(messages: unknown[]): Promise<void> {
    this._hasManualOrExplicitSurface = true;
    this._surfaceGeneration++;
    this._client?.abortAll();
    this._loading = false;

    if (!Array.isArray(messages)) {
      const err = new TypeError("applyMessages expects an array of A2UI v1.0 messages.");
      this._emitError(this._errorToDetail(err, "applyMessages", this._activeTool));
      throw err;
    }

    try {
      this._errorDetail = null;
      this._ingestMessagesSync(messages, this._activeTool || this.tool);
      await this.updateComplete;
    } catch (err) {
      this._emitError(this._errorToDetail(err, "applyMessages", this._activeTool));
      throw err;
    }
  }

  /**
   * Public imperative helper to send an A2UI v1.0 action through the element's Zero-PII airlock,
   * emit `sugukuru-a2ui-action`, fetch `[updateDataModel]`, and patch the live surface.
   */
  async sendSurfaceAction(
    action: A2uiWireActionMessage | ActionPayload | A2uiWireActionPayload,
  ): Promise<A2uiWireMessage[]> {
    return this._executeActionRoundTrip(action, true);
  }

  private async _handleProcessorAction(action: ActionPayload): Promise<void> {
    await this._executeActionRoundTrip(action, false);
  }

  private async _executeActionRoundTrip(
    rawAction: A2uiWireActionMessage | ActionPayload | A2uiWireActionPayload,
    rethrowOnError: boolean,
  ): Promise<A2uiWireMessage[]> {
    const wireMessage = toWireActionMessage(rawAction);
    const actionName = wireMessage.action.name;

    // Pre-flight NFKC Zero-PII check BEFORE emitting action or touching network fetch
    const piiCheck = containsPiiInValue(wireMessage);
    if (piiCheck.detected) {
      const piiErr = new ZeroPiiViolationError(
        piiCheck.reason ?? "PII pattern detected",
        piiCheck.pattern,
      );
      this._emitError(this._errorToDetail(piiErr, "action", this._activeTool, actionName));
      if (rethrowOnError) {
        throw piiErr;
      }
      return [];
    }

    const actionEvent = new CustomEvent<SugukuruA2uiActionEventDetail>("sugukuru-a2ui-action", {
      detail: {
        action: wireMessage.action,
        wireMessage,
        toolName: this._activeTool,
      },
      bubbles: true,
      composed: true,
      cancelable: true,
    });
    this.dispatchEvent(actionEvent);

    if (actionEvent.defaultPrevented) {
      return [];
    }

    const gen = this._surfaceGeneration;
    this._loading = true;
    try {
      const patchMessages = await this._getClient().sendAction(wireMessage);
      if (gen !== this._surfaceGeneration || !this.isConnected) {
        return [];
      }
      if (patchMessages.length > 0) {
        this._errorDetail = null;
        this._ingestMessagesSync(patchMessages, this._activeTool);
        await this.updateComplete;
      }
      return patchMessages;
    } catch (err) {
      if (gen !== this._surfaceGeneration || !this.isConnected) {
        return [];
      }
      this._emitError(this._errorToDetail(err, "action", this._activeTool, actionName));
      if (rethrowOnError) {
        throw err;
      }
      return [];
    } finally {
      if (gen === this._surfaceGeneration) {
        this._loading = false;
      }
    }
  }

  private _onPresetClick(preset: WorkforceExperiencePreset): void {
    this._isInternalToolSync = true;
    this.tool = preset.toolName;
    void this.loadSurface(preset.toolName).catch(() => {
      // Error already surfaced via sugukuru-a2ui-error & error banner
    });
  }

  private _renderHeader() {
    const activeTool = this._compliance.toolName || this._activeTool || this.tool;

    return html`
      <header class="sws-header" part="header">
        <div class="sws-brand-group">
          <span class="sws-brand-pill">特定技能「農業」A2UI v1.0</span>
          <nav class="sws-preset-nav" aria-label="農業派遣分析プリセット切替">
            ${WORKFORCE_PRESET_LIST.map(
              (preset) => html`
                <button
                  type="button"
                  class="sws-preset-btn"
                  data-preset-id=${preset.id}
                  data-tool-name=${preset.toolName}
                  aria-pressed=${String(activeTool === preset.toolName)}
                  @click=${() => this._onPresetClick(preset)}
                >
                  ${preset.shortLabelJa}
                </button>
              `,
            )}
          </nav>
        </div>

        <div class="sws-status-group" aria-live="polite">
          ${this.enableWebmcp
            ? html`<span class="sws-badge sws-badge-webmcp" title="WebMCP ツール公開中">WebMCP</span>`
            : nothing}
          ${this._loading
            ? html`
                <span class="sws-badge sws-badge-loading" data-status="loading">
                  <span class="sws-dot"></span>読み込み中…
                </span>
              `
            : this._compliance.degraded
              ? html`
                  <span
                    class="sws-badge sws-badge-degraded"
                    data-status="degraded"
                    title=${this._compliance.degradedReasons.join(" / ") || "一部代替データ使用中"}
                  >
                    <span class="sws-dot"></span>縮退モード
                  </span>
                `
              : this._surface
                ? html`
                    <span class="sws-badge sws-badge-ok" data-status="ready">
                      <span class="sws-dot"></span>公式統計連動
                    </span>
                  `
                : nothing}
        </div>
      </header>
    `;
  }

  private _renderErrorBanner() {
    if (!this._errorDetail) return nothing;
    const isPii = this._errorDetail.code === "pii_detected";
    const prefix = isPii
      ? "【Zero-PII 保護】個人情報の送信をブロックしました: "
      : "【通信・描画通知】";

    return html`
      <div class="sws-error-banner" role="alert" part="error-banner" data-error-code=${this._errorDetail.code}>
        <div>
          <strong>${prefix}</strong>${this._errorDetail.message}
        </div>
        <button
          type="button"
          class="sws-error-dismiss"
          @click=${() => {
            this._errorDetail = null;
          }}
        >
          閉じる
        </button>
      </div>
    `;
  }

  private _renderComplianceFooter() {
    const c = this._compliance;
    const hasStatutoryNotice =
      c.minWageViolation ||
      Boolean(c.subsidyDisclaimer) ||
      Boolean(c.roshiKyoteiNotice) ||
      Boolean(c.dispatchChangeNotice);

    if (!this._surface && !hasStatutoryNotice) {
      return nothing;
    }

    return html`
      <footer class="sws-footer" part="compliance-footer">
        ${c.minWageViolation
          ? html`
              <div class="sws-statutory-box sws-statutory-danger" data-guard="min-wage-violation">
                ${c.minWageStatusLabel ||
                "【最賃違反警告】令和8年度（FY2026）地域別最低賃金を下回っているため見積確定できません。"}
              </div>
            `
          : nothing}
        ${c.subsidyDisclaimer
          ? html`
              <div class="sws-statutory-box" data-guard="subsidy-disclaimer">
                ${c.subsidyDisclaimer}
              </div>
            `
          : nothing}
        ${c.roshiKyoteiNotice
          ? html`
              <div class="sws-statutory-box" data-guard="roshi-kyotei">
                ${c.roshiKyoteiNotice}
              </div>
            `
          : nothing}
        ${c.dispatchChangeNotice
          ? html`
              <div class="sws-statutory-box" data-guard="dispatch-change">
                ${c.dispatchChangeNotice}
              </div>
            `
          : nothing}
        <div class="sws-attribution-row" data-guard="attribution">
          <span>${c.attributionSummary}</span>
          <span>Zero-PII Airlock (NFKC)</span>
        </div>
      </footer>
    `;
  }

  override render() {
    const dynamicThemeCss = buildSugukuruThemeCssText(":host", this.normalizedTheme);

    return html`
      <style>${dynamicThemeCss}</style>
      <div class="sws-shell" part="shell">
        ${this._renderHeader()}
        ${this._renderErrorBanner()}
        <div class="sws-stage" part="surface-stage">
          ${this._surface
            ? html`<a2ui-surface .surface=${this._surface}></a2ui-surface>`
            : html`
                <div class="sws-empty" part="empty-state">
                  ${this._loading
                    ? "A2UI v1.0 サーフェスを取得しています…"
                    : "上部のプリセットを選択するか、loadSurface() / applyMessages() で A2UI v1.0 サーフェスを描画してください。"}
                </div>
              `}
        </div>
        ${this._renderComplianceFooter()}
      </div>
    `;
  }
}

export function defineSugukuruWorkforceSurface(
  tagName: string = SUGUKURU_SURFACE_TAG,
): typeof SugukuruWorkforceSurface {
  ensureA2uiSurfaceDefined();
  if (typeof customElements !== "undefined") {
    const existing = customElements.get(tagName);
    if (existing) {
      return existing as typeof SugukuruWorkforceSurface;
    }
    const ctor =
      tagName === SUGUKURU_SURFACE_TAG
        ? SugukuruWorkforceSurface
        : class extends SugukuruWorkforceSurface {};
    customElements.define(tagName, ctor);
    return ctor;
  }
  return SugukuruWorkforceSurface;
}

defineSugukuruWorkforceSurface();

declare global {
  interface HTMLElementTagNameMap {
    "sugukuru-workforce-surface": SugukuruWorkforceSurface;
  }
  interface HTMLElementEventMap {
    "sugukuru-a2ui-action": CustomEvent<SugukuruA2uiActionEventDetail>;
    "sugukuru-a2ui-error": CustomEvent<SugukuruA2uiErrorEventDetail>;
  }
}
