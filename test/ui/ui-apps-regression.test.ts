/**
 * Phase 1 リグレッションテスト:
 * - src/http-security.ts の CORS / Origin / Bearer 検証 / レート制限
 * - src/ui/market-map.html の recommendations ペイロード処理（Audit Bug #2）
 * - src/ui/intel-command.html の v1/v2 支部候補ペイロード処理（Audit Bug #1）
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it } from "vitest";
import {
  CORS_ALLOW_HEADERS,
  CORS_ALLOW_METHODS,
  CORS_EXPOSE_HEADERS,
  CORS_MAX_AGE,
  DEFAULT_ALLOWED_ORIGINS,
  appendVaryOrigin,
  checkRateLimit,
  createCorsPreflightResponse,
  isAllowedOrigin,
  resetRateLimitStore,
  verifyBearerToken,
  withCorsHeaders,
} from "../../src/http-security.js";
import { isAllowedOrigin as mcpHttpIsAllowedOrigin } from "../../src/mcp-http.js";

const UI_DIR = resolve(import.meta.dirname ?? ".", "../../src/ui");

const FORBIDDEN_PATTERNS = [
  "Sugukuru",
  "スグクル",
  "case_create",
  "drapt",
  "SugukuruOS",
  "sugukuru-data",
  "sugukuru-contracts",
] as const;

function readUi(file: string): string {
  return readFileSync(resolve(UI_DIR, file), "utf-8");
}

function extractInlineScript(html: string): string {
  const match = html.match(/<script[^>]*>([\s\S]*?)<\/script>/i);
  if (!match?.[1]) {
    throw new Error("Expected inline <script> block in HTML");
  }
  return match[1];
}

interface MockElement {
  id: string;
  tagName: string;
  className: string;
  textContent: string;
  innerHTML: string;
  style: Record<string, string>;
  dataset: Record<string, string>;
  attributes: Record<string, string>;
  children: MockElement[];
  options: Array<{ value: string; textContent: string }>;
  value: string;
  disabled: boolean;
  title: string;
  firstChild: MockElement | null;
  classList: {
    add: (cls: string) => void;
    remove: (cls: string) => void;
    toggle: (cls: string, force?: boolean) => void;
    contains: (cls: string) => boolean;
  };
  setAttribute: (name: string, val: string) => void;
  getAttribute: (name: string) => string | null;
  appendChild: (child: MockElement) => MockElement;
  removeChild: (child: MockElement) => MockElement;
  addEventListener: (event: string, handler: (...args: unknown[]) => void) => void;
  getBoundingClientRect: () => { width: number; height: number; left: number; top: number };
  querySelectorAll: (selector: string) => MockElement[];
  querySelector: (selector: string) => MockElement | null;
  scrollIntoView: () => void;
  dispatch: (event: string, payload?: unknown) => void;
}

function createMockElement(tagName = "div", id = ""): MockElement {
  const classes = new Set<string>();
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  let innerHtmlValue = "";

  const el: MockElement = {
    id,
    tagName: tagName.toUpperCase(),
    className: "",
    textContent: "",
    get innerHTML() {
      return innerHtmlValue;
    },
    set innerHTML(val: string) {
      innerHtmlValue = String(val);
      if (innerHtmlValue === "") {
        el.children = [];
      }
    },
    style: {},
    dataset: {},
    attributes: {},
    children: [],
    options: [],
    value: "",
    disabled: false,
    title: "",
    get firstChild() {
      return el.children[0] ?? null;
    },
    classList: {
      add(cls: string) {
        classes.add(cls);
        el.className = [...classes].join(" ");
      },
      remove(cls: string) {
        classes.delete(cls);
        el.className = [...classes].join(" ");
      },
      toggle(cls: string, force?: boolean) {
        const shouldAdd = force ?? !classes.has(cls);
        if (shouldAdd) classes.add(cls);
        else classes.delete(cls);
        el.className = [...classes].join(" ");
      },
      contains(cls: string) {
        return classes.has(cls);
      },
    },
    setAttribute(name: string, val: string) {
      el.attributes[name] = String(val);
      if (name === "class") {
        classes.clear();
        for (const c of String(val).split(/\s+/).filter(Boolean)) classes.add(c);
        el.className = String(val);
      }
    },
    getAttribute(name: string) {
      return el.attributes[name] ?? null;
    },
    appendChild(child: MockElement) {
      el.children.push(child);
      if (child.tagName === "OPTION") {
        el.options.push({ value: child.value, textContent: child.textContent });
      }
      return child;
    },
    removeChild(child: MockElement) {
      const idx = el.children.indexOf(child);
      if (idx >= 0) el.children.splice(idx, 1);
      return child;
    },
    addEventListener(event: string, handler: (...args: unknown[]) => void) {
      const list = listeners.get(event) ?? [];
      list.push(handler);
      listeners.set(event, list);
    },
    getBoundingClientRect() {
      return { width: 560, height: 400, left: 0, top: 0 };
    },
    querySelectorAll() {
      return [];
    },
    querySelector() {
      return null;
    },
    scrollIntoView() {
      /* noop */
    },
    dispatch(event: string, payload?: unknown) {
      for (const h of listeners.get(event) ?? []) {
        h(payload);
      }
    },
  };
  return el;
}

function createMockDom(ids: string[]) {
  const byId = new Map<string, MockElement>();
  for (const id of ids) {
    byId.set(id, createMockElement("div", id));
  }

  const documentElement = createMockElement("html");
  const body = createMockElement("body");

  const doc = {
    documentElement,
    body,
    getElementById(id: string) {
      let el = byId.get(id);
      if (!el) {
        el = createMockElement("div", id);
        byId.set(id, el);
      }
      return el;
    },
    createElement(tag: string) {
      return createMockElement(tag);
    },
    createElementNS(_ns: string, tag: string) {
      return createMockElement(tag);
    },
    querySelectorAll() {
      return [];
    },
    addEventListener() {
      /* noop */
    },
  };

  const win: Record<string, unknown> = {
    innerWidth: 1024,
    innerHeight: 768,
    addEventListener() {
      /* noop */
    },
  };
  win.parent = win;

  return {
    byId,
    context: {
      document: doc,
      window: win,
      getComputedStyle: () => ({ getPropertyValue: () => "" }),
      requestAnimationFrame: (cb: () => void) => {
        cb();
        return 1;
      },
      cancelAnimationFrame: () => {},
      setTimeout,
      clearTimeout,
      console,
    },
  };
}

function runUiScriptInSandbox(
  html: string,
  ids: string[],
  postHookExpression: string,
): { result: unknown; byId: Map<string, MockElement> } {
  const rawScript = extractInlineScript(html);
  // テスト環境では動的 import("@modelcontextprotocol/ext-apps") をフォールバックパスへ誘導し、init() の完了を待つ
  const patched = rawScript
    .replace(
      /await\s+import\(\s*["']@modelcontextprotocol\/ext-apps["']\s*\)/g,
      'await Promise.reject(new Error("test-fallback"))',
    )
    .replace(/\binit\(\);\s*$/, "await init();");
  const { byId, context } = createMockDom(ids);
  const wrapped = `(async () => {\n${patched}\nreturn (${postHookExpression});\n})()`;
  const promise = runInNewContext(wrapped, context);
  return { result: promise, byId };
}

afterEach(() => {
  resetRateLimitStore();
});

describe("src/http-security.ts", () => {
  it("DEFAULT_ALLOWED_ORIGINS が既存 6 オリジン + sugu-kuru 2 オリジンを含む", () => {
    expect(DEFAULT_ALLOWED_ORIGINS).toEqual(
      expect.arrayContaining([
        "https://claude.ai",
        "https://claude.com",
        "https://chatgpt.com",
        "https://chat.openai.com",
        "https://platform.openai.com",
        "https://gemini.google.com",
        "https://sugu-kuru.co.jp",
        "https://portal.sugu-kuru.co.jp",
      ]),
    );
  });

  it("isAllowedOrigin が許可オリジンを通過させ、不正オリジンを拒否する（mcp-http 再エクスポート含む）", () => {
    for (const allowed of [
      "https://sugu-kuru.co.jp",
      "https://portal.sugu-kuru.co.jp",
      "https://claude.ai",
      "https://chatgpt.com",
      "https://gemini.google.com",
      "http://localhost:3000",
      "http://127.0.0.1:8081",
    ]) {
      expect(isAllowedOrigin(allowed)).toBe(true);
      expect(mcpHttpIsAllowedOrigin(allowed)).toBe(true);
    }

    for (const blocked of [
      "https://evil.example.com",
      "https://sugu-kuru.co.jp.evil.com",
      "http://sugu-kuru.co.jp",
      "",
    ]) {
      expect(isAllowedOrigin(blocked)).toBe(false);
      expect(mcpHttpIsAllowedOrigin(blocked)).toBe(false);
    }
  });

  it("verifyBearerToken が有効なトークンのみ true を返し、不正・空トークンを拒否する", () => {
    expect(verifyBearerToken("Bearer secret-token-123", "secret-token-123")).toBe(true);
    expect(verifyBearerToken("Bearer wrong-token", "secret-token-123")).toBe(false);
    expect(verifyBearerToken("secret-token-123", "secret-token-123")).toBe(false);
    expect(verifyBearerToken("Bearer ", "secret-token-123")).toBe(false);
    expect(verifyBearerToken("", "secret-token-123")).toBe(false);
    expect(verifyBearerToken("Bearer ", "")).toBe(false);
  });

  it("createCorsPreflightResponse が許可オリジンに 204 と必須 CORS ヘッダーを返す", () => {
    const res = createCorsPreflightResponse("https://portal.sugu-kuru.co.jp");
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://portal.sugu-kuru.co.jp");
    expect(res.headers.get("access-control-allow-methods")).toBe(CORS_ALLOW_METHODS);
    expect(res.headers.get("access-control-allow-headers")).toBe(CORS_ALLOW_HEADERS);
    expect(res.headers.get("access-control-expose-headers")).toBe(CORS_EXPOSE_HEADERS);
    expect(res.headers.get("access-control-max-age")).toBe(CORS_MAX_AGE);
    expect(res.headers.get("vary")).toContain("Origin");

    const blockedRes = createCorsPreflightResponse("https://evil.example.com");
    expect(blockedRes.status).toBe(204);
    expect(blockedRes.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("withCorsHeaders と appendVaryOrigin が適切にヘッダーを付与する", () => {
    const base = new Response("ok", { status: 200, headers: { Vary: "Accept-Encoding" } });
    const withCors = withCorsHeaders(base, "https://sugu-kuru.co.jp");
    expect(withCors.headers.get("access-control-allow-origin")).toBe("https://sugu-kuru.co.jp");
    expect(withCors.headers.get("access-control-expose-headers")).toBe(CORS_EXPOSE_HEADERS);
    expect(withCors.headers.get("vary")).toBe("Accept-Encoding, Origin");

    const headers = new Headers({ Vary: "Origin" });
    appendVaryOrigin(headers);
    expect(headers.get("vary")).toBe("Origin");

    const untouched = withCorsHeaders(new Response("ok"), "https://evil.example.com");
    expect(untouched.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("checkRateLimit と resetRateLimitStore が正しく制限・初期化される", () => {
    const prevMax = process.env.MCP_RATE_LIMIT_MAX;
    const prevWin = process.env.MCP_RATE_LIMIT_WINDOW_MS;
    process.env.MCP_RATE_LIMIT_MAX = "2";
    process.env.MCP_RATE_LIMIT_WINDOW_MS = "60000";
    try {
      expect(checkRateLimit("203.0.113.1").allowed).toBe(true);
      expect(checkRateLimit("203.0.113.1").allowed).toBe(true);
      const blocked = checkRateLimit("203.0.113.1");
      expect(blocked.allowed).toBe(false);
      expect(blocked.retryAfterSec).toBeGreaterThanOrEqual(1);

      resetRateLimitStore();
      expect(checkRateLimit("203.0.113.1").allowed).toBe(true);
    } finally {
      if (prevMax === undefined) delete process.env.MCP_RATE_LIMIT_MAX;
      else process.env.MCP_RATE_LIMIT_MAX = prevMax;
      if (prevWin === undefined) delete process.env.MCP_RATE_LIMIT_WINDOW_MS;
      else process.env.MCP_RATE_LIMIT_WINDOW_MS = prevWin;
    }
  });
});

describe("src/ui/market-map.html regression (Audit Bug #2)", () => {
  const html = readUi("market-map.html");

  it("禁止文字列・eval・fetch・外部 CDN を含まない", () => {
    const lower = html.toLowerCase();
    for (const pattern of FORBIDDEN_PATTERNS) {
      expect(lower).not.toContain(pattern.toLowerCase());
    }
    expect(html).not.toMatch(/\beval\s*\(/);
    expect(html).not.toMatch(/\bfetch\s*\(/);
    expect(html).not.toContain("importmap");
    expect(html).not.toContain("cdn.jsdelivr.net");
  });

  it("intel_recommend_target_regions の data.recommendations を正規化して地図・バッジ・出典を描画する", async () => {
    expect(html).toContain("Array.isArray(data.recommendations)");

    const { result, byId } = runUiScriptInSandbox(
      html,
      [
        "loading",
        "error-msg",
        "industry-badge",
        "attribution",
        "legend-title",
        "map-area",
        "map-svg",
        "tooltip",
        "tt-name",
        "tt-metric-label",
        "tt-score",
        "tt-extra",
        "case-panel",
        "panel-pref-name",
        "panel-gap-info",
        "btn-create-case",
        "case-action-note",
      ],
      `(() => {
        app.ontoolresult({
          structuredContent: {
            industry: "農業",
            recommendations: [
              {
                prefecture: "鹿児島県",
                gapScore: 84.5,
                priority: "high",
                reasons: ["農業産出額が大きい", "支援機関密度が低い"],
                estimatedDemand: 420
              },
              {
                prefecture: "茨城県",
                gapScore: 76.2,
                priority: "medium",
                reasons: ["季節需要が高い"],
                estimatedDemand: 310
              }
            ],
            attribution: {
              source: "Workforce Intel（出入国在留管理庁・農林水産省データ合成）",
              asOf: "2026-06-30"
            }
          }
        });
        const kagoTile = document.getElementById("map-svg").children.find(
          (el) => el.getAttribute("data-pref") === "鹿児島県"
        );
        return {
          regionData,
          industryBadge: document.getElementById("industry-badge").textContent,
          attributionText: document.getElementById("attribution").textContent,
          kagoAria: kagoTile?.getAttribute("aria-label") ?? "",
          kagoFill: kagoTile?.children[0]?.getAttribute("fill") ?? ""
        };
      })()`,
    );

    const outcome = (await result) as {
      regionData: Array<{
        prefecture: string;
        gapScore: number;
        laborGap: number;
        priority?: string;
        rationale: string;
      }>;
      industryBadge: string;
      attributionText: string;
      kagoAria: string;
      kagoFill: string;
    };

    expect(outcome.regionData).toHaveLength(2);
    expect(outcome.regionData[0]).toMatchObject({
      prefecture: "鹿児島県",
      gapScore: 84.5,
      laborGap: 420,
      priority: "high",
      rationale: "農業産出額が大きい / 支援機関密度が低い",
    });
    expect(outcome.industryBadge).toBe("農業");
    expect(outcome.attributionText).toContain("出入国在留管理庁");
    expect(outcome.kagoAria).toContain("鹿児島県");
    expect(outcome.kagoAria).toContain("84.5");
    expect(outcome.kagoFill).not.toBe("#e2e8f0");
    expect(byId.get("legend-title")?.textContent).toBe("Gap Score");
  });
});

describe("src/ui/intel-command.html regression (Audit Bug #1)", () => {
  const html = readUi("intel-command.html");

  it("禁止文字列・eval・fetch・外部 CDN を含まない", () => {
    const lower = html.toLowerCase();
    for (const pattern of FORBIDDEN_PATTERNS) {
      expect(lower).not.toContain(pattern.toLowerCase());
    }
    expect(html).not.toMatch(/\beval\s*\(/);
    expect(html).not.toMatch(/\bfetch\s*\(/);
    expect(html).not.toContain("importmap");
    expect(html).not.toContain("cdn.jsdelivr.net");
  });

  it("v1 (branchScore + breakdown) と v2 (totalScore + axisScores) の両方を正常描画・色分けする", async () => {
    const ids = [
      "loading-overlay",
      "loading-text",
      "degraded-badge",
      "industry-selector",
      "center-title",
      "kpi-total-quota",
      "kpi-current",
      "kpi-remaining",
      "kpi-util-rate",
      "kpi-branches",
      "last-updated",
      "period-badge",
      "quota-cards",
      "branch-cards",
      "map-svg",
      "map-fallback",
      "map-container",
      "map-tooltip",
      "tt-pref",
      "tt-rows",
      "tt-note",
      "legend-items",
    ];

    const { result } = runUiScriptInSandbox(
      html,
      ids,
      `(() => {
        // 1. v1 payload (without methodology and with one candidate missing priority)
        app.ontoolresult({
          structuredContent: {
            industry: "農業",
            candidates: [
              {
                prefecture: "熊本県",
                branchScore: 81.4,
                breakdown: {
                  supportOrgGapScore: 88,
                  laborGapScore: 79,
                  jobOpeningScore: 76,
                  quotaHeadroomScore: 82
                },
                reasons: ["支援機関密度が全国平均比で低い"]
              },
              {
                prefecture: "宮崎県",
                branchScore: 64.0,
                priority: "watch",
                breakdown: {
                  supportOrgGapScore: 70,
                  laborGapScore: 60,
                  jobOpeningScore: 62,
                  quotaHeadroomScore: 65
                },
                reasons: ["畜産・園芸の労働需要が高い"]
              }
            ]
          }
        });
        const v1CardsHtml = document.getElementById("branch-cards").children.map((c) => c.innerHTML);
        const v1Kpi = document.getElementById("kpi-branches").textContent;
        const v1KumaTile = document.getElementById("map-svg").children.find(
          (el) => el.getAttribute("data-pref") === "熊本県"
        );
        const v1KumaFill = v1KumaTile?.children[0]?.getAttribute("fill") ?? "";
        const v1KumaBadge = getTileMetricBadge("熊本県");
        renderTooltipContent("熊本県");
        const v1TooltipHtml = document.getElementById("tt-rows").innerHTML;

        // 2. v2 payload (totalScore + axisScores)
        app.ontoolresult({
          structuredContent: {
            industry: "農業",
            methodology: "v2-7axis",
            candidates: [
              {
                prefecture: "鹿児島県",
                totalScore: 86.2,
                priority: "immediate",
                axisScores: {
                  demandIntensity: 90,
                  industryScale: 85,
                  supplyShortage: 88,
                  supportShortage: 82,
                  profitability: 78,
                  entryRoom: 84,
                  strategicFit: 92
                },
                insights: ["九州南部の主力農業県"]
              }
            ]
          }
        });
        const v2CardsHtml = document.getElementById("branch-cards").children.map((c) => c.innerHTML);
        const v2KagoBadge = getTileMetricBadge("鹿児島県");
        renderTooltipContent("鹿児島県");
        const v2TooltipHtml = document.getElementById("tt-rows").innerHTML;

        return {
          v1CardsHtml,
          v1Kpi,
          v1KumaFill,
          v1KumaBadge,
          v1TooltipHtml,
          v2CardsHtml,
          v2KagoBadge,
          v2TooltipHtml
        };
      })()`,
    );

    const outcome = (await result) as {
      v1CardsHtml: string[];
      v1Kpi: string;
      v1KumaFill: string;
      v1KumaBadge: string;
      v1TooltipHtml: string;
      v2CardsHtml: string[];
      v2KagoBadge: string;
      v2TooltipHtml: string;
    };

    // v1 assertions
    expect(outcome.v1CardsHtml).toHaveLength(2);
    expect(outcome.v1CardsHtml[0]).toContain("熊本県");
    expect(outcome.v1CardsHtml[0]).toContain("81.4");
    expect(outcome.v1CardsHtml[0]).toContain("priority-immediate"); // derived from score >= 75
    expect(outcome.v1CardsHtml[0]).toContain("支援不足");
    expect(outcome.v1CardsHtml[0]).toContain("労働ギャップ");
    expect(outcome.v1CardsHtml[0]).toContain("有効求人");
    expect(outcome.v1CardsHtml[0]).toContain("受入枠余裕");
    expect(outcome.v1CardsHtml[1]).toContain("宮崎県");
    expect(outcome.v1CardsHtml[1]).toContain("64.0");
    expect(outcome.v1CardsHtml[1]).toContain("priority-watch");
    expect(outcome.v1Kpi).toBe("1");
    expect(outcome.v1KumaFill).not.toBe("#e2e8f0");
    expect(outcome.v1KumaBadge).toBe("81");
    expect(outcome.v1TooltipHtml).toContain("支部スコア v1");
    expect(outcome.v1TooltipHtml).toContain("81.4");

    // v2 assertions
    expect(outcome.v2CardsHtml).toHaveLength(1);
    expect(outcome.v2CardsHtml[0]).toContain("鹿児島県");
    expect(outcome.v2CardsHtml[0]).toContain("86.2");
    expect(outcome.v2CardsHtml[0]).toContain("適合度");
    expect(outcome.v2KagoBadge).toBe("86");
    expect(outcome.v2TooltipHtml).toContain("支部スコア v2");
    expect(outcome.v2TooltipHtml).toContain("86.2");
  });
});
