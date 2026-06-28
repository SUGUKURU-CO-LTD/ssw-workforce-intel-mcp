/**
 * テスト用共通ヘルパー。
 * Common test helpers.
 * Helper pengujian umum.
 */

import type { DataFetcher, WageInsightsFetcher } from "../src/core/index.js";
import { InMemoryCache, IntelEngine } from "../src/core/index.js";
import type { SswStatsRow } from "../src/types/intel.js";

export const DEFAULT_ROWS: SswStatsRow[] = [
  { prefecture: "鹿児島県", industry: "農業", count: 2400, asOf: "2026-03-31" },
  { prefecture: "茨城県", industry: "農業", count: 1800, asOf: "2026-03-31" },
  { prefecture: "熊本県", industry: "農業", count: 1200, asOf: "2026-03-31" },
];

export function createFakeEngine(
  rows: SswStatsRow[] = DEFAULT_ROWS,
  options?: { wageInsightsFetcher?: WageInsightsFetcher | undefined },
): IntelEngine {
  const fetcher: DataFetcher = {
    fetchSswStats: async () => rows,
    fetchLaborStats: async () => [],
    fetchSupportOrgStats: async () => [],
  };
  return new IntelEngine({
    dataFetcher: fetcher,
    cache: new InMemoryCache(),
    wageInsightsFetcher: options?.wageInsightsFetcher,
  });
}

/**
 * server.tool() / server.registerTool() の両パターンに対応するフェイクサーバー。
 * Fake server that handles both server.tool() and server.registerTool() registration patterns.
 * Server palsu yang menangani kedua pola registrasi server.tool() dan server.registerTool().
 */
export function createFakeServer() {
  const registered: { name: string; config?: unknown; handler: (...args: unknown[]) => unknown }[] =
    [];
  return {
    registerTool: (name: string, config: unknown, handler: (...args: unknown[]) => unknown) => {
      registered.push({ name, config, handler });
      return { name, enable: () => {}, disable: () => {}, update: () => {}, remove: () => {} };
    },
    tool: (name: string, _desc: unknown, _schema: unknown, handler?: unknown) => {
      const h = typeof _schema === "function" ? _schema : handler;
      registered.push({ name, handler: h as (...args: unknown[]) => unknown });
    },
    call: async (name: string, args: unknown) => {
      const t = registered.find((r) => r.name === name);
      if (!t) throw new Error(`Tool ${name} not registered`);
      return t.handler(args, {});
    },
    registered,
  };
}
