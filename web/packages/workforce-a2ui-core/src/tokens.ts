/**
 * Sugukuru Agricultural Brand Design Tokens & CSS Variable Theme Helper for A2UI Surfaces.
 *
 * Aesthetic palette:
 * - Deep Forest Emerald (`#14532d` / `#166534`) — primary agricultural authority
 * - Warm Harvest Amber (`#b45309` / `#d97706`) — seasonal highlight & ROI accent
 * - Crisp Slate Surfaces (`#f8fafc` light / `#0f172a` dark) — legible data density
 */

export type SugukuruThemeMode = "light" | "dark";

export const SUGUKURU_BRAND_COLORS = {
  forest900: "#14532d",
  forest800: "#166534",
  forest700: "#15803d",
  forest100: "#dcfce7",
  forest50: "#f0fdf4",
  amber700: "#b45309",
  amber600: "#d97706",
  amber100: "#fef3c7",
  amber50: "#fffbeb",
  crimson700: "#b91c1c",
  crimson50: "#fef2f2",
  slate950: "#020617",
  slate900: "#0f172a",
  slate800: "#1e293b",
  slate700: "#334155",
  slate600: "#475569",
  slate200: "#e2e8f0",
  slate100: "#f1f5f9",
  slate50: "#f8fafc",
  white: "#ffffff",
} as const;

export const SUGUKURU_A2UI_CSS_VARS: Readonly<
  Record<SugukuruThemeMode, Readonly<Record<`--${string}`, string>>>
> = {
  light: {
    "--sugukuru-brand-primary": SUGUKURU_BRAND_COLORS.forest900,
    "--sugukuru-brand-primary-hover": SUGUKURU_BRAND_COLORS.forest800,
    "--sugukuru-brand-primary-soft": SUGUKURU_BRAND_COLORS.forest50,
    "--sugukuru-brand-accent": SUGUKURU_BRAND_COLORS.amber700,
    "--sugukuru-brand-accent-soft": SUGUKURU_BRAND_COLORS.amber50,
    "--sugukuru-surface-bg": SUGUKURU_BRAND_COLORS.white,
    "--sugukuru-surface-muted": SUGUKURU_BRAND_COLORS.slate50,
    "--sugukuru-surface-elevated": SUGUKURU_BRAND_COLORS.white,
    "--sugukuru-border-subtle": SUGUKURU_BRAND_COLORS.slate200,
    "--sugukuru-text-primary": SUGUKURU_BRAND_COLORS.slate900,
    "--sugukuru-text-secondary": SUGUKURU_BRAND_COLORS.slate600,
    "--sugukuru-status-danger": SUGUKURU_BRAND_COLORS.crimson700,
    "--sugukuru-status-danger-bg": SUGUKURU_BRAND_COLORS.crimson50,
    "--sugukuru-radius-card": "12px",
    "--sugukuru-radius-control": "8px",
    "--sugukuru-font-sans":
      '"Noto Sans JP", "Hiragino Kaku Gothic ProN", "Yu Gothic UI", system-ui, sans-serif',
    // Exact @a2ui/web_core v1.0 Basic Catalog CSS custom properties
    "--a2ui-color-background": SUGUKURU_BRAND_COLORS.slate50,
    "--a2ui-color-on-background": SUGUKURU_BRAND_COLORS.slate900,
    "--a2ui-color-primary": SUGUKURU_BRAND_COLORS.forest900,
    "--a2ui-color-on-primary": SUGUKURU_BRAND_COLORS.white,
    "--a2ui-color-secondary": "#f1f5f9",
    "--a2ui-color-secondary-hover": "#e2e8f0",
    "--a2ui-color-on-secondary": "#0f172a",
    "--a2ui-button-background": "#f8fafc",
    "--a2ui-button-border": "1px solid #cbd5e1",
    "--a2ui-button-font-weight": "600",
    "--a2ui-color-surface": SUGUKURU_BRAND_COLORS.white,
    "--a2ui-color-surface-container": SUGUKURU_BRAND_COLORS.slate50,
    "--a2ui-color-on-surface": SUGUKURU_BRAND_COLORS.slate900,
    "--a2ui-color-border": SUGUKURU_BRAND_COLORS.slate200,
    "--a2ui-color-outline": SUGUKURU_BRAND_COLORS.slate200,
    "--a2ui-color-input": SUGUKURU_BRAND_COLORS.white,
    "--a2ui-color-on-input": SUGUKURU_BRAND_COLORS.slate900,
    "--a2ui-color-error": SUGUKURU_BRAND_COLORS.crimson700,
    "--a2ui-border-radius": "10px",
    "--a2ui-font-family":
      '"Noto Sans JP", "Hiragino Kaku Gothic ProN", "Yu Gothic UI", system-ui, sans-serif',
    "--a2ui-font-family-title":
      '"Noto Sans JP", "Hiragino Kaku Gothic ProN", "Yu Gothic UI", system-ui, sans-serif',
  },
  dark: {
    "--sugukuru-brand-primary": "#22c55e",
    "--sugukuru-brand-primary-hover": "#16a34a",
    "--sugukuru-brand-primary-soft": "rgba(20, 83, 45, 0.35)",
    "--sugukuru-brand-accent": "#f59e0b",
    "--sugukuru-brand-accent-soft": "rgba(180, 83, 9, 0.25)",
    "--sugukuru-surface-bg": SUGUKURU_BRAND_COLORS.slate900,
    "--sugukuru-surface-muted": SUGUKURU_BRAND_COLORS.slate950,
    "--sugukuru-surface-elevated": SUGUKURU_BRAND_COLORS.slate800,
    "--sugukuru-border-subtle": SUGUKURU_BRAND_COLORS.slate700,
    "--sugukuru-text-primary": SUGUKURU_BRAND_COLORS.slate50,
    "--sugukuru-text-secondary": "#94a3b8",
    "--sugukuru-status-danger": "#f87171",
    "--sugukuru-status-danger-bg": "rgba(185, 28, 28, 0.25)",
    "--sugukuru-radius-card": "12px",
    "--sugukuru-radius-control": "8px",
    "--sugukuru-font-sans":
      '"Noto Sans JP", "Hiragino Kaku Gothic ProN", "Yu Gothic UI", system-ui, sans-serif',
    // Exact @a2ui/web_core v1.0 Basic Catalog CSS custom properties
    "--a2ui-color-background": SUGUKURU_BRAND_COLORS.slate950,
    "--a2ui-color-on-background": SUGUKURU_BRAND_COLORS.slate50,
    "--a2ui-color-primary": "#22c55e",
    "--a2ui-color-on-primary": SUGUKURU_BRAND_COLORS.slate950,
    "--a2ui-color-secondary": "#1e293b",
    "--a2ui-color-secondary-hover": "#334155",
    "--a2ui-color-on-secondary": "#f8fafc",
    "--a2ui-button-background": "#1e293b",
    "--a2ui-button-border": "1px solid #475569",
    "--a2ui-button-font-weight": "600",
    "--a2ui-color-surface": SUGUKURU_BRAND_COLORS.slate900,
    "--a2ui-color-surface-container": SUGUKURU_BRAND_COLORS.slate800,
    "--a2ui-color-on-surface": SUGUKURU_BRAND_COLORS.slate50,
    "--a2ui-color-border": SUGUKURU_BRAND_COLORS.slate700,
    "--a2ui-color-outline": SUGUKURU_BRAND_COLORS.slate700,
    "--a2ui-color-input": SUGUKURU_BRAND_COLORS.slate800,
    "--a2ui-color-on-input": SUGUKURU_BRAND_COLORS.slate50,
    "--a2ui-color-error": "#f87171",
    "--a2ui-border-radius": "10px",
    "--a2ui-font-family":
      '"Noto Sans JP", "Hiragino Kaku Gothic ProN", "Yu Gothic UI", system-ui, sans-serif',
    "--a2ui-font-family-title":
      '"Noto Sans JP", "Hiragino Kaku Gothic ProN", "Yu Gothic UI", system-ui, sans-serif',
  },
} as const;

export interface StylableElementLike {
  style: {
    setProperty(property: string, value: string): void;
  };
  setAttribute?(qualifiedName: string, value: string): void;
  classList?: {
    add(...tokens: string[]): void;
    remove(...tokens: string[]): void;
  };
}

/**
 * Applies Sugukuru & A2UI Basic Catalog CSS custom properties onto a host DOM element
 * (e.g. React wrapper `<div>` or Lit `<sugukuru-workforce-surface>` host).
 */
export function applySugukuruTheme(
  el: StylableElementLike | null | undefined,
  mode: SugukuruThemeMode = "light",
): Record<string, string> {
  const vars = SUGUKURU_A2UI_CSS_VARS[mode];
  if (el) {
    for (const [prop, value] of Object.entries(vars)) {
      el.style.setProperty(prop, value);
    }
    if (typeof el.setAttribute === "function") {
      el.setAttribute("data-sugukuru-theme", mode);
    }
    if (el.classList) {
      el.classList.remove(mode === "dark" ? "a2ui-light" : "a2ui-dark");
      el.classList.add(mode === "dark" ? "a2ui-dark" : "a2ui-light");
    }
  }
  return { ...vars };
}

/**
 * Renders the theme variables and hidden-element rule as a CSS string
 * (suitable for Shadow DOM `<style>` or global style injection).
 */
export function buildSugukuruThemeCssText(
  selector = ":host, [data-sugukuru-theme]",
  mode: SugukuruThemeMode = "light",
): string {
  const entries = Object.entries(SUGUKURU_A2UI_CSS_VARS[mode])
    .map(([k, v]) => `  ${k}: ${v};`)
    .join("\n");
  const scopedHiddenSelector = selector
    .split(",")
    .map((part) => `${part.trim()} [aria-hidden="true"][inert]`)
    .join(", ");
  return `${selector} {\n${entries}\n}\n${scopedHiddenSelector} {\n  display: none !important;\n}`;
}
