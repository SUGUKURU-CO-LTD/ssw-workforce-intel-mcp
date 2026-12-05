/**
 * 2026 W3C / Chromium WebMCP Imperative Bridge (`document.modelContext ?? navigator.modelContext`).
 *
 * Exposes Sugukuru's Zero-PII agricultural dispatch tools to browser-native AI agents
 * while synchronizing generated A2UI v1.0 surfaces directly onto the active page!
 */

import type { A2uiWireMessage, WorkforceA2uiClient } from "./client.js";
import { assertZeroPii } from "./pii-guard.js";
import { WORKFORCE_EXPERIENCE_PRESETS, type WorkforcePresetToolName } from "./statutory-guards.js";

export interface WebMcpToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
}

export interface WebMcpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: WebMcpToolAnnotations;
  execute: (args: Record<string, unknown>) => Promise<unknown>;
}

export interface WebMcpModelContext {
  registerTool?: (tool: WebMcpToolDefinition) => void | (() => void) | { unregister?: () => void };
  unregisterTool?: (name: string) => void;
  provideContext?: (context: { tools: WebMcpToolDefinition[] }) => void;
  clearContext?: () => void;
}

export interface WebMcpHostDocumentLike {
  modelContext?: WebMcpModelContext;
}

export interface WebMcpHostNavigatorLike {
  modelContext?: WebMcpModelContext;
}

export interface RegisterWorkforceWebMcpOptions {
  client: WorkforceA2uiClient;
  onSurfaceMessages?: (
    messages: A2uiWireMessage[],
    meta: { webMcpToolName: string; mcpToolName: WorkforcePresetToolName; args: Record<string, unknown> },
  ) => void;
  /**
   * Optional WebMCP tool names already exposed declaratively via `<form toolname="...">`
   * to skip during imperative registration and prevent duplicate tool-name collisions.
   */
  excludeToolNames?: readonly string[];
  doc?: WebMcpHostDocumentLike | null;
  nav?: WebMcpHostNavigatorLike | null;
}

export interface WorkforceWebMcpRegistration {
  registered: boolean;
  toolNames: string[];
  tools: WebMcpToolDefinition[];
  dispose: () => void;
}

/**
 * Safely resolves `document.modelContext ?? navigator.modelContext` across browsers and SSR.
 */
export function resolveBrowserModelContext(
  doc?: WebMcpHostDocumentLike | null,
  nav?: WebMcpHostNavigatorLike | null,
): WebMcpModelContext | null {
  const resolvedDoc =
    doc !== undefined
      ? doc
      : typeof document !== "undefined"
        ? (document as unknown as WebMcpHostDocumentLike)
        : null;
  if (resolvedDoc?.modelContext) {
    return resolvedDoc.modelContext;
  }

  const resolvedNav =
    nav !== undefined
      ? nav
      : typeof navigator !== "undefined"
        ? (navigator as unknown as WebMcpHostNavigatorLike)
        : null;
  if (resolvedNav?.modelContext) {
    return resolvedNav.modelContext;
  }

  return null;
}

/**
 * Builds the 5 Zero-PII WebMCP tool definitions backed by `WorkforceA2uiClient`.
 */
export function createWorkforceWebMcpToolDefinitions(
  options: Pick<RegisterWorkforceWebMcpOptions, "client" | "onSurfaceMessages">,
): WebMcpToolDefinition[] {
  const { client, onSurfaceMessages } = options;

  const invokePresetTool = async (
    webMcpToolName: string,
    mcpToolName: WorkforcePresetToolName,
    fallbackArgs: Readonly<Record<string, unknown>>,
    rawArgs: Record<string, unknown>,
  ) => {
    const safeInput = rawArgs && typeof rawArgs === "object" ? rawArgs : {};
    assertZeroPii(safeInput, `webmcp:${webMcpToolName}`);
    const mergedArgs: Record<string, unknown> = {
      ...fallbackArgs,
      ...safeInput,
    };
    assertZeroPii(mergedArgs, `webmcp:${webMcpToolName}`);

    const messages = await client.fetchSurface(mcpToolName, mergedArgs, {
      disableRaceGuard: true,
    });
    onSurfaceMessages?.(messages, {
      webMcpToolName,
      mcpToolName,
      args: mergedArgs,
    });

    return {
      version: "1.0",
      webMcpToolName,
      mcpToolName,
      messageCount: messages.length,
      messages,
    };
  };

  return [
    {
      name: "simulate_agri_dispatch_roi",
      description:
        "特定技能「農業」派遣の月次収支・推奨請求単価 B*・派遣法第23条第5項マージン率・労基法第26条休業手当・令和8年度（FY2026）地域別最低賃金適合性・農家ROIを試算し、ページ上のA2UIサーフェスを更新します（個人情報入力厳禁）。",
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      inputSchema: {
        type: "object",
        properties: {
          prefecture: { type: "string", description: "都道府県名（例: 熊本県, 宮崎県, 茨城県）" },
          hourlyRateYen: { type: "number", description: "派遣スタッフ時給（円/時）" },
          expectedAnnualStandbyDays: {
            type: "number",
            description: "年間想定待機日数（0〜251日）",
          },
          targetNetMarginRate: {
            type: "number",
            description: "目標純限界利益率（0〜0.59）",
          },
          cropTypes: {
            type: "array",
            items: { type: "string" },
            description: "対象作目リスト（例: ['施設園芸', 'トマト']）",
          },
        },
        required: ["prefecture", "hourlyRateYen"],
        additionalProperties: false,
      },
      execute: (args) =>
        invokePresetTool(
          "simulate_agri_dispatch_roi",
          "intel_simulate_dispatch_unit_economics",
          WORKFORCE_EXPERIENCE_PRESETS.pricing_roi.defaultArguments,
          args,
        ),
    },
    {
      name: "find_agri_underserved_regions",
      description:
        "2025年農林業センサス・特定技能在留統計・登録支援機関登録簿をクロス分析し、全国47都道府県の農業人手不足・空白地域ランキングをA2UIサーフェスに描画します。",
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      inputSchema: {
        type: "object",
        properties: {
          industry: { type: "string", default: "農業", description: "対象分野（デフォルト: 農業）" },
          prefecture: { type: "string", description: "絞り込み都道府県（省略時は全国47都道府県）" },
        },
        additionalProperties: false,
      },
      execute: (args) =>
        invokePresetTool(
          "find_agri_underserved_regions",
          "intel_find_underserved_regions",
          WORKFORCE_EXPERIENCE_PRESETS.agri_crisis_map.defaultArguments,
          args,
        ),
    },
    {
      name: "optimize_seasonal_dispatch_relay",
      description:
        "九州冬春産地と関東・高冷地夏秋産地の12ヶ月季節リレー派遣ペアを最適化し、削減可能な休業手当（労基法第26条）と異動後14日以内のdispatch_change随時届出スケジュールを算出します。",
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      inputSchema: {
        type: "object",
        properties: {
          standbyHeadcount: { type: "number", description: "現在の待機スタッフ人数" },
          avgHourlyRateYen: { type: "number", description: "平均時給（円/時）" },
        },
        additionalProperties: false,
      },
      execute: (args) =>
        invokePresetTool(
          "optimize_seasonal_dispatch_relay",
          "intel_optimize_dispatch_relay",
          WORKFORCE_EXPERIENCE_PRESETS.seasonal_relay.defaultArguments,
          args,
        ),
    },
    {
      name: "plan_harvest_recruitment_leadtime",
      description:
        "収穫開始希望日から逆算し、ロンボクLPK育成・国内転籍（許可前就労禁止）・社内リレー（開始後14日以内届出）の3トラック別スケジュールを算出します。",
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      inputSchema: {
        type: "object",
        properties: {
          targetStartDate: { type: "string", description: "希望稼働開始日（YYYY-MM-DD）" },
          prefecture: { type: "string", description: "配属先都道府県" },
          requestedCount: { type: "number", description: "希望人数" },
          track: {
            type: "string",
            enum: ["all", "lombok_lpk", "domestic_transfer", "internal_relay"],
          },
        },
        required: ["targetStartDate", "prefecture"],
        additionalProperties: false,
      },
      execute: (args) =>
        invokePresetTool(
          "plan_harvest_recruitment_leadtime",
          "intel_plan_recruitment_leadtime",
          WORKFORCE_EXPERIENCE_PRESETS.harvest_leadtime.defaultArguments,
          args,
        ),
    },
    {
      name: "check_fy2026_agri_subsidies",
      description:
        "令和8年度（FY2026）農林水産省・厚生労働省の公式補助金カタログとJ-Grants公募情報を照会します（社会保険労務士法・行政書士法に基づく免責注記を必ず同伴）。",
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      inputSchema: {
        type: "object",
        properties: {
          prefecture: { type: "string", description: "都道府県名（省略時は全国）" },
          industry: { type: "string", default: "農業" },
        },
        additionalProperties: false,
      },
      execute: (args) =>
        invokePresetTool(
          "check_fy2026_agri_subsidies",
          "intel_find_subsidies_for_employer",
          WORKFORCE_EXPERIENCE_PRESETS.fy2026_subsidies.defaultArguments,
          args,
        ),
    },
  ];
}

/**
 * Registers Sugukuru's 5 Zero-PII agricultural dispatch tools onto
 * `document.modelContext ?? navigator.modelContext` when available, returning a clean disposer.
 */
export function registerWorkforceWebMcpTools(
  options: RegisterWorkforceWebMcpOptions,
): WorkforceWebMcpRegistration {
  const excluded = new Set(options.excludeToolNames ?? []);
  const tools = createWorkforceWebMcpToolDefinitions(options).filter((t) => !excluded.has(t.name));
  const toolNames = tools.map((t) => t.name);
  const ctx = resolveBrowserModelContext(options.doc, options.nav);

  if (!ctx) {
    return {
      registered: false,
      toolNames,
      tools,
      dispose: () => undefined,
    };
  }

  const cleanups: Array<() => void> = [];
  let registered = false;

  if (typeof ctx.registerTool === "function") {
    for (const tool of tools) {
      const handle = ctx.registerTool(tool);
      if (typeof handle === "function") {
        cleanups.push(handle);
      } else if (handle && typeof handle.unregister === "function") {
        cleanups.push(() => handle.unregister?.());
      } else if (typeof ctx.unregisterTool === "function") {
        cleanups.push(() => ctx.unregisterTool?.(tool.name));
      }
    }
    registered = true;
  } else if (typeof ctx.provideContext === "function") {
    ctx.provideContext({ tools });
    if (typeof ctx.clearContext === "function") {
      cleanups.push(() => ctx.clearContext?.());
    }
    registered = true;
  }

  let disposed = false;
  return {
    registered,
    toolNames,
    tools,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      for (const fn of cleanups) {
        try {
          fn();
        } catch {
          // Ignore teardown errors on unloaded documents
        }
      }
    },
  };
}
