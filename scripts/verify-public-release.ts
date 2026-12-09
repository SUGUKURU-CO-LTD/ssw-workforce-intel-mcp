#!/usr/bin/env tsx
/**
 * Public Release Compliance Verifier (Claude Connectors Directory & ChatGPT App Directory).
 *
 * Usage:
 *   tsx scripts/verify-public-release.ts
 */

import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

// Must be set before importing src/index.ts because it resolves MCP_EDITION at module load.
process.env.MCP_EDITION = "public";
process.env.LOG_LEVEL = "silent";

const FORBIDDEN_PATTERNS = [
  "drapt",
  "aios",
  "SugukuruOS",
  "ras-api",
  "zip-builder",
  "admin-web",
  "drapt_design",
  "sugukuru-data",
  "sugukuru-contracts",
  "スグクル",
  "Sugukuru",
  "クレモ",
  "ヨファ",
  "吉原",
  "ラジュ",
  "ロンボク",
] as const;

const EXPECTED_PUBLIC_PROMPTS = [
  "workforce_briefing",
  "recruitment_strategy",
  "compare_industries",
  "service_pricing_benchmark",
] as const;

const EXPECTED_UI_FILES = [
  "market-map.html",
  "gap-dashboard.html",
  "stats-table.html",
  "intel-command.html",
  "pricing-simulator.html",
] as const;

interface CheckRow {
  category: string;
  check: string;
  passed: boolean;
  detail: string;
}

const results: CheckRow[] = [];

function record(category: string, check: string, passed: boolean, detail: string): void {
  results.push({ category, check, passed, detail });
}

function findForbiddenMatches(text: string): string[] {
  const lower = text.toLowerCase();
  return FORBIDDEN_PATTERNS.filter((kw) => lower.includes(kw.toLowerCase()));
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

async function main(): Promise<void> {
  const { app } = await import("../src/index.js");
  const { EDITION_METADATA, resolveMcpEdition } = await import("../src/core/index.js");
  const { UI_URIS } = await import("../src/mcp-server.js");
  const { __clearSessions } = await import("../src/mcp-http.js");

  const activeEdition = resolveMcpEdition();
  const publicMeta = EDITION_METADATA.public;

  record(
    "Edition",
    "MCP_EDITION resolves to public",
    activeEdition === "public",
    `resolved=${activeEdition}`,
  );

  // 1. Server / app name checks (must NOT end with "MCP"/"プラグイン"/"コネクタ" or contain "公式")
  const hasForbiddenTitlePattern = (t: string) =>
    t.toLowerCase().endsWith("mcp") ||
    t.endsWith("プラグイン") ||
    t.endsWith("コネクタ") ||
    t.includes("公式");

  record(
    "Identity",
    "Public serverName, displayTitle & displayTitleEn match unified brand & naming rules",
    publicMeta.serverName === "japan-foreign-workforce-data" &&
      publicMeta.displayTitle === "日本の外国人雇用・賃金と単価データ" &&
      publicMeta.displayTitleEn === "Japan Foreign Workforce Wage & Pricing Data" &&
      !publicMeta.serverName.toLowerCase().endsWith("mcp") &&
      !hasForbiddenTitlePattern(publicMeta.displayTitle) &&
      !hasForbiddenTitlePattern(publicMeta.displayTitleEn),
    `serverName=${publicMeta.serverName}, displayTitle=${publicMeta.displayTitle}, displayTitleEn=${publicMeta.displayTitleEn}`,
  );

  // 2. HTTP routes in public mode
  const healthRes = await app.request("/health");
  const healthJson = (await healthRes.json()) as Record<string, unknown>;
  record(
    "HTTP",
    "GET /health returns 200 with public edition metadata",
    healthRes.status === 200 &&
      healthJson.edition === "public" &&
      healthJson.service === "japan-foreign-workforce-data" &&
      !String(healthJson.service ?? "").toLowerCase().endsWith("mcp"),
    `status=${healthRes.status}, edition=${String(healthJson.edition)}, service=${String(healthJson.service)}`,
  );

  for (const route of ["/privacy", "/terms"] as const) {
    const res = await app.request(route);
    const html = await res.text();
    const ct = res.headers.get("content-type") ?? "";
    const leaks = findForbiddenMatches(html);
    const jaFirst =
      html.includes('<html lang="ja">') &&
      html.indexOf("<h2>日本語</h2>") > 0 &&
      html.indexOf("<h2>English") > html.indexOf("<h2>日本語</h2>");
    record(
      "HTTP",
      `GET ${route} returns 200 ja-first HTML with zero leaks`,
      res.status === 200 &&
        ct.includes("text/html") &&
        html.includes("<!DOCTYPE html>") &&
        jaFirst &&
        leaks.length === 0,
      `status=${res.status}, contentType=${ct}, jaFirst=${String(jaFirst)}, leaks=${leaks.length === 0 ? "none" : leaks.join(",")}`,
    );
  }

  const wellKnownRes = await app.request("/.well-known/mcp.json");
  const wellKnownText = await wellKnownRes.text();
  const wellKnownJson = JSON.parse(wellKnownText) as Record<string, unknown>;
  const wellKnownLeaks = findForbiddenMatches(wellKnownText);
  record(
    "HTTP",
    "GET /.well-known/mcp.json valid public discovery metadata",
    wellKnownRes.status === 200 &&
      typeof wellKnownJson.privacy_policy === "string" &&
      typeof wellKnownJson.terms_of_service === "string" &&
      wellKnownJson.name === "japan-foreign-workforce-data" &&
      wellKnownJson.title === "日本の外国人雇用・賃金と単価データ" &&
      wellKnownJson.title_en === "Japan Foreign Workforce Wage & Pricing Data" &&
      Array.isArray(wellKnownJson.ui_resources) &&
      wellKnownJson.ui_resources.length === 5 &&
      wellKnownJson.ui_resources.every((uri) => typeof uri === "string" && uri.startsWith("ui://")) &&
      !hasForbiddenTitlePattern(String(wellKnownJson.title)) &&
      wellKnownLeaks.length === 0,
    `status=${wellKnownRes.status}, name=${String(wellKnownJson.name)}, title=${String(wellKnownJson.title)}, title_en=${String(wellKnownJson.title_en)}`,
  );

  const prevChallenge = process.env.OPENAI_APPS_CHALLENGE;
  try {
    delete process.env.OPENAI_APPS_CHALLENGE;
    const challenge404 = await app.request("/.well-known/openai-apps-challenge");
    process.env.OPENAI_APPS_CHALLENGE = "verify-challenge-token-123";
    const challenge200 = await app.request("/.well-known/openai-apps-challenge");
    const challengeBody = await challenge200.text();
    record(
      "HTTP",
      "GET /.well-known/openai-apps-challenge returns 404 unset and 200 token when set",
      challenge404.status === 404 &&
        challenge200.status === 200 &&
        challengeBody === "verify-challenge-token-123",
      `unsetStatus=${challenge404.status}, setStatus=${challenge200.status}, body=${challengeBody}`,
    );
  } finally {
    if (prevChallenge === undefined) {
      delete process.env.OPENAI_APPS_CHALLENGE;
    } else {
      process.env.OPENAI_APPS_CHALLENGE = prevChallenge;
    }
  }

  for (const docsRoute of ["/docs", "/docs/claude-code", "/docs/claude-api"] as const) {
    const docsRes = await app.request(docsRoute);
    const docsHtml = await docsRes.text();
    const docsCt = docsRes.headers.get("content-type") ?? "";
    // Allow explicit public identifiers in /docs while strictly rejecting internal leaks.
    const sanitizedDocsHtml = docsHtml
      .replaceAll("SUGUKURU CO., LTD.", "")
      .replaceAll("SUGUKURU-CO-LTD", "")
      .replaceAll("@sugukuru/ssw-workforce-intel-mcp", "")
      .replaceAll("sugukuru-workforce-plugins", "");
    const docsLeaks = findForbiddenMatches(sanitizedDocsHtml);
    record(
      "HTTP",
      `GET ${docsRoute} returns 200 HTML with zero internal leaks`,
      docsRes.status === 200 &&
        docsCt.includes("text/html") &&
        docsHtml.toLowerCase().includes("<!doctype html>") &&
        docsLeaks.length === 0,
      `status=${docsRes.status}, contentType=${docsCt}, leaks=${docsLeaks.length === 0 ? "none" : docsLeaks.join(",")}`,
    );
  }

  const submissionBinaryRoutes: Array<{ path: string; expectedType: string }> = [
    { path: "/favicon.ico", expectedType: "image/png" },
    { path: "/assets/app-icon-512.png", expectedType: "image/png" },
    { path: "/assets/01-pricing-simulator.png", expectedType: "image/png" },
    { path: "/assets/02-market-map.png", expectedType: "image/png" },
    { path: "/assets/03-gap-dashboard.png", expectedType: "image/png" },
    { path: "/assets/04-intel-command.png", expectedType: "image/png" },
    { path: "/assets/05-stats-table.png", expectedType: "image/png" },
    { path: "/assets/hero-video.mp4", expectedType: "video/mp4" },
    { path: "/assets/workforce-walkthrough.mp4", expectedType: "video/mp4" },
    { path: "/assets/workforce-walkthrough.webm", expectedType: "video/webm" },
  ];
  for (const route of submissionBinaryRoutes) {
    const res = await app.request(route.path);
    const buf = await res.arrayBuffer();
    const ct = res.headers.get("content-type") ?? "";
    record(
      "HTTP",
      `GET ${route.path} returns 200 (${route.expectedType})`,
      res.status === 200 && ct.includes(route.expectedType) && buf.byteLength > 0,
      `status=${res.status}, contentType=${ct}, bytes=${buf.byteLength}`,
    );
  }

  const heroRangeRes = await app.request("/assets/hero-video.mp4", {
    headers: { Range: "bytes=0-1023" },
  });
  const heroRangeBuf = await heroRangeRes.arrayBuffer();
  record(
    "HTTP",
    "GET /assets/hero-video.mp4 supports 206 byte-range streaming",
    heroRangeRes.status === 206 &&
      (heroRangeRes.headers.get("content-type") ?? "").includes("video/mp4") &&
      (heroRangeRes.headers.get("content-range") ?? "").startsWith("bytes 0-1023/") &&
      heroRangeBuf.byteLength === 1024,
    `status=${heroRangeRes.status}, contentRange=${heroRangeRes.headers.get("content-range") ?? ""}, bytes=${heroRangeBuf.byteLength}`,
  );

  for (const origin of ["https://claude.ai", "https://chatgpt.com"] as const) {
    const optRes = await app.request("/mcp", {
      method: "OPTIONS",
      headers: { Origin: origin },
    });
    const acao = optRes.headers.get("access-control-allow-origin");
    const aceh = optRes.headers.get("access-control-expose-headers") ?? "";
    record(
      "CORS",
      `OPTIONS /mcp from ${origin} returns 204 + required CORS headers`,
      optRes.status === 204 && acao === origin && aceh.includes("Mcp-Session-Id"),
      `status=${optRes.status}, ACAO=${String(acao)}, ACEH=${aceh}`,
    );
  }

  const thirdPartyOrigin = "https://partner-embed.example.com";
  const a2uiCatRes = await app.request("/a2ui/catalog", {
    headers: { Origin: thirdPartyOrigin },
  });
  const a2uiCatAcao = a2uiCatRes.headers.get("access-control-allow-origin");
  const a2uiCatAceh = a2uiCatRes.headers.get("access-control-expose-headers") ?? "";
  record(
    "CORS",
    `GET /a2ui/catalog from third-party Origin returns 200 + reflected CORS`,
    a2uiCatRes.status === 200 &&
      a2uiCatAcao === thirdPartyOrigin &&
      a2uiCatAceh.includes("Mcp-Session-Id"),
    `status=${a2uiCatRes.status}, ACAO=${String(a2uiCatAcao)}, ACEH=${a2uiCatAceh}`,
  );

  const a2uiOptRes = await app.request("/a2ui/surface", {
    method: "OPTIONS",
    headers: { Origin: thirdPartyOrigin },
  });
  const a2uiOptAcao = a2uiOptRes.headers.get("access-control-allow-origin");
  const a2uiOptAceh = a2uiOptRes.headers.get("access-control-expose-headers") ?? "";
  record(
    "CORS",
    `OPTIONS /a2ui/surface from third-party Origin returns 204 + reflected CORS`,
    a2uiOptRes.status === 204 &&
      a2uiOptAcao === thirdPartyOrigin &&
      a2uiOptAceh.includes("Mcp-Session-Id"),
    `status=${a2uiOptRes.status}, ACAO=${String(a2uiOptAcao)}, ACEH=${a2uiOptAceh}`,
  );

  // 3. Initialize MCP HTTP session in public mode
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
        clientInfo: { name: "release-verifier", version: "1.0.0" },
      },
    }),
  });
  const sessionId = initRes.headers.get("mcp-session-id") ?? "";
  const initPayload = parseSseOrJson(await initRes.text(), initRes.headers.get("content-type")) as {
    result?: { serverInfo?: { name?: string; version?: string } };
  };
  const mcpServerName = initPayload.result?.serverInfo?.name ?? "";
  record(
    "MCP",
    "initialize serverInfo.name is public and does not end with 'MCP'",
    initRes.status === 200 &&
      Boolean(sessionId) &&
      mcpServerName === "japan-foreign-workforce-data" &&
      !mcpServerName.toLowerCase().endsWith("mcp"),
    `serverInfo.name=${mcpServerName}`,
  );

  await app.request("/mcp", {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      "mcp-session-id": sessionId,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    }),
  });

  async function mcpCall(method: string, params: unknown, id: number): Promise<Record<string, unknown>> {
    const res = await app.request("/mcp", {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        "mcp-session-id": sessionId,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method,
        ...(params !== undefined ? { params } : {}),
      }),
    });
    if (res.status !== 200) {
      throw new Error(`MCP ${method} failed with status ${res.status}`);
    }
    return parseSseOrJson(await res.text(), res.headers.get("content-type"));
  }

  // 4. Verify all 29 tools: title, readOnlyHint, destructiveHint, openWorldHint, size, zero leaks
  const toolsResp = (await mcpCall("tools/list", {}, 2)) as {
    result?: {
      tools?: Array<{
        name: string;
        title?: string;
        description?: string;
        annotations?: {
          readOnlyHint?: boolean;
          destructiveHint?: boolean;
          openWorldHint?: boolean;
        };
      }>;
    };
  };
  const tools = toolsResp.result?.tools ?? [];
  const missingAnnotations = tools.filter(
    (t) =>
      !t.title ||
      t.title.trim().length === 0 ||
      t.annotations?.readOnlyHint !== true ||
      t.annotations?.destructiveHint !== false ||
      t.annotations?.openWorldHint !== false,
  );
  record(
    "Tools",
    "All 29 tools have non-empty title, readOnlyHint=true, destructiveHint=false, openWorldHint=false",
    tools.length === 29 && missingAnnotations.length === 0,
    `count=${tools.length}, invalid=${missingAnnotations.map((t) => t.name).join(",") || "none"}`,
  );

  const toolsJson = JSON.stringify(tools);
  const toolsBytes = Buffer.byteLength(toolsJson, "utf-8");
  record(
    "Tools",
    "tools/list payload size is compact (< 65,536 bytes)",
    toolsBytes < 65_536,
    `bytes=${toolsBytes}`,
  );

  const toolsMetaLeaks = findForbiddenMatches(toolsJson);
  record(
    "Tools",
    "Zero proprietary/internal strings in tools/list names, titles, descriptions, schemas",
    toolsMetaLeaks.length === 0,
    `leaks=${toolsMetaLeaks.join(",") || "none"}`,
  );

  // 5. Live tool call output leak checks (5 required + branch/article attribution check)
  const toolCallsToCheck: Array<{ name: string; args: Record<string, unknown> }> = [
    { name: "intel_get_sending_org_capacity", args: { industry: "農業" } },
    {
      name: "intel_plan_recruitment_leadtime",
      args: {
        targetStartDate: "2027-07-01",
        currentDate: "2026-12-01",
        prefecture: "愛知県",
        requestedCount: 5,
        track: "all",
      },
    },
    {
      name: "intel_generate_sales_pitch_pack",
      args: {
        prefecture: "愛知県",
        cropTypes: ["露地野菜"],
        requestedCount: 5,
        targetStartMonth: "2027-07",
      },
    },
    {
      name: "intel_optimize_dispatch_relay",
      args: {
        standbyHeadcount: 2,
        activeSiteCohorts: [
          {
            siteKey: "site-a",
            prefecture: "鹿児島県",
            cropTypes: ["さつまいも"],
            staffCount: 3,
            contractEndMonth: "2027-04",
          },
        ],
        openDealDemands: [
          {
            dealKey: "deal-b",
            prefecture: "茨城県",
            cropTypes: ["さつまいも"],
            requestedCount: 3,
            startMonth: "2027-04",
            endMonth: "2027-10",
          },
        ],
      },
    },
    {
      name: "intel_simulate_dispatch_unit_economics",
      args: {
        prefecture: "愛知県",
        cropTypes: ["施設園芸"],
        hourlyRateYen: 1200,
      },
    },
    {
      name: "intel_find_branch_candidates_v2",
      args: { industry: "農業", topN: 5 },
    },
    {
      name: "intel_generate_insight_article",
      args: { industry: "農業", targetPlatform: "internal" },
    },
  ];

  let nextId = 10;
  for (const tc of toolCallsToCheck) {
    const callResp = (await mcpCall(
      "tools/call",
      { name: tc.name, arguments: tc.args },
      nextId++,
    )) as { result?: { isError?: boolean; content?: unknown; structuredContent?: unknown } };
    const serialized = JSON.stringify(callResp.result ?? {});
    const leaks = findForbiddenMatches(serialized);
    const ok = callResp.result?.isError !== true && leaks.length === 0;
    record(
      "ToolOutputs",
      `Live call ${tc.name} succeeds with zero proprietary strings`,
      ok,
      `isError=${String(callResp.result?.isError ?? false)}, leaks=${leaks.join(",") || "none"}`,
    );
  }

  // 6. Prompts check (4 public prompts + generated messages)
  const promptsResp = (await mcpCall("prompts/list", {}, nextId++)) as {
    result?: {
      prompts?: Array<{
        name: string;
        description?: string;
        arguments?: Array<{ name: string; required?: boolean }>;
      }>;
    };
  };
  const prompts = promptsResp.result?.prompts ?? [];
  const promptNames = prompts.map((p) => p.name);
  const promptSetMatches =
    prompts.length === EXPECTED_PUBLIC_PROMPTS.length &&
    EXPECTED_PUBLIC_PROMPTS.every((expected) => promptNames.includes(expected));
  const promptListLeaks = findForbiddenMatches(JSON.stringify(prompts));
  record(
    "Prompts",
    "Public edition exposes exactly the 4 expected prompts with zero leaks",
    promptSetMatches && promptListLeaks.length === 0,
    `prompts=[${promptNames.join(",")}], leaks=${promptListLeaks.join(",") || "none"}`,
  );

  for (const prompt of prompts) {
    const sampleArgs: Record<string, string> = {};
    for (const arg of prompt.arguments ?? []) {
      if (arg.required) {
        if (arg.name === "industries") sampleArgs[arg.name] = "農業,介護";
        else if (arg.name === "prefecture") sampleArgs[arg.name] = "愛知県";
        else sampleArgs[arg.name] = "農業";
      }
    }
    const getResp = await mcpCall(
      "prompts/get",
      { name: prompt.name, arguments: sampleArgs },
      nextId++,
    );
    const leaks = findForbiddenMatches(JSON.stringify(getResp));
    record(
      "Prompts",
      `prompts/get ${prompt.name} message contains zero proprietary strings`,
      leaks.length === 0,
      `leaks=${leaks.join(",") || "none"}`,
    );
  }

  // 7. Resources & UI CSP checks
  const resourcesResp = (await mcpCall("resources/list", {}, nextId++)) as {
    result?: {
      resources?: Array<{
        uri: string;
        name?: string;
        _meta?: { ui?: { csp?: Record<string, unknown> } };
      }>;
    };
  };
  const resources = resourcesResp.result?.resources ?? [];
  const resourceListLeaks = findForbiddenMatches(JSON.stringify(resources));
  record(
    "Resources",
    "resources/list contains zero proprietary strings",
    resourceListLeaks.length === 0,
    `count=${resources.length}, leaks=${resourceListLeaks.join(",") || "none"}`,
  );

  const uiResourceUris = [
    UI_URIS.marketMap,
    UI_URIS.gapDashboard,
    UI_URIS.statsTable,
    UI_URIS.intelCommand,
    UI_URIS.pricingSimulator,
  ];
  const cspMismatches = uiResourceUris.filter((uri) => {
    const entry = resources.find((r) => r.uri === uri);
    const csp = entry?._meta?.ui?.csp;
    return !entry || csp === undefined || JSON.stringify(csp) !== "{}";
  });
  record(
    "UI-CSP",
    "All 5 UI resources have _meta.ui.csp === {}",
    cspMismatches.length === 0,
    `checked=${uiResourceUris.length}, invalid=${cspMismatches.join(",") || "none"}`,
  );

  for (const resItem of resources) {
    const readResp = await mcpCall("resources/read", { uri: resItem.uri }, nextId++);
    const leaks = findForbiddenMatches(JSON.stringify(readResp));
    record(
      "Resources",
      `resources/read ${resItem.uri} contains zero proprietary strings`,
      leaks.length === 0,
      `leaks=${leaks.join(",") || "none"}`,
    );
  }

  // 8. Check all 5 UI HTML files directly on disk
  const uiDir = resolve(process.cwd(), "src/ui");
  const actualHtmlFiles = readdirSync(uiDir).filter((f) => f.endsWith(".html"));
  const missingUiFiles = EXPECTED_UI_FILES.filter((f) => !actualHtmlFiles.includes(f));
  record(
    "UI-Files",
    "All 5 expected UI HTML files exist in src/ui/",
    missingUiFiles.length === 0 && actualHtmlFiles.length === 5,
    `files=${actualHtmlFiles.join(",")}`,
  );

  for (const file of EXPECTED_UI_FILES) {
    const html = readFileSync(resolve(uiDir, file), "utf-8");
    const leaks = findForbiddenMatches(html);
    const hasForbiddenUrls =
      html.includes("cdn.jsdelivr.net") ||
      html.includes("raw.githubusercontent.com") ||
      html.includes("case_create") ||
      /\beval\s*\(/.test(html);
    record(
      "UI-Files",
      `${file} has zero leaks, zero external CDN/raw URLs, zero case_create/eval`,
      leaks.length === 0 && !hasForbiddenUrls,
      `leaks=${leaks.join(",") || "none"}, unsafePattern=${String(hasForbiddenUrls)}`,
    );
  }

  // Cleanup MCP session
  await app.request("/mcp", {
    method: "DELETE",
    headers: { "mcp-session-id": sessionId },
  });
  __clearSessions();

  // Print formatted pass/fail table
  const colCat = 12;
  const colCheck = 68;
  const colStatus = 6;
  const pad = (s: string, w: number) => (s.length >= w ? `${s.slice(0, w - 1)}…` : s.padEnd(w, " "));

  console.log("\n=== Public Release Compliance Verification Report (MCP_EDITION=public) ===");
  console.log(`${pad("CATEGORY", colCat)} | ${pad("CHECK", colCheck)} | ${pad("STATUS", colStatus)} | DETAIL`);
  console.log(`${"-".repeat(colCat)}-+-${"-".repeat(colCheck)}-+-${"-".repeat(colStatus)}-+-------`);
  for (const row of results) {
    const status = row.passed ? "PASS" : "FAIL";
    console.log(`${pad(row.category, colCat)} | ${pad(row.check, colCheck)} | ${pad(status, colStatus)} | ${row.detail}`);
  }

  const failed = results.filter((r) => !r.passed);
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} checks passed, ${failed.length} failed.`);
  if (failed.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("verify-public-release failed with unhandled error:", err);
  process.exit(1);
});
