/**
 * 公開エディション（MCP_EDITION=public）と Sugukuru エディション（MCP_EDITION=sugukuru）の
 * コンプライアンス・機能パリティ・非公開情報隔離を並列検証するテスト。
 *
 * Side-by-side compliance tests for MCP_EDITION=public vs MCP_EDITION=sugukuru.
 */

import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CsvDataFetcher } from "../src/adapters/csv-data-fetcher.js";
import { EDITION_METADATA, resolveMcpEdition } from "../src/core/index.js";
import { __clearSessions, handleMcpRequest } from "../src/mcp-http.js";
import { createMcpServer, UI_URIS } from "../src/mcp-server.js";

const FORBIDDEN_PUBLIC_STRINGS = [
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
] as const;

function findForbidden(text: string): string[] {
  const lower = text.toLowerCase();
  return FORBIDDEN_PUBLIC_STRINGS.filter((kw) => lower.includes(kw.toLowerCase()));
}

function parseSseOrJson(text: string, contentType: string | null): Record<string, unknown> {
  if (contentType?.includes("application/json")) {
    return JSON.parse(text) as Record<string, unknown>;
  }
  const dataLines = text
    .split("\n")
    .filter((l) => l.startsWith("data: "))
    .map((l) => l.slice(6).trim())
    .filter(Boolean);
  const last = dataLines[dataLines.length - 1];
  if (!last) {
    throw new Error(`Expected SSE data line in response: ${text}`);
  }
  return JSON.parse(last) as Record<string, unknown>;
}

function createEditionApp(edition: "public" | "sugukuru"): Hono {
  const testApp = new Hono();
  const fetcher = new CsvDataFetcher();
  testApp.all("/mcp", (c) =>
    handleMcpRequest(c, () =>
      createMcpServer(fetcher, null, null, null, null, {
        isCsvFallback: true,
        edition,
      }),
    ),
  );
  return testApp;
}

async function initSession(targetApp: Hono): Promise<{
  sessionId: string;
  serverInfo: { name: string; version: string };
}> {
  const res = await targetApp.request("/mcp", {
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
        clientInfo: { name: "vitest-compliance", version: "1.0.0" },
      },
    }),
  });
  expect(res.status).toBe(200);
  const sessionId = res.headers.get("mcp-session-id") ?? "";
  expect(sessionId).toBeTruthy();

  const body = parseSseOrJson(await res.text(), res.headers.get("content-type")) as {
    result: { serverInfo: { name: string; version: string } };
  };

  await targetApp.request("/mcp", {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      "mcp-session-id": sessionId,
    },
    body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
  });

  return { sessionId, serverInfo: body.result.serverInfo };
}

async function callRpc(
  targetApp: Hono,
  sessionId: string,
  method: string,
  params: unknown,
  id: number,
): Promise<Record<string, unknown>> {
  const res = await targetApp.request("/mcp", {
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
  expect(res.status).toBe(200);
  return parseSseOrJson(await res.text(), res.headers.get("content-type"));
}

afterEach(() => {
  __clearSessions();
});

describe("MCP_EDITION=public vs MCP_EDITION=sugukuru compliance", () => {
  it("resolveMcpEdition と EDITION_METADATA が公開/内部エディションを正しく区別する", () => {
    expect(resolveMcpEdition("public")).toBe("public");
    expect(resolveMcpEdition("PUBLIC")).toBe("public");
    expect(resolveMcpEdition("sugukuru")).toBe("sugukuru");
    expect(resolveMcpEdition(undefined)).toBe("sugukuru");

    expect(EDITION_METADATA.public.serverName).toBe("japan-foreign-workforce-data");
    expect(EDITION_METADATA.public.displayTitle).toBe("日本の外国人雇用・賃金と単価データ");
    expect(EDITION_METADATA.public.displayTitleEn).toBe("Japan Foreign Workforce Wage & Pricing Data");
    expect(EDITION_METADATA.public.serverName.toLowerCase().endsWith("mcp")).toBe(false);
    expect(EDITION_METADATA.public.displayTitle.toLowerCase().endsWith("mcp")).toBe(false);
    expect(EDITION_METADATA.public.displayTitle.endsWith("プラグイン")).toBe(false);
    expect(EDITION_METADATA.public.displayTitle.endsWith("コネクタ")).toBe(false);
    expect(EDITION_METADATA.public.displayTitle).not.toContain("公式");

    expect(EDITION_METADATA.sugukuru.serverName).toBe("ssw-workforce-intel-mcp");
    expect(EDITION_METADATA.sugukuru.displayTitleEn).toBe("Sugukuru Workforce & Dispatch Intelligence");
  });

  it("public は 4 本、sugukuru は 7 本のプロンプトを登録し、service_pricing_benchmark は両方で有効", async () => {
    const publicApp = createEditionApp("public");
    const sugukuruApp = createEditionApp("sugukuru");

    const pub = await initSession(publicApp);
    const sug = await initSession(sugukuruApp);

    expect(pub.serverInfo.name).toBe("japan-foreign-workforce-data");
    expect(sug.serverInfo.name).toBe("ssw-workforce-intel-mcp");

    const pubPromptsRes = (await callRpc(publicApp, pub.sessionId, "prompts/list", {}, 2)) as {
      result: { prompts: Array<{ name: string }> };
    };
    const sugPromptsRes = (await callRpc(sugukuruApp, sug.sessionId, "prompts/list", {}, 2)) as {
      result: { prompts: Array<{ name: string }> };
    };

    const pubNames = pubPromptsRes.result.prompts.map((p) => p.name);
    const sugNames = sugPromptsRes.result.prompts.map((p) => p.name);

    expect(pubNames).toHaveLength(4);
    expect(pubNames).toEqual(
      expect.arrayContaining([
        "workforce_briefing",
        "recruitment_strategy",
        "compare_industries",
        "service_pricing_benchmark",
      ]),
    );

    expect(sugNames).toHaveLength(7);
    expect(sugNames).toEqual(
      expect.arrayContaining([
        ...pubNames,
        "weekly_sales_pipeline_review",
        "zero_standby_relay_ops",
        "executive_branch_and_lpk_review",
      ]),
    );

    const pubPricingPrompt = await callRpc(
      publicApp,
      pub.sessionId,
      "prompts/get",
      {
        name: "service_pricing_benchmark",
        arguments: { industry: "農業", prefecture: "愛知県" },
      },
      3,
    );
    const sugPricingPrompt = await callRpc(
      sugukuruApp,
      sug.sessionId,
      "prompts/get",
      {
        name: "service_pricing_benchmark",
        arguments: { industry: "農業", prefecture: "愛知県" },
      },
      3,
    );

    expect(findForbidden(JSON.stringify(pubPricingPrompt))).toEqual([]);
    expect(JSON.stringify(sugPricingPrompt)).toContain("sugukuru-data");
  });

  it("両エディションで全 29 ツールが readOnlyHint: true と destructiveHint: false を持つ", async () => {
    for (const edition of ["public", "sugukuru"] as const) {
      const editionApp = createEditionApp(edition);
      const { sessionId } = await initSession(editionApp);
      const listRes = (await callRpc(editionApp, sessionId, "tools/list", {}, 2)) as {
        result: {
          tools: Array<{
            name: string;
            title?: string;
            inputSchema?: { properties?: Record<string, { description?: string }> };
            annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
          }>;
        };
      };

      const tools = listRes.result.tools;
      expect(tools).toHaveLength(29);
      expect(Buffer.byteLength(JSON.stringify(tools), "utf-8")).toBeLessThan(65_536);
      for (const tool of tools) {
        expect(tool.title?.trim().length).toBeGreaterThan(0);
        expect(tool.annotations?.readOnlyHint).toBe(true);
        expect(tool.annotations?.destructiveHint).toBe(false);
        for (const [propName, propSchema] of Object.entries(tool.inputSchema?.properties ?? {})) {
          expect(propSchema.description?.trim().length, `${tool.name}.${propName}`).toBeGreaterThan(0);
        }
      }

      if (edition === "public") {
        expect(findForbidden(JSON.stringify(tools))).toEqual([]);
      }
    }
  });

  it("public では sugukuru-contracts.json と内部名称を完全に隔離し、sugukuru では契約データを保持する", async () => {
    const publicApp = createEditionApp("public");
    const sugukuruApp = createEditionApp("sugukuru");

    const pub = await initSession(publicApp);
    const sug = await initSession(sugukuruApp);

    // 1. intel_get_sending_org_capacity
    const pubCap = (await callRpc(
      publicApp,
      pub.sessionId,
      "tools/call",
      { name: "intel_get_sending_org_capacity", arguments: { industry: "農業" } },
      10,
    )) as {
      result: {
        structuredContent: {
          totalContractedOrgs: number;
          totalAnnualCapacity: number;
          byIndustry: unknown[];
          kp2miApprovedTotal: number;
          channelSummary?: unknown;
        };
      };
    };
    const sugCap = (await callRpc(
      sugukuruApp,
      sug.sessionId,
      "tools/call",
      { name: "intel_get_sending_org_capacity", arguments: { industry: "農業" } },
      10,
    )) as {
      result: {
        structuredContent: {
          totalContractedOrgs: number;
          totalAnnualCapacity: number;
          byIndustry: unknown[];
          kp2miApprovedTotal: number;
          channelSummary?: unknown;
        };
      };
    };

    expect(pubCap.result.structuredContent.totalContractedOrgs).toBeGreaterThan(0);
    expect(pubCap.result.structuredContent.totalAnnualCapacity).toBeGreaterThan(0);
    expect(pubCap.result.structuredContent.byIndustry.length).toBeGreaterThan(0);
    expect(pubCap.result.structuredContent.channelSummary).toBeUndefined();
    expect(pubCap.result.structuredContent.kp2miApprovedTotal).toBeGreaterThan(0);
    expect(findForbidden(JSON.stringify(pubCap))).toEqual([]);

    expect(sugCap.result.structuredContent.totalContractedOrgs).toBeGreaterThan(0);
    expect(sugCap.result.structuredContent.totalAnnualCapacity).toBeGreaterThan(0);
    expect(sugCap.result.structuredContent.byIndustry.length).toBeGreaterThan(0);
    expect(sugCap.result.structuredContent.channelSummary).toBeDefined();

    // 2. Other operational & branch/article tools in public mode must emit zero proprietary strings
    const publicCalls: Array<[string, Record<string, unknown>]> = [
      [
        "intel_plan_recruitment_leadtime",
        {
          targetStartDate: "2027-07-01",
          currentDate: "2026-12-01",
          prefecture: "愛知県",
          requestedCount: 5,
          track: "all",
        },
      ],
      [
        "intel_generate_sales_pitch_pack",
        {
          prefecture: "愛知県",
          cropTypes: ["露地野菜"],
          requestedCount: 5,
          targetStartMonth: "2027-07",
        },
      ],
      [
        "intel_optimize_dispatch_relay",
        {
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
      ],
      [
        "intel_simulate_dispatch_unit_economics",
        { prefecture: "愛知県", cropTypes: ["施設園芸"], hourlyRateYen: 1200 },
      ],
      ["intel_find_branch_candidates_v2", { industry: "農業", topN: 5 }],
      ["intel_generate_insight_article", { industry: "農業", targetPlatform: "internal" }],
      ["intel_find_subsidies_for_employer", { industry: "農業", prefecture: "茨城県" }],
    ];

    let rpcId = 20;
    for (const [name, args] of publicCalls) {
      const res = await callRpc(publicApp, pub.sessionId, "tools/call", { name, arguments: args }, rpcId++);
      const serialized = JSON.stringify(res);
      expect(findForbidden(serialized)).toEqual([]);
      expect(serialized).not.toContain("PUBLIC_MCP_JP_GATEWAY_URL");
    }

    // 3. Attribution resource in public mode hides internal ops entry
    const pubAttr = await callRpc(
      publicApp,
      pub.sessionId,
      "resources/read",
      { uri: UI_URIS.attribution },
      rpcId++,
    );
    expect(findForbidden(JSON.stringify(pubAttr))).toEqual([]);

    const sugAttr = await callRpc(
      sugukuruApp,
      sug.sessionId,
      "resources/read",
      { uri: UI_URIS.attribution },
      rpcId++,
    );
    expect(JSON.stringify(sugAttr)).toContain("workforce-internal-ops");
  });

  it("MCP_EDITION=public で src/index.ts の HTTP エンドポイントが公開メタデータを返す", async () => {
    const prevEdition = process.env.MCP_EDITION;
    const prevChallenge = process.env.OPENAI_APPS_CHALLENGE;
    process.env.MCP_EDITION = "public";
    try {
      vi.resetModules();
      const { app: publicHttpApp } = await import("../src/index.js");

      const healthRes = await publicHttpApp.request("/health");
      expect(healthRes.status).toBe(200);
      const healthJson = (await healthRes.json()) as Record<string, unknown>;
      expect(healthJson.edition).toBe("public");
      expect(healthJson.service).toBe("japan-foreign-workforce-data");

      const wkRes = await publicHttpApp.request("/.well-known/mcp.json");
      expect(wkRes.status).toBe(200);
      const wkText = await wkRes.text();
      const wkJson = JSON.parse(wkText) as Record<string, unknown>;
      expect(wkJson.name).toBe("japan-foreign-workforce-data");
      expect(wkJson.title).toBe("日本の外国人雇用・賃金と単価データ");
      expect(wkJson.title_en).toBe("Japan Foreign Workforce Wage & Pricing Data");
      expect(String(wkJson.description)).toContain("[EN]");
      expect(wkJson.privacy_policy).toBe("/privacy");
      expect(wkJson.terms_of_service).toBe("/terms");
      expect(findForbidden(wkText)).toEqual([]);

      delete process.env.OPENAI_APPS_CHALLENGE;
      const chUnset = await publicHttpApp.request("/.well-known/openai-apps-challenge");
      expect(chUnset.status).toBe(404);
      expect(await chUnset.json()).toEqual({ error: "not_configured" });

      process.env.OPENAI_APPS_CHALLENGE = "openai-challenge-xyz";
      const chSet = await publicHttpApp.request("/.well-known/openai-apps-challenge");
      expect(chSet.status).toBe(200);
      expect(await chSet.text()).toBe("openai-challenge-xyz");

      const privHtml = await (await publicHttpApp.request("/privacy")).text();
      const termsHtml = await (await publicHttpApp.request("/terms")).text();
      expect(privHtml).toContain('<html lang="ja">');
      expect(termsHtml).toContain('<html lang="ja">');
      expect(privHtml.indexOf("<h2>日本語</h2>")).toBeLessThan(privHtml.indexOf("<h2>English"));
      expect(termsHtml.indexOf("<h2>日本語</h2>")).toBeLessThan(termsHtml.indexOf("<h2>English"));
      expect(findForbidden(privHtml)).toEqual([]);
      expect(findForbidden(termsHtml)).toEqual([]);
    } finally {
      if (prevEdition === undefined) {
        delete process.env.MCP_EDITION;
      } else {
        process.env.MCP_EDITION = prevEdition;
      }
      if (prevChallenge === undefined) {
        delete process.env.OPENAI_APPS_CHALLENGE;
      } else {
        process.env.OPENAI_APPS_CHALLENGE = prevChallenge;
      }
      vi.resetModules();
    }
  });
});
