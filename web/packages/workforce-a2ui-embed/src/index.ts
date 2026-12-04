/**
 * `@sugukuru/workforce-a2ui-embed` — 1-Tag Embeddable `<sugukuru-workforce-surface>` Web Component
 *
 * Importing this entrypoint registers both `<a2ui-surface>` (`@a2ui/lit@0.17.0`) and
 * `<sugukuru-workforce-surface>` (`SugukuruWorkforceSurface`), and re-exports the core
 * A2UI v1.0 client, NFKC Zero-PII guard, statutory guards, theme tokens, and WebMCP helpers.
 */

export {
  A2UI_SURFACE_ELEMENT_CTOR,
  DEFAULT_EMBED_ENDPOINT,
  DEFAULT_EMBED_HOURLY_RATE,
  DEFAULT_EMBED_PREFECTURE,
  DEFAULT_EMBED_TOOL,
  defineSugukuruWorkforceSurface,
  SUGUKURU_SURFACE_TAG,
  SugukuruWorkforceSurface,
  type SugukuruA2uiActionEventDetail,
  type SugukuruA2uiErrorEventDetail,
} from "./sugukuru-workforce-surface.js";

export { A2uiSurface, type LitComponentApi } from "@a2ui/lit";

export {
  ALL_47_PREFECTURES,
  applySugukuruTheme,
  applyWorkforceMessages,
  assertZeroPii,
  BASIC_CATALOG_ID,
  buildSugukuruThemeCssText,
  containsPii,
  containsPiiInValue,
  createWorkforceA2uiRuntime,
  createWorkforceMessageProcessor,
  detectPiiInText,
  DISPATCH_CHANGE_14D_NOTICE,
  DOMESTIC_TRANSFER_PRE_APPROVAL_NOTICE,
  evaluateMinWageCompliance,
  FY2026_PREFECTURE_MIN_WAGES,
  FY2026_SUBSIDY_DISCLAIMER,
  getPrefectureMinWage2026,
  getWorkforcePreset,
  PUBLIC_WORKFORCE_CATALOG_ID,
  registerWorkforceWebMcpTools,
  ROSHI_KYOTEI_NOTICE,
  SUGUKURU_A2UI_CSS_VARS,
  SUGUKURU_BRAND_COLORS,
  SUGUKURU_WORKFORCE_CATALOG_ID,
  WORKFORCE_EXPERIENCE_PRESETS,
  WORKFORCE_PRESET_LIST,
  WorkforceA2uiClient,
  WorkforceA2uiHttpError,
  ZeroPiiViolationError,
  type A2uiWireActionMessage,
  type A2uiWireActionPayload,
  type A2uiWireMessage,
  type SugukuruThemeMode,
  type WorkforceA2uiClientOptions,
  type WorkforceExperiencePreset,
  type WorkforcePresetId,
  type WorkforcePresetToolName,
  type WorkforceWebMcpRegistration,
} from "@sugukuru/workforce-a2ui-core";
