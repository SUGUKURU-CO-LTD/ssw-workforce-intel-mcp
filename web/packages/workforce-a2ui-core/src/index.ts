/**
 * `@sugukuru/workforce-a2ui-core` — Barrel Exports
 *
 * Shared A2UI v1.0 runtime (`@a2ui/web_core@0.17.0` + `@a2ui/markdown-it@0.2.5`),
 * NFKC Zero-PII airlock, FY2026 statutory compliance guards, Sugukuru design tokens,
 * race-guarded HTTP/SSE client, and 2026 W3C/Chromium WebMCP bridge.
 */

export {
  applyWorkforceMessages,
  BASIC_CATALOG_ID,
  basicCatalog,
  Catalog,
  createWorkforceA2uiRuntime,
  createWorkforceCatalogs,
  createWorkforceMessageProcessor,
  ensureBasicCatalogStyles,
  ensureWorkforceMarkdownRenderer,
  getMarkdownRenderer,
  injectBasicCatalogStyles,
  MessageProcessor,
  normalizeWorkforceMessagesForWebCore,
  PUBLIC_WORKFORCE_CATALOG_ID,
  renderMarkdown,
  safeRenderWorkforceMarkdown,
  sanitizeUax31Id,
  setMarkdownRenderer,
  SUGUKURU_WORKFORCE_CATALOG_ID,
  SurfaceModel,
  type ActionListener,
  type ActionPayload,
  type MarkdownRendererOptions,
  type MessageProcessorOptions,
  type ProcessableMessage,
  type WebComponentImplementation,
  type WorkforceA2uiRuntime,
  type WorkforceProcessorOptions,
} from "./a2ui-runtime.js";

export {
  A2UI_WIRE_MIME_TYPE,
  A2UI_WIRE_VERSION,
  extractSseDataPayloads,
  toWireActionMessage,
  WorkforceA2uiClient,
  WorkforceA2uiHttpError,
  type A2uiWireActionMessage,
  type A2uiWireActionPayload,
  type A2uiWireMessage,
  type FetchSurfaceOptions,
  type SendActionOptions,
  type StreamAgentPromptOptions,
  type WorkforceA2uiClientOptions,
} from "./client.js";

export {
  assertZeroPii,
  containsPii,
  containsPiiInValue,
  detectPiiInText,
  MAX_PII_RECURSION_DEPTH,
  PII_PATTERNS,
  ZeroPiiViolationError,
  type PiiDetectionResult,
  type PiiPatternName,
} from "./pii-guard.js";

export {
  ALL_47_PREFECTURES,
  createHarvestLeadtimeDefaultArguments,
  DISPATCH_CHANGE_14D_NOTICE,
  DOMESTIC_TRANSFER_PRE_APPROVAL_NOTICE,
  evaluateMinWageCompliance,
  FY2026_PREFECTURE_MIN_WAGE_EFFECTIVE_FROM,
  FY2026_PREFECTURE_MIN_WAGES,
  FY2026_SUBSIDY_DISCLAIMER,
  getPrefectureMinWage2026,
  getPrefectureMinWageEffectiveFrom2026,
  getTodayJstIso,
  getWorkforcePreset,
  ROSHI_KYOTEI_NOTICE,
  WORKFORCE_EXPERIENCE_PRESETS,
  WORKFORCE_PRESET_LIST,
  type MinWageComplianceAssessment,
  type WorkforceExperiencePreset,
  type WorkforcePresetId,
  type WorkforcePresetToolName,
} from "./statutory-guards.js";

export {
  applySugukuruTheme,
  buildSugukuruThemeCssText,
  SUGUKURU_A2UI_CSS_VARS,
  SUGUKURU_BRAND_COLORS,
  type StylableElementLike,
  type SugukuruThemeMode,
} from "./tokens.js";

export {
  createWorkforceWebMcpToolDefinitions,
  registerWorkforceWebMcpTools,
  resolveBrowserModelContext,
  type RegisterWorkforceWebMcpOptions,
  type WebMcpHostDocumentLike,
  type WebMcpHostNavigatorLike,
  type WebMcpModelContext,
  type WebMcpToolAnnotations,
  type WebMcpToolDefinition,
  type WorkforceWebMcpRegistration,
} from "./webmcp.js";
