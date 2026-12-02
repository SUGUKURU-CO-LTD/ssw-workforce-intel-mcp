/**
 * 5 つの MCP App HTML UI（src/ui/*.html）の構造・テーマ・CSP・19分野・47都道府県整合性テスト。
 * Structural and contract tests for all 5 MCP App HTML files in src/ui/.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { SSW_INDUSTRIES } from "../../src/core/industries.js";

const UI_DIR = resolve(import.meta.dirname ?? ".", "../../src/ui");
const UI_FILES = [
  "intel-command.html",
  "gap-dashboard.html",
  "market-map.html",
  "stats-table.html",
  "pricing-simulator.html",
] as const;

function readUi(file: string): string {
  return readFileSync(resolve(UI_DIR, file), "utf-8");
}

describe("MCP App UI files (src/ui/*.html)", () => {
  for (const file of UI_FILES) {
    describe(file, () => {
      const html = readUi(file);

      it("有効な HTML5 ドキュメントであり CSP 安全（eval / case_create 不使用）", () => {
        expect(html).toContain("<!DOCTYPE html>");
        expect(html).toContain("<title>");
        expect(html).toContain("日本の外国人雇用・賃金と単価データ");
        expect(html).not.toContain("case_create");
        expect(html).not.toMatch(/\beval\s*\(/);
      });

      it("外部 CDN / fetch / importmap / raw.githubusercontent.com を一切含まない", () => {
        expect(html).not.toContain("cdn.jsdelivr.net");
        expect(html).not.toContain("raw.githubusercontent.com");
        expect(html).not.toContain("unpkg.com");
        expect(html).not.toContain("cdnjs.cloudflare.com");
        expect(html).not.toContain("importmap");
        expect(html).not.toMatch(/\bfetch\s*\(/);
      });

      it("MCP Apps ext-apps ブリッジ + インライン JSON-RPC postMessage フォールバックを備える", () => {
        expect(html).toContain("@modelcontextprotocol/ext-apps");
        expect(html).toContain("window.parent.postMessage");
      });

      it("ホスト CSS 変数（--color-background-primary 等）およびダークモード対応を含む", () => {
        expect(html).toContain("--color-background-primary");
        expect(html).toContain("--color-text-primary");
        expect(html).toContain("prefers-color-scheme: dark");
      });

      it("ツール結果の rows 配列形式をサポートする", () => {
        expect(html).toContain("data.rows");
      });
    });
  }

  it("intel-command.html は FY2026（令和8年1月23日閣議決定）の全 19 分野を網羅する", () => {
    const html = readUi("intel-command.html");
    const optionMatches = [...html.matchAll(/<option value="([^"]+)">/g)].map((m) => m[1]);
    expect(optionMatches).toHaveLength(19);

    for (const industry of SSW_INDUSTRIES) {
      expect(optionMatches).toContain(industry.nameJa);
    }
  });

  it("pricing-simulator.html は 47 都道府県 FY2026 最低賃金・操作UI・callServerTool・SVG チャートを備える", () => {
    const html = readUi("pricing-simulator.html");

    const minWageMatches = [
      ...html.matchAll(/\{\s*prefecture:\s*"([^"]+)",\s*minimumWageYen:\s*(\d+),\s*effectiveFrom:\s*"(\d{4}-\d{2}-\d{2})"\s*\}/g),
    ];
    expect(minWageMatches).toHaveLength(47);

    const prefs = new Set(minWageMatches.map((m) => m[1]));
    expect(prefs.size).toBe(47);
    expect(prefs.has("北海道")).toBe(true);
    expect(prefs.has("東京都")).toBe(true);
    expect(prefs.has("愛知県")).toBe(true);
    expect(prefs.has("沖縄県")).toBe(true);

    // Interactive controls
    expect(html).toContain('id="prefecture"');
    expect(html).toContain('id="hourlyRateYen"');
    expect(html).toContain('id="hourlyRateSlider"');
    expect(html).toContain('type="range"');
    expect(html).toContain('id="targetNetMarginRate"');
    expect(html).toContain('id="billingRateYen"');
    expect(html).toContain('id="btn-recalculate"');

    // MCP Apps server tool call integration
    expect(html).toContain("callServerTool");
    expect(html).toContain("intel_simulate_dispatch_unit_economics");

    // Inline SVG charts
    expect(html).toContain("<svg");
    expect(html).toContain('id="benchmark-svg"');
    expect(html).toContain('id="cost-svg"');
  });
});
