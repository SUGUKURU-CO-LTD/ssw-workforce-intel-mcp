#!/usr/bin/env tsx
/**
 * Generates clean post-PR-#1 submission screenshots (01-05), 1920x1080 hero-video.mp4,
 * and walkthrough videos (workforce-walkthrough.mp4 / .webm) using real MCP_EDITION=public
 * tool outputs, headless Chrome/Edge CDP, and ffmpeg.
 *
 * Usage:
 *   npx tsx scripts/generate-submission-media.ts
 */

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

process.env.MCP_EDITION = "public";
process.env.LOG_LEVEL = "silent";

const ASSETS_DIR = resolve(process.cwd(), "docs/submission/assets");
const UI_DIR = resolve(process.cwd(), "src/ui");

const BROWSER_CANDIDATES = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
];

function findBrowser(): string {
  for (const candidate of BROWSER_CANDIDATES) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error("Could not find Chrome or Edge binary on this machine.");
}

function parseSseOrJson(text: string, contentType: string | null): Record<string, unknown> {
  if (contentType?.includes("application/json")) {
    return JSON.parse(text) as Record<string, unknown>;
  }
  const dataLines = text
    .split("\n")
    .filter((line) => line.startsWith("data: "))
    .map((line) => line.slice(6).trim())
    .filter(Boolean);
  const last = dataLines[dataLines.length - 1];
  if (!last) {
    throw new Error(`Expected SSE data line in response: ${text.slice(0, 200)}`);
  }
  return JSON.parse(last) as Record<string, unknown>;
}

interface ToolPayloads {
  pricingArgs: Record<string, unknown>;
  pricingResult: Record<string, unknown>;
  marketMapArgs: Record<string, unknown>;
  marketMapResult: Record<string, unknown>;
  gapArgs: Record<string, unknown>;
  gapResult: Record<string, unknown>;
  quotaResult: Record<string, unknown>;
  branchArgs: Record<string, unknown>;
  branchResult: Record<string, unknown>;
  statsArgs: Record<string, unknown>;
  statsResult: Record<string, unknown>;
}

async function fetchRealPublicPayloads(): Promise<ToolPayloads> {
  const { app } = await import("../src/index.js");
  const { __clearSessions } = await import("../src/mcp-http.js");

  const initRes = await app.request("/mcp", {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "submission-media-gen", version: "1.0.0" },
      },
    }),
  });
  const sessionId = initRes.headers.get("mcp-session-id") ?? "";
  if (!sessionId) throw new Error("Failed to initialize MCP session");

  await app.request("/mcp", {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      "mcp-session-id": sessionId,
    },
    body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
  });

  let rpcId = 2;
  async function callTool(
    name: string,
    args: Record<string, unknown>,
    allowDegraded = false,
  ): Promise<Record<string, unknown>> {
    const res = await app.request("/mcp", {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        "mcp-session-id": sessionId,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: rpcId++,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    });
    if (res.status !== 200) {
      throw new Error(`tools/call ${name} failed with HTTP ${res.status}`);
    }
    const parsed = parseSseOrJson(await res.text(), res.headers.get("content-type"));
    const result = parsed.result as Record<string, unknown> | undefined;
    if (!result || result.isError === true) {
      throw new Error(`tools/call ${name} returned isError: ${JSON.stringify(result)}`);
    }
    const sc = result.structuredContent as Record<string, unknown> | undefined;
    if (!sc) {
      throw new Error(`tools/call ${name} missing structuredContent`);
    }
    if (!allowDegraded && sc.degraded === true) {
      throw new Error(`tools/call ${name} unexpectedly returned degraded=true: ${JSON.stringify(sc.degradedReasons)}`);
    }
    return result;
  }

  const pricingArgs = {
    prefecture: "茨城県",
    cropTypes: ["レタス", "キャベツ"],
    hourlyRateYen: 1250,
    targetNetMarginRate: 0.18,
    monthlyScheduledHours: 168,
    overtimeHoursMonthly: 20,
    expectedAnnualStandbyDays: 10,
  };
  const marketMapArgs = { industry: "農業" };
  const gapArgs = {
    prefectures: ["茨城県", "北海道", "熊本県", "長野県", "千葉県"],
    industry: "農業",
    metric: "gapScore",
  };
  const branchArgs = { industry: "農業", topN: 10 };
  const statsArgs = { industry: "農業" };

  const pricingResult = await callTool("intel_simulate_dispatch_unit_economics", pricingArgs);
  const marketMapResult = await callTool("intel_find_underserved_regions", marketMapArgs);
  const gapResult = await callTool("intel_compare_prefectures", gapArgs);
  const quotaResult = await callTool("intel_get_quota_status", { includeNew2024: true });
  const branchResult = await callTool("intel_find_branch_candidates_v2", branchArgs, true);
  const statsResult = await callTool("intel_get_ssw_stats", statsArgs);

  const branchSc = branchResult.structuredContent as { candidates?: unknown[] };
  if (!Array.isArray(branchSc.candidates) || branchSc.candidates.length === 0) {
    throw new Error("intel_find_branch_candidates_v2 returned 0 candidates");
  }
  const statsSc = statsResult.structuredContent as { rows?: unknown[] };
  if (!Array.isArray(statsSc.rows) || statsSc.rows.length !== 47) {
    throw new Error(`Expected 47 stats rows, got ${statsSc.rows?.length ?? 0}`);
  }

  await app.request("/mcp", {
    method: "DELETE",
    headers: { "mcp-session-id": sessionId },
  });
  __clearSessions();

  return {
    pricingArgs,
    pricingResult,
    marketMapArgs,
    marketMapResult,
    gapArgs,
    gapResult,
    quotaResult,
    branchArgs,
    branchResult,
    statsArgs,
    statsResult,
  };
}

function buildHostHtml(view: string, payloads: ToolPayloads): string {
  const viewConfigs: Record<
    string,
    {
      uiFile: string;
      messages: Array<{ method: string; params: Record<string, unknown> }>;
    }
  > = {
    "01-pricing-simulator": {
      uiFile: "pricing-simulator.html",
      messages: [
        { method: "ui/notifications/tool-input", params: { arguments: payloads.pricingArgs } },
        { method: "ui/notifications/tool-result", params: payloads.pricingResult },
      ],
    },
    "02-market-map": {
      uiFile: "market-map.html",
      messages: [
        { method: "ui/notifications/tool-input", params: { arguments: payloads.marketMapArgs } },
        { method: "ui/notifications/tool-result", params: payloads.marketMapResult },
      ],
    },
    "03-gap-dashboard": {
      uiFile: "gap-dashboard.html",
      messages: [
        { method: "ui/notifications/tool-input", params: { arguments: payloads.gapArgs } },
        { method: "ui/notifications/tool-result", params: payloads.gapResult },
      ],
    },
    "04-intel-command": {
      uiFile: "intel-command.html",
      messages: [
        { method: "ui/notifications/tool-result", params: payloads.quotaResult },
        { method: "ui/notifications/tool-result", params: payloads.marketMapResult },
        { method: "ui/notifications/tool-input", params: { arguments: payloads.branchArgs } },
        { method: "ui/notifications/tool-result", params: payloads.branchResult },
      ],
    },
    "05-stats-table": {
      uiFile: "stats-table.html",
      messages: [
        { method: "ui/notifications/tool-input", params: { arguments: payloads.statsArgs } },
        { method: "ui/notifications/tool-result", params: payloads.statsResult },
      ],
    },
  };

  const cfg = viewConfigs[view];
  if (!cfg) throw new Error(`Unknown view: ${view}`);
  const serializedMsgs = JSON.stringify(cfg.messages).replace(/<\/script/gi, "<\\/script");

  return `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <style>
    html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #f8fafc; }
    iframe { border: 0; width: 100%; height: 100%; display: block; }
  </style>
</head>
<body>
  <iframe id="app-frame" src="/ui/${cfg.uiFile}"></iframe>
  <script>
    window.__hostReady = false;
    window.__auditInfo = {};
    const messages = ${serializedMsgs};
    const frame = document.getElementById("app-frame");

    window.addEventListener("message", (event) => {
      if (event.source !== frame.contentWindow) return;
      const msg = event.data;
      if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") return;
      if (msg.method === "ui/initialize" && msg.id !== undefined) {
        frame.contentWindow.postMessage({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            protocolVersion: "2026-01-26",
            hostCapabilities: {
              message: {},
              updateModelContext: {},
              serverTools: false
            },
            hostContext: { theme: "light" }
          }
        }, "*");
        return;
      }
      if (msg.method === "ui/notifications/initialized") {
        for (const m of messages) {
          frame.contentWindow.postMessage({
            jsonrpc: "2.0",
            method: m.method,
            params: m.params
          }, "*");
        }
        setTimeout(() => {
          try {
            const doc = frame.contentDocument;
            const bodyText = doc ? doc.body.innerText : "";
            const degradedEls = doc ? Array.from(doc.querySelectorAll("#degraded-badge, #degraded-pill")) : [];
            const visibleDegraded = degradedEls.some((el) => getComputedStyle(el).display !== "none");
            const kpiBranchesEl = doc ? doc.getElementById("kpi-branches") : null;
            const kpiBranches = kpiBranchesEl ? kpiBranchesEl.textContent : null;
            window.__auditInfo = {
              visibleDegraded,
              hasGlobalWarning: bodyText.includes("グローバル等"),
              kpiBranches,
              textLen: bodyText.length
            };
          } catch (e) {
            window.__auditInfo = { error: String(e) };
          }
          window.__hostReady = true;
        }, 550);
      }
    });
  </script>
</body>
</html>`;
}

function buildStageSceneHtml(sceneIndex: number, iconDataUrl: string): string {
  if (sceneIndex === 0) {
    return `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      width: 1920px; height: 1080px; overflow: hidden;
      background: radial-gradient(circle at 20% 20%, #1e3a8a 0%, #0f172a 55%, #090e1d 100%);
      color: #f8fafc;
      font-family: "Yu Gothic UI", "Hiragino Sans", system-ui, -apple-system, sans-serif;
      display: flex; align-items: center; justify-content: center;
      padding: 80px;
    }
    .hero {
      width: 100%; max-width: 1580px;
      background: rgba(255, 255, 255, 0.05);
      border: 1px solid rgba(148, 163, 184, 0.22);
      border-radius: 32px;
      padding: 72px 84px;
      box-shadow: 0 32px 90px rgba(0, 0, 0, 0.45);
    }
    .top-row { display: flex; align-items: center; gap: 36px; margin-bottom: 42px; }
    .icon { width: 132px; height: 132px; border-radius: 28px; box-shadow: 0 12px 32px rgba(0,0,0,0.4); }
    .tag-row { display: flex; flex-wrap: wrap; gap: 12px; margin-bottom: 18px; }
    .tag {
      padding: 8px 18px; border-radius: 999px; font-size: 20px; font-weight: 700;
      background: rgba(56, 189, 248, 0.16); color: #7dd3fc; border: 1px solid rgba(56, 189, 248, 0.35);
    }
    h1 { font-size: 62px; font-weight: 800; line-height: 1.18; letter-spacing: -0.02em; }
    .en-sub { font-size: 32px; color: #cbd5e1; margin-top: 12px; font-weight: 500; }
    .lead { font-size: 26px; color: #e2e8f0; margin-top: 28px; line-height: 1.55; }
    .stats {
      display: grid; grid-template-columns: repeat(4, 1fr); gap: 22px; margin-top: 44px;
    }
    .stat {
      background: rgba(15, 23, 42, 0.72); border: 1px solid rgba(148, 163, 184, 0.24);
      border-radius: 20px; padding: 24px 26px;
    }
    .stat .val { font-size: 40px; font-weight: 800; color: #38bdf8; }
    .stat .lbl { font-size: 19px; color: #cbd5e1; margin-top: 6px; }
    .footer-bar {
      margin-top: 44px; display: flex; align-items: center; justify-content: space-between;
      padding-top: 26px; border-top: 1px solid rgba(148, 163, 184, 0.22);
      font-size: 22px; color: #94a3b8;
    }
    .url-chip {
      background: rgba(15, 23, 42, 0.85); color: #bae6fd; padding: 12px 22px;
      border-radius: 12px; border: 1px solid rgba(56, 189, 248, 0.35);
      font-family: ui-monospace, Consolas, monospace; font-size: 20px;
    }
  </style>
</head>
<body>
  <div class="hero">
    <div class="top-row">
      <img class="icon" src="${iconDataUrl}" alt="">
      <div>
        <div class="tag-row">
          <span class="tag">Streamable HTTP MCP</span>
          <span class="tag">29 Read-Only Tools</span>
          <span class="tag">5 Zero-CSP Apps</span>
          <span class="tag">A2UI v1.0</span>
          <span class="tag">Zero-PII</span>
        </div>
        <h1>日本の外国人雇用・賃金と単価データ</h1>
        <div class="en-sub">Japan Foreign Workforce Wage &amp; Pricing Data</div>
      </div>
    </div>
    <p class="lead">
      全国47都道府県・特定技能19分野の外国人雇用統計、令和8年度（FY2026）地域別最低賃金、<br>
      派遣単価・法定マージン試算を1つの公開読み取り専用 MCP サーバーから即座に分析。
    </p>
    <div class="stats">
      <div class="stat"><div class="val">47都道府県</div><div class="lbl">令和8年度最低賃金 &amp; 在留統計</div></div>
      <div class="stat"><div class="val">19分野 / 805,700</div><div class="lbl">令和6〜10年度 特定技能受入上限</div></div>
      <div class="stat"><div class="val">29ツール</div><div class="lbl">完全読み取り専用 · Auth: None</div></div>
      <div class="stat"><div class="val">5画面 UI</div><div class="lbl">外部通信ゼロ (csp: {}) インラインSVG</div></div>
    </div>
    <div class="footer-bar">
      <span>Claude Connectors · Claude Code · Claude API · ChatGPT Apps · Antigravity</span>
      <span class="url-chip">https://japan-foreign-workforce-data-aeqvsod3aq-an.a.run.app/mcp</span>
    </div>
  </div>
</body>
</html>`;
  }

  const scenes: Record<number, {
    num: string;
    titleJa: string;
    titleEn: string;
    promptJa: string;
    view: string;
  }> = {
    1: {
      num: "01 / 05",
      titleJa: "単価・法定マージン率シミュレーター",
      titleEn: "Pricing & Statutory Margin Simulator",
      promptJa: "茨城県で時給1,250円・目標利益率18%・年間待機10日の農業派遣単価を試算",
      view: "01-pricing-simulator",
    },
    2: {
      num: "02 / 05",
      titleJa: "47都道府県 空白地域マップ",
      titleEn: "Underserved Region Heatmap (47 Prefectures)",
      promptJa: "農業分野の労働力不足ギャップと登録支援機関密度を全国カルトグラムで可視化",
      view: "02-market-map",
    },
    3: {
      num: "03 / 05",
      titleJa: "都道府県ギャップ比較ダッシュボード",
      titleEn: "Regional Gap Comparison Dashboard",
      promptJa: "茨城県・北海道・熊本県・長野県・千葉県の農業人手不足ギャップを横並び比較",
      view: "03-gap-dashboard",
    },
    4: {
      num: "04 / 05",
      titleJa: "戦略司令塔 ＆ 拠点候補 v2",
      titleEn: "Strategy Command HQ & 19-Field Quotas",
      promptJa: "特定技能19分野の受入枠進捗と農業の拠点候補トップ10を7軸スコアで統合分析",
      view: "04-intel-command",
    },
    5: {
      num: "05 / 05",
      titleJa: "特定技能 在留者統計テーブル",
      titleEn: "47-Prefecture SSW Resident Statistics Table",
      promptJa: "出入国在留管理庁（2026年6月末）農業分野 47都道府県の公式統計一覧・出典表示",
      view: "05-stats-table",
    },
  };

  const s = scenes[sceneIndex];
  if (!s) throw new Error(`Unknown scene ${sceneIndex}`);

  return `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      width: 1920px; height: 1080px; overflow: hidden;
      background: linear-gradient(145deg, #0f172a 0%, #172554 50%, #0f172a 100%);
      font-family: "Yu Gothic UI", "Hiragino Sans", system-ui, -apple-system, sans-serif;
      display: flex; flex-direction: column;
      padding: 36px 56px 40px;
      gap: 22px;
    }
    .stage-header {
      display: flex; align-items: center; justify-content: space-between; gap: 24px;
      color: #f8fafc;
    }
    .stage-title-group { display: flex; align-items: center; gap: 20px; }
    .badge-num {
      padding: 8px 18px; border-radius: 12px;
      background: #0284c7; color: #ffffff;
      font-size: 22px; font-weight: 800; letter-spacing: 0.04em;
    }
    .title-ja { font-size: 32px; font-weight: 800; line-height: 1.2; }
    .title-en { font-size: 19px; color: #93c5fd; font-weight: 600; margin-top: 2px; }
    .prompt-chip {
      background: rgba(255, 255, 255, 0.1);
      border: 1px solid rgba(148, 163, 184, 0.35);
      color: #e2e8f0;
      padding: 12px 22px;
      border-radius: 14px;
      font-size: 20px;
      font-weight: 600;
      max-width: 780px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .frame-shell {
      flex: 1;
      border-radius: 20px;
      overflow: hidden;
      border: 2px solid rgba(148, 163, 184, 0.32);
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
      background: #ffffff;
    }
    iframe { width: 100%; height: 100%; border: 0; display: block; }
  </style>
</head>
<body>
  <div class="stage-header">
    <div class="stage-title-group">
      <span class="badge-num">${s.num}</span>
      <div>
        <div class="title-ja">${s.titleJa}</div>
        <div class="title-en">${s.titleEn}</div>
      </div>
    </div>
    <div class="prompt-chip">${s.promptJa}</div>
  </div>
  <div class="frame-shell">
    <iframe id="stage-host" src="/host.html?view=${s.view}"></iframe>
  </div>
  <script>
    window.__hostReady = false;
    window.__auditInfo = {};
    const hostFrame = document.getElementById("stage-host");
    const timer = setInterval(() => {
      try {
        if (hostFrame.contentWindow && hostFrame.contentWindow.__hostReady) {
          clearInterval(timer);
          window.__auditInfo = hostFrame.contentWindow.__auditInfo || {};
          window.__hostReady = true;
        }
      } catch {}
    }, 100);
  </script>
</body>
</html>`;
}

class CdpClient {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<number, { resolve: (val: unknown) => void; reject: (err: Error) => void }>();

  constructor(wsUrl: string) {
    this.ws = new WebSocket(wsUrl);
  }

  async connect(): Promise<void> {
    await new Promise<void>((resolveReady, rejectReady) => {
      this.ws.addEventListener("open", () => resolveReady(), { once: true });
      this.ws.addEventListener("error", (ev) => rejectReady(new Error(`WebSocket error: ${String(ev)}`)), { once: true });
    });
    this.ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data)) as { id?: number; result?: unknown; error?: { message?: string } };
      if (msg.id !== undefined) {
        const entry = this.pending.get(msg.id);
        if (entry) {
          this.pending.delete(msg.id);
          if (msg.error) entry.reject(new Error(msg.error.message ?? "CDP error"));
          else entry.resolve(msg.result);
        }
      }
    });
  }

  send<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: (v) => resolve(v as T), reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close(): void {
    this.ws.close();
  }
}

async function waitForReady(cdp: CdpClient, timeoutMs = 15000): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await cdp.send<{ result?: { value?: boolean } }>("Runtime.evaluate", {
      expression: "window.__hostReady === true",
      returnByValue: true,
    });
    if (res.result?.value === true) {
      const auditRes = await cdp.send<{ result?: { value?: Record<string, unknown> } }>("Runtime.evaluate", {
        expression: "window.__auditInfo || {}",
        returnByValue: true,
      });
      return auditRes.result?.value ?? {};
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error("Timed out waiting for window.__hostReady");
}

function runFfmpeg(args: string[]): void {
  const res = spawnSync("ffmpeg", ["-y", ...args], { stdio: "pipe", encoding: "utf-8" });
  if (res.status !== 0) {
    throw new Error(`ffmpeg failed (${res.status}):\n${res.stderr}`);
  }
}

async function main(): Promise<void> {
  mkdirSync(ASSETS_DIR, { recursive: true });
  const tempWorkDir = mkdtempSync(resolve(tmpdir(), "ssw-media-"));
  const chromeProfileDir = resolve(tempWorkDir, "chrome-profile");
  mkdirSync(chromeProfileDir, { recursive: true });

  console.log("1. Fetching real MCP_EDITION=public tool payloads...");
  const payloads = await fetchRealPublicPayloads();

  const iconPath = resolve(ASSETS_DIR, "app-icon-512.png");
  const iconDataUrl = `data:image/png;base64,${readFileSync(iconPath).toString("base64")}`;

  const server = createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    if (reqUrl.pathname.startsWith("/ui/")) {
      const file = reqUrl.pathname.slice(4);
      const fullPath = resolve(UI_DIR, file);
      if (!existsSync(fullPath)) {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(readFileSync(fullPath));
      return;
    }
    if (reqUrl.pathname === "/host.html") {
      const view = reqUrl.searchParams.get("view") ?? "01-pricing-simulator";
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(buildHostHtml(view, payloads));
      return;
    }
    if (reqUrl.pathname === "/stage.html") {
      const scene = Number(reqUrl.searchParams.get("scene") ?? "0");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(buildStageSceneHtml(scene, iconDataUrl));
      return;
    }
    res.writeHead(404);
    res.end("Not Found");
  });

  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", () => resolveListen()));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Failed to bind HTTP server");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const browserBin = findBrowser();
  console.log(`2. Launching headless browser: ${browserBin}`);
  const browserProc = spawn(
    browserBin,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--remote-debugging-port=0",
      `--user-data-dir=${chromeProfileDir}`,
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );

  let cdp: CdpClient | null = null;
  try {
    const debugPort = await new Promise<number>((resolvePort, rejectPort) => {
      let buf = "";
      const timer = setTimeout(() => rejectPort(new Error(`Timed out waiting for DevTools port. Output:\n${buf}`)), 15000);
      const onData = (chunk: Buffer) => {
        buf += chunk.toString("utf-8");
        const m = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//i.exec(buf);
        if (m) {
          clearTimeout(timer);
          resolvePort(Number(m[1]));
        }
      };
      browserProc.stderr.on("data", onData);
      browserProc.stdout.on("data", onData);
    });

    const targets = (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()) as Array<{
      type: string;
      webSocketDebuggerUrl?: string;
    }>;
    const pageTarget = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new Error("No DevTools page target found");
    }

    cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");

    // Step A: Capture 5 crisp UI screenshots (>= 1000px wide, cropped strictly to UI canvas)
    const screenshotViews: Array<{ view: string; width: number; height: number }> = [
      { view: "01-pricing-simulator", width: 1280, height: 860 },
      { view: "02-market-map", width: 1280, height: 800 },
      { view: "03-gap-dashboard", width: 1280, height: 780 },
      { view: "04-intel-command", width: 1360, height: 860 },
      { view: "05-stats-table", width: 1280, height: 820 },
    ];

    for (const item of screenshotViews) {
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: item.width,
        height: item.height,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await cdp.send("Page.navigate", { url: `${baseUrl}/host.html?view=${item.view}` });
      const audit = await waitForReady(cdp);
      if (item.view !== "04-intel-command" && audit.visibleDegraded) {
        throw new Error(`Screenshot ${item.view} showed degraded/fallback pill: ${JSON.stringify(audit)}`);
      }
      if (audit.hasGlobalWarning) {
        throw new Error(`Screenshot ${item.view} triggered global-view warning: ${JSON.stringify(audit)}`);
      }
      const shot = await cdp.send<{ data: string }>("Page.captureScreenshot", { format: "png" });
      const outPath = resolve(ASSETS_DIR, `${item.view}.png`);
      writeFileSync(outPath, Buffer.from(shot.data, "base64"));
      console.log(`   Captured ${item.view}.png (${item.width}x${item.height}) audit=${JSON.stringify(audit)}`);
    }

    // Step B: Capture 6 1920x1080 presentation frames for hero-video.mp4 & walkthrough
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1920,
      height: 1080,
      deviceScaleFactor: 1,
      mobile: false,
    });
    const stageFrames: string[] = [];
    for (let sceneIdx = 0; sceneIdx <= 5; sceneIdx++) {
      await cdp.send("Page.navigate", { url: `${baseUrl}/stage.html?scene=${sceneIdx}` });
      if (sceneIdx === 0) {
        await new Promise((r) => setTimeout(r, 350));
      } else {
        const audit = await waitForReady(cdp);
        if ((sceneIdx !== 4 && audit.visibleDegraded) || audit.hasGlobalWarning) {
          throw new Error(`Stage scene ${sceneIdx} failed clean audit: ${JSON.stringify(audit)}`);
        }
      }
      const shot = await cdp.send<{ data: string }>("Page.captureScreenshot", { format: "png" });
      const framePath = resolve(tempWorkDir, `stage-${sceneIdx}.png`);
      writeFileSync(framePath, Buffer.from(shot.data, "base64"));
      stageFrames.push(framePath);
      console.log(`   Captured stage scene ${sceneIdx} (1920x1080)`);
    }

    // Step C: Compose hero-video.mp4 (1920x1080, 30fps, 20.0s, < 8 MB)
    console.log("3. Encoding hero-video.mp4 (1920x1080, 30fps, 20.0s)...");
    const heroOut = resolve(ASSETS_DIR, "hero-video.mp4");
    const heroDurations = [3.0, 3.8, 3.8, 3.8, 3.8, 3.8]; // 5 xfade @ 0.4s => 22.0 - 2.0 = 20.0s
    const heroInputs = stageFrames.flatMap((f, i) => [
      "-loop",
      "1",
      "-t",
      String(heroDurations[i]),
      "-r",
      "30",
      "-i",
      f,
    ]);
    // Build xfade chain
    const fade = 0.4;
    let offset = heroDurations[0] - fade;
    const filters: string[] = [];
    for (let i = 0; i < stageFrames.length; i++) {
      filters.push(`[${i}:v]fps=30,format=yuv420p,setsar=1[v${i}]`);
    }
    let prevLabel = "v0";
    for (let i = 1; i < stageFrames.length; i++) {
      const outLabel = i === stageFrames.length - 1 ? "vout" : `x${i}`;
      filters.push(
        `[${prevLabel}][v${i}]xfade=transition=fade:duration=${fade}:offset=${offset.toFixed(2)}[${outLabel}]`,
      );
      prevLabel = outLabel;
      offset += heroDurations[i] - fade;
    }

    runFfmpeg([
      ...heroInputs,
      "-filter_complex",
      filters.join(";"),
      "-map",
      "[vout]",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-profile:v",
      "high",
      "-level",
      "4.1",
      "-crf",
      "20",
      "-preset",
      "medium",
      "-movflags",
      "+faststart",
      "-an",
      heroOut,
    ]);

    // Step D: Compose workforce-walkthrough.mp4 (1920x1080, 30fps, 23.5s) & workforce-walkthrough.webm (< 8 MB)
    console.log("4. Encoding workforce-walkthrough.mp4 and workforce-walkthrough.webm...");
    const walkMp4 = resolve(ASSETS_DIR, "workforce-walkthrough.mp4");
    const walkWebm = resolve(ASSETS_DIR, "workforce-walkthrough.webm");
    const walkDurations = [3.0, 4.5, 4.5, 4.5, 4.5, 4.5]; // 5 xfade @ 0.4s => 25.5 - 2.0 = 23.5s
    const walkInputs = stageFrames.flatMap((f, i) => [
      "-loop",
      "1",
      "-t",
      String(walkDurations[i]),
      "-r",
      "30",
      "-i",
      f,
    ]);
    let walkOffset = walkDurations[0] - fade;
    const walkFilters: string[] = [];
    for (let i = 0; i < stageFrames.length; i++) {
      walkFilters.push(`[${i}:v]fps=30,format=yuv420p,setsar=1[v${i}]`);
    }
    let walkPrev = "v0";
    for (let i = 1; i < stageFrames.length; i++) {
      const outLabel = i === stageFrames.length - 1 ? "vout" : `x${i}`;
      walkFilters.push(
        `[${walkPrev}][v${i}]xfade=transition=fade:duration=${fade}:offset=${walkOffset.toFixed(2)}[${outLabel}]`,
      );
      walkPrev = outLabel;
      walkOffset += walkDurations[i] - fade;
    }

    runFfmpeg([
      ...walkInputs,
      "-filter_complex",
      walkFilters.join(";"),
      "-map",
      "[vout]",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-profile:v",
      "high",
      "-level",
      "4.1",
      "-crf",
      "21",
      "-preset",
      "medium",
      "-movflags",
      "+faststart",
      "-an",
      walkMp4,
    ]);

    runFfmpeg([
      "-i",
      walkMp4,
      "-vf",
      "scale=1280:720",
      "-c:v",
      "libvpx-vp9",
      "-crf",
      "32",
      "-b:v",
      "0",
      "-row-mt",
      "1",
      "-an",
      walkWebm,
    ]);

    for (const file of [heroOut, walkMp4, walkWebm]) {
      const sizeBytes = statSync(file).size;
      const mb = (sizeBytes / (1024 * 1024)).toFixed(2);
      console.log(`   ${file}: ${mb} MB (${sizeBytes} bytes)`);
      if (sizeBytes >= 8 * 1024 * 1024) {
        throw new Error(`Video ${file} exceeded 8 MB limit (${sizeBytes} bytes)`);
      }
    }
    console.log("All submission media generated cleanly!");
  } finally {
    if (cdp) {
      try {
        await cdp.send("Browser.close");
      } catch {
        /* ignore */
      }
      cdp.close();
    }
    browserProc.kill();
    await new Promise<void>((resolveExit) => {
      if (browserProc.exitCode !== null) {
        resolveExit();
        return;
      }
      const timer = setTimeout(resolveExit, 2000);
      browserProc.once("exit", () => {
        clearTimeout(timer);
        resolveExit();
      });
    });
    server.close();
    try {
      rmSync(tempWorkDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      /* ignore Windows temp profile file lock */
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
