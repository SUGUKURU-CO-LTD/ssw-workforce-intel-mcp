/**
 * Shared A2UI v1.0 Runtime Wrapper around `@a2ui/web_core@0.17.0` + `@a2ui/markdown-it@0.2.5`.
 *
 * Enables 1-line instantiation of a fully configured v1.0 `MessageProcessor` for both:
 * - `@next-lp-author` (`@a2ui/react@0.17.0` `<A2uiSurface surface={surface} />`)
 * - `@lit-embed-author` (`@a2ui/lit@0.17.0` `<a2ui-surface .surface=${surface}></a2ui-surface>`)
 *
 * Also bridges Phase 1's Workforce A2UI v1.0 wire payloads seamlessly into `@a2ui/web_core`:
 * - Registers `basicCatalog` + `SUGUKURU_WORKFORCE_CATALOG_ID` + `PUBLIC_WORKFORCE_CATALOG_ID`
 *   with domain functions (`eq`, `gte`, `formatYen`, `formatPercent`)
 * - Normalizes kebab-case component IDs to UAX #31 identifiers (`-` -> `_`)
 * - Wraps vendor `@metadata` under `@metadata.extensions.sugukuru_workforce`
 * - Maps component `visible` bindings to `@accessibility.hidden` (`not(visible)`)
 * - Adapts heading `Text.variant` (`h1..h5`), `Button.variant` (`secondary`), `Slider.step`, and `@checks`
 * - Makes repeated `createSurface` calls for the same `surfaceId` idempotent
 */

import { renderMarkdown } from "@a2ui/markdown-it";
import {
  type ActionListener,
  type ActionPayload,
  Catalog,
  createFunctionImplementation,
  type FunctionImplementation,
  isValidUax31Identifier,
  type MarkdownRendererOptions,
  MessageProcessor,
  type MessageProcessorOptions,
  type ProcessableMessage,
  SurfaceModel,
} from "@a2ui/web_core";
import {
  basicCatalog,
  getMarkdownRenderer,
  injectBasicCatalogStyles,
  setMarkdownRenderer,
} from "@a2ui/web_core/catalogs/basic/v1";
import type { WebComponentImplementation } from "@a2ui/web_core/universal";
import { DynamicNumberSchema, DynamicValueSchema } from "@a2ui/web_core/v1_0";
import { z } from "zod";

export {
  basicCatalog,
  Catalog,
  getMarkdownRenderer,
  injectBasicCatalogStyles,
  MessageProcessor,
  renderMarkdown,
  setMarkdownRenderer,
  SurfaceModel,
  type ActionListener,
  type ActionPayload,
  type MarkdownRendererOptions,
  type MessageProcessorOptions,
  type ProcessableMessage,
  type WebComponentImplementation,
};

export const BASIC_CATALOG_ID =
  "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json" as const;

export const SUGUKURU_WORKFORCE_CATALOG_ID =
  "https://sugu-kuru.co.jp/a2ui/v1/workforce-catalog.json" as const;

export const PUBLIC_WORKFORCE_CATALOG_ID =
  "urn:japan-foreign-workforce-data:a2ui:v1:catalog" as const;

function escapeHtmlFallback(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * SSR- and DOMPurify-safe Markdown renderer backed by `@a2ui/markdown-it`.
 * Uses `@a2ui/markdown-it` (`markdown-it` + `DOMPurify`) whenever `window` is present,
 * and falls back to escaped HTML in pure Node/SSR environments without `window`.
 */
export async function safeRenderWorkforceMarkdown(
  value: string,
  options?: MarkdownRendererOptions,
): Promise<string> {
  if (!value) return "";
  if (typeof globalThis.window !== "undefined") {
    try {
      return await renderMarkdown(value, options);
    } catch {
      return escapeHtmlFallback(value);
    }
  }
  return escapeHtmlFallback(value);
}

let markdownInitialized = false;

/**
 * Wires `@a2ui/markdown-it` into `@a2ui/web_core`'s global Basic Catalog `Text` directive once.
 */
export function ensureWorkforceMarkdownRenderer(): void {
  if (markdownInitialized && getMarkdownRenderer()) {
    return;
  }
  setMarkdownRenderer(safeRenderWorkforceMarkdown);
  markdownInitialized = true;
}

/**
 * Safely injects `@a2ui/web_core` Basic Catalog CSS variables into `document` and optional `ShadowRoot`.
 * No-ops gracefully in Node SSR or minimal test DOMs lacking `CSSStyleSheet.replaceSync`.
 */
export function ensureBasicCatalogStyles(targetRoot?: Document | ShadowRoot | null): void {
  if (typeof document === "undefined") return;
  try {
    injectBasicCatalogStyles(targetRoot ?? undefined);
  } catch {
    // Graceful fallback for environments without Constructable Stylesheets
  }
}

// ==========================================================================
// Workforce v1.0 Domain Function Implementations
// ==========================================================================

const EqFunctionImpl: FunctionImplementation = createFunctionImplementation(
  {
    name: "eq",
    returnType: "boolean",
    description: "Strict equality comparison for declarative validation rules.",
    schema: z.object({
      left: DynamicValueSchema,
      right: DynamicValueSchema,
    }),
  },
  (args) => args.left === args.right,
);

const GteFunctionImpl: FunctionImplementation = createFunctionImplementation(
  {
    name: "gte",
    returnType: "boolean",
    description: "Greater-than-or-equal numeric comparison.",
    schema: z.object({
      left: DynamicNumberSchema,
      right: DynamicNumberSchema,
    }),
  },
  (args) => Number(args.left) >= Number(args.right),
);

const FormatYenFunctionImpl: FunctionImplementation = createFunctionImplementation(
  {
    name: "formatYen",
    returnType: "string",
    description: "Formats a numeric JPY amount with Japanese thousands separators.",
    schema: z.object({
      value: DynamicNumberSchema,
    }),
  },
  (args) => {
    const num = Number(args.value);
    return Number.isFinite(num) ? `${Math.round(num).toLocaleString("ja-JP")}円` : "—";
  },
);

const FormatPercentFunctionImpl: FunctionImplementation = createFunctionImplementation(
  {
    name: "formatPercent",
    returnType: "string",
    description: "Formats a 0..1 ratio as a percentage string.",
    schema: z.object({
      value: DynamicNumberSchema,
    }),
  },
  (args) => {
    const num = Number(args.value);
    return Number.isFinite(num) ? `${(num * 100).toFixed(1)}%` : "—";
  },
);

const ALLOWED_HEADING_PREFIXES = new Set(["# ", "## ", "### ", "#### ", "##### "]);

const FormatHeadingFunctionImpl: FunctionImplementation = createFunctionImplementation(
  {
    name: "formatHeading",
    returnType: "string",
    description: "Applies a Markdown heading prefix safely to bound Text h1..h5 values.",
    schema: z.object({
      prefix: DynamicValueSchema,
      value: DynamicValueSchema,
    }),
  },
  (args) => {
    const raw = args.value === null || args.value === undefined ? "" : String(args.value);
    if (!raw.trim()) return "";
    if (raw.trimStart().startsWith("#")) return raw;
    const prefix =
      typeof args.prefix === "string" && ALLOWED_HEADING_PREFIXES.has(args.prefix)
        ? args.prefix
        : "";
    return `${prefix}${raw}`;
  },
);

let cachedCatalogs: Catalog<WebComponentImplementation, FunctionImplementation>[] | null = null;

/**
 * Returns the 3 A2UI v1.0 `Catalog` instances needed to render every Workforce surface
 * across both `"sugukuru"` and `"public"` MCP editions:
 * 1. `BASIC_CATALOG_ID` (`https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json`)
 * 2. `SUGUKURU_WORKFORCE_CATALOG_ID` (`https://sugu-kuru.co.jp/a2ui/v1/workforce-catalog.json`)
 * 3. `PUBLIC_WORKFORCE_CATALOG_ID` (`urn:japan-foreign-workforce-data:a2ui:v1:catalog`)
 */
export function createWorkforceCatalogs(): Catalog<
  WebComponentImplementation,
  FunctionImplementation
>[] {
  if (cachedCatalogs) {
    return [...cachedCatalogs];
  }

  const mergedFunctions: FunctionImplementation[] = [
    ...Array.from(basicCatalog.functions.values()),
    EqFunctionImpl,
    GteFunctionImpl,
    FormatYenFunctionImpl,
    FormatPercentFunctionImpl,
    FormatHeadingFunctionImpl,
  ];

  const enrichedBasic = basicCatalog.copyWith({
    catalogId: BASIC_CATALOG_ID,
    functions: mergedFunctions,
  });

  const sugukuruDomainCatalog = enrichedBasic.copyWith({
    catalogId: SUGUKURU_WORKFORCE_CATALOG_ID,
    functions: mergedFunctions,
  });

  const publicDomainCatalog = enrichedBasic.copyWith({
    catalogId: PUBLIC_WORKFORCE_CATALOG_ID,
    functions: mergedFunctions,
  });

  cachedCatalogs = [enrichedBasic, sugukuruDomainCatalog, publicDomainCatalog];
  return [...cachedCatalogs];
}

// ==========================================================================
// Lossless Wire -> @a2ui/web_core@0.17.0 Normalizer
// ==========================================================================

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Converts kebab-case or arbitrary component identifiers into valid UAX #31 identifiers
 * required by `@a2ui/web_core@0.17.0` (`"surface-header"` -> `"surface_header"`, `"root"` -> `"root"`).
 */
export function sanitizeUax31Id(rawId: string): string {
  if (isValidUax31Identifier(rawId)) {
    return rawId;
  }
  const replaced = rawId.replace(/-/g, "_").replace(/[^\p{XID_Continue}]/gu, "_");
  if (!replaced) {
    return "_node";
  }
  if (isValidUax31Identifier(replaced)) {
    return replaced;
  }
  const prefixed = `_${replaced}`;
  return isValidUax31Identifier(prefixed) ? prefixed : "_node";
}

const HEADING_PREFIX_BY_VARIANT: Readonly<Record<string, string>> = {
  h1: "# ",
  h2: "## ",
  h3: "### ",
  h4: "#### ",
  h5: "##### ",
};

const VALID_BUTTON_VARIANTS = new Set(["default", "primary", "borderless"]);
const VALID_TEXT_VARIANTS = new Set(["body", "caption"]);

function normalizeDotPathBindings(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => normalizeDotPathBindings(item));
  }
  if (!isRecord(value)) {
    return value;
  }
  if (Object.keys(value).length === 1 && value["@path"] === ".") {
    return { "@path": "" };
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = normalizeDotPathBindings(v);
  }
  return out;
}

function normalizeMetadataEnvelope(
  rawMeta: unknown,
  extraMeta?: Record<string, unknown>,
): Record<string, unknown> | undefined {
  if (!isRecord(rawMeta) && !extraMeta) {
    return undefined;
  }
  const baseObj = isRecord(rawMeta) ? rawMeta : {};
  const existingExtensions: Record<string, unknown> = {};
  const looseFields: Record<string, unknown> = {};

  for (const [k, v] of Object.entries(baseObj)) {
    if (k === "extensions" && isRecord(v)) {
      for (const [extKey, extVal] of Object.entries(v)) {
        const safeExtKey = sanitizeUax31Id(extKey);
        existingExtensions[safeExtKey] = extVal;
      }
    } else {
      looseFields[k] = v;
    }
  }

  const existingSugukuru = isRecord(existingExtensions.sugukuru_workforce)
    ? existingExtensions.sugukuru_workforce
    : {};
  const mergedSugukuru: Record<string, unknown> = {
    ...existingSugukuru,
    ...looseFields,
    ...(extraMeta ?? {}),
  };

  const finalExtensions: Record<string, unknown> = {
    ...existingExtensions,
  };
  if (Object.keys(mergedSugukuru).length > 0) {
    finalExtensions.sugukuru_workforce = mergedSugukuru;
  }

  if (Object.keys(finalExtensions).length === 0) {
    return undefined;
  }

  return {
    extensions: finalExtensions,
  };
}

function normalizeComponentNode(rawComp: unknown): unknown {
  if (!isRecord(rawComp)) return rawComp;

  const comp = normalizeDotPathBindings(rawComp) as Record<string, unknown>;
  const next: Record<string, unknown> = { ...comp };
  const extraMeta: Record<string, unknown> = {};

  if (typeof next.id === "string") {
    if (next.id !== sanitizeUax31Id(next.id)) {
      extraMeta.originalId = next.id;
    }
    next.id = sanitizeUax31Id(next.id);
  }

  if (typeof next.child === "string") {
    next.child = sanitizeUax31Id(next.child);
  }

  if (Array.isArray(next.children)) {
    next.children = next.children.map((cid) =>
      typeof cid === "string" ? sanitizeUax31Id(cid) : cid,
    );
  } else if (isRecord(next.children) && typeof next.children.componentId === "string") {
    next.children = {
      ...next.children,
      componentId: sanitizeUax31Id(next.children.componentId),
    };
  }

  if (Array.isArray(next.tabs)) {
    next.tabs = next.tabs.map((tab) =>
      isRecord(tab) && typeof tab.child === "string"
        ? { ...tab, child: sanitizeUax31Id(tab.child) }
        : tab,
    );
  }

  if (typeof next.trigger === "string") {
    next.trigger = sanitizeUax31Id(next.trigger);
  }
  if (typeof next.content === "string" && next.component === "Modal") {
    next.content = sanitizeUax31Id(next.content);
  }

  // Map component `visible` binding -> `@accessibility.hidden` (`not(visible)`)
  if ("visible" in next) {
    const rawVisible = next.visible;
    delete next.visible;
    if (rawVisible !== undefined) {
      const hiddenExpr =
        typeof rawVisible === "boolean"
          ? !rawVisible
          : { "@call": "not", args: { value: rawVisible } };
      const existingAcc = isRecord(next["@accessibility"]) ? next["@accessibility"] : {};
      next["@accessibility"] = {
        ...existingAcc,
        hidden: hiddenExpr,
      };
    }
  }

  // Normalize Text heading variants (`h1..h5`) to Basic Catalog v1.0 (`body` | `caption`) + Markdown
  if (next.component === "Text" && typeof next.variant === "string") {
    const headingPrefix = HEADING_PREFIX_BY_VARIANT[next.variant];
    if (headingPrefix) {
      extraMeta.headingVariant = next.variant;
      if (typeof next.text === "string" && !next.text.trimStart().startsWith("#")) {
        next.text = `${headingPrefix}${next.text}`;
      } else if (isRecord(next.text) && next.text["@call"] !== "formatHeading") {
        next.text = {
          "@call": "formatHeading",
          args: {
            prefix: headingPrefix,
            value: next.text,
          },
        };
      }
      next.variant = "body";
    } else if (!VALID_TEXT_VARIANTS.has(next.variant)) {
      next.variant = "body";
    }
  }

  // Normalize Button `variant` & `disabled`
  if (next.component === "Button") {
    if (typeof next.variant === "string" && !VALID_BUTTON_VARIANTS.has(next.variant)) {
      extraMeta.buttonVariant = next.variant;
      next.variant = "default";
    }
    if ("disabled" in next) {
      const rawDisabled = next.disabled;
      delete next.disabled;
      if (rawDisabled !== undefined) {
        const enabledCondition =
          typeof rawDisabled === "boolean"
            ? !rawDisabled
            : { "@call": "not", args: { value: rawDisabled } };
        const disabledCheck = {
          condition: enabledCondition,
          message: "条件未充足のため実行できません。",
        };
        if (Array.isArray(next["@checks"])) {
          const serializedCond = JSON.stringify(enabledCondition);
          const alreadyPresent = next["@checks"].some(
            (rule) =>
              isRecord(rule) &&
              "condition" in rule &&
              JSON.stringify(rule.condition) === serializedCond,
          );
          if (!alreadyPresent) {
            next["@checks"] = [...next["@checks"], disabledCheck];
          }
        } else {
          next["@checks"] = [disabledCheck];
        }
      }
    }
  }

  // Normalize Slider `step` (increment size) -> `steps` (positive integer interval count >= 1)
  if (next.component === "Slider" && "step" in next) {
    const rawStep = next.step;
    delete next.step;
    if (
      next.steps === undefined &&
      typeof rawStep === "number" &&
      Number.isFinite(rawStep) &&
      rawStep > 0
    ) {
      const minVal = typeof next.min === "number" && Number.isFinite(next.min) ? next.min : 0;
      const maxVal = typeof next.max === "number" && Number.isFinite(next.max) ? next.max : 100;
      const span = Math.max(maxVal - minVal, rawStep);
      next.steps = Math.max(1, Math.round(span / rawStep));
    }
  }

  // Normalize `@checks` rules to strict `{ condition, message? }`
  if (Array.isArray(next["@checks"])) {
    next["@checks"] = next["@checks"]
      .filter((rule): rule is Record<string, unknown> => isRecord(rule) && "condition" in rule)
      .map((rule) => {
        const cleaned: Record<string, unknown> = {
          condition: rule.condition,
        };
        if (typeof rule.message === "string") {
          cleaned.message = rule.message;
        }
        return cleaned;
      });
  }

  // Normalize `@metadata` into strict `{ extensions: { sugukuru_workforce: ... } }`
  const normalizedMeta = normalizeMetadataEnvelope(
    next["@metadata"],
    Object.keys(extraMeta).length > 0 ? extraMeta : undefined,
  );
  if (normalizedMeta) {
    next["@metadata"] = normalizedMeta;
  } else {
    delete next["@metadata"];
  }

  return next;
}

/**
 * Normalizes an array of Workforce A2UI v1.0 wire messages into `@a2ui/web_core@0.17.0`
 * `ProcessableMessage[]` without losing bindings, actions, checks, or metadata.
 */
export function normalizeWorkforceMessagesForWebCore(
  messages: readonly unknown[],
): ProcessableMessage[] {
  const normalized: ProcessableMessage[] = [];

  for (const rawMsg of messages) {
    if (!isRecord(rawMsg)) continue;

    if (isRecord(rawMsg.updateComponents) && Array.isArray(rawMsg.updateComponents.components)) {
      normalized.push({
        ...rawMsg,
        version: typeof rawMsg.version === "string" ? rawMsg.version : "1.0",
        updateComponents: {
          ...rawMsg.updateComponents,
          components: rawMsg.updateComponents.components.map((comp) =>
            normalizeComponentNode(comp),
          ),
        },
      } as unknown as ProcessableMessage);
      continue;
    }

    normalized.push(rawMsg as unknown as ProcessableMessage);
  }

  return normalized;
}

/**
 * Applies a batch of A2UI v1.0 messages to a `MessageProcessor` idempotently:
 * if an incoming `createSurface` targets an already-mounted `surfaceId`, the previous
 * surface instance is cleanly deleted before creating the updated surface.
 *
 * Returns the active `SurfaceModel[]` list after processing.
 */
export function applyWorkforceMessages<T extends WebComponentImplementation = WebComponentImplementation>(
  processor: MessageProcessor<T>,
  messages: readonly unknown[],
): SurfaceModel<T>[] {
  if (!messages || messages.length === 0) {
    return Array.from(processor.getSurfaces().values());
  }

  const normalized = normalizeWorkforceMessagesForWebCore(messages);
  for (const msg of normalized) {
    const rawRec = msg as unknown as Record<string, unknown>;
    if (isRecord(rawRec) && isRecord(rawRec.createSurface)) {
      const surfaceId = rawRec.createSurface.surfaceId;
      if (typeof surfaceId === "string" && surfaceId && processor.getSurface(surfaceId)) {
        processor.processMessages([
          {
            version: "1.0",
            deleteSurface: { surfaceId },
          } as unknown as ProcessableMessage,
        ]);
      }
    }
    processor.processMessages([msg]);
  }

  return Array.from(processor.getSurfaces().values());
}

export interface WorkforceProcessorOptions {
  onAction?: ActionListener;
  processorOptions?: MessageProcessorOptions;
  targetRoot?: Document | ShadowRoot | null;
}

/**
 * 1-line factory creating a configured A2UI v1.0 `MessageProcessor` ready for
 * `@a2ui/react` (`<A2uiSurface surface={surface} />`) or `@a2ui/lit` (`<a2ui-surface .surface=${surface}>`).
 *
 * Accepts either a direct `ActionListener` callback or a `WorkforceProcessorOptions` object.
 */
export function createWorkforceMessageProcessor(
  init?: WorkforceProcessorOptions | ActionListener,
): MessageProcessor<WebComponentImplementation> {
  const opts: WorkforceProcessorOptions =
    typeof init === "function" ? { onAction: init } : (init ?? {});

  ensureWorkforceMarkdownRenderer();
  ensureBasicCatalogStyles(opts.targetRoot);

  return new MessageProcessor<WebComponentImplementation>(
    createWorkforceCatalogs(),
    opts.onAction,
    {
      version: "1.0",
      ...opts.processorOptions,
    },
  );
}

export interface WorkforceA2uiRuntime {
  readonly processor: MessageProcessor<WebComponentImplementation>;
  applyMessages: (messages: readonly unknown[]) => SurfaceModel<WebComponentImplementation>[];
  getSurfaces: () => SurfaceModel<WebComponentImplementation>[];
  getSurface: (surfaceId: string) => SurfaceModel<WebComponentImplementation> | undefined;
  clearSurfaces: () => void;
  dispose: () => void;
}

/**
 * Convenience runtime bundle wrapping `MessageProcessor` + `applyWorkforceMessages`.
 */
export function createWorkforceA2uiRuntime(
  init?: WorkforceProcessorOptions | ActionListener,
): WorkforceA2uiRuntime {
  const processor = createWorkforceMessageProcessor(init);
  return {
    processor,
    applyMessages: (messages) => applyWorkforceMessages(processor, messages),
    getSurfaces: () => Array.from(processor.getSurfaces().values()),
    getSurface: (surfaceId) => processor.getSurface(surfaceId),
    clearSurfaces: () => {
      for (const id of Array.from(processor.getSurfaces().keys())) {
        processor.processMessages([
          { version: "1.0", deleteSurface: { surfaceId: id } } as unknown as ProcessableMessage,
        ]);
      }
    },
    dispose: () => processor.dispose(),
  };
}
