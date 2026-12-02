/**
 * 公式統計データ自動取り込み・検証 CLI（Cloud Scheduler / CI / 手動検証対応）。
 * Scheduled ingestion & Zod validation CLI for official Japanese & Indonesian workforce datasets.
 *
 * Usage:
 *   tsx scripts/ingest-official-data.ts --validate-only
 *   tsx scripts/ingest-official-data.ts --dry-run --source=all
 *   tsx scripts/ingest-official-data.ts --source=isa
 *   tsx scripts/ingest-official-data.ts --write-manifest
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import {
  ExamStatsRowSchema,
  ProductionStatsRowSchema,
  SupportOrgRegistryRowSchema,
} from "../src/types/intel-datasets.js";
import { EStatClient } from "../src/utils/estat-client.js";

const REPO_ROOT = resolve(import.meta.dirname ?? ".", "..");

export type IngestSource = "all" | "mhlw" | "isa" | "maff" | "estat";

export interface CliOptions {
  validateOnly: boolean;
  dryRun: boolean;
  writeManifest: boolean;
  source: IngestSource;
}

export function parseCliArgs(argv: string[]): CliOptions {
  let validateOnly = false;
  let dryRun = false;
  let writeManifest = false;
  let source: IngestSource = "all";

  for (const arg of argv) {
    if (arg === "--validate-only") validateOnly = true;
    else if (arg === "--dry-run") dryRun = true;
    else if (arg === "--write-manifest") writeManifest = true;
    else if (arg.startsWith("--source=")) {
      const val = arg.slice("--source=".length);
      if (val === "all" || val === "mhlw" || val === "isa" || val === "maff" || val === "estat") {
        source = val;
      } else {
        throw new Error(`Invalid --source value: ${val}. Expected all|mhlw|isa|maff|estat`);
      }
    }
  }
  return { validateOnly, dryRun, writeManifest, source };
}

// ============================================================================
// Zod schemas for bundled CSV & JSON datasets
// ============================================================================

const MinWageCsvRowSchema = z.object({
  prefecture: z.string().min(1),
  minimum_wage_yen: z.number().int().min(800).max(3000),
  effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  fiscal_year: z.number().int().min(2024).max(2035),
});

const SswSnapshotCsvRowSchema = z.object({
  prefecture: z.string().min(1),
  industry: z.string().min(1),
  count: z.number().int().nonnegative(),
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  ssw1Count: z.number().int().nonnegative().optional(),
  ssw2Count: z.number().int().nonnegative().optional(),
});

const HistoricalSswCsvRowSchema = z.object({
  year: z.number().int().min(2019).max(2035),
  industry: z.string().min(1),
  count: z.number().int().nonnegative(),
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  ssw2Count: z.number().int().nonnegative().optional(),
});

const WageByVisaCsvRowSchema = z.object({
  year: z.number().int().min(2019).max(2035),
  visaStatus: z.enum([
    "total",
    "professional_technical",
    "ssw",
    "status_based",
    "technical_intern",
    "other",
  ]),
  monthlyWageYen: z.number().int().positive(),
  ageAvgYears: z.number().positive(),
  tenureAvgYears: z.number().nonnegative(),
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

const WageByIndustryCsvRowSchema = z.object({
  industry: z.string().min(1),
  monthlyWageYen: z.number().int().positive(),
  ageAvgYears: z.number().positive(),
  tenureAvgYears: z.number().nonnegative(),
  year: z.number().int().min(2019).max(2035),
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

const WageByTenureCsvRowSchema = z.object({
  industry: z.string().min(1),
  tenureBand: z.enum(["0", "1-4", "5-9", "10-14", "15-19", "20-24", "25-29", "30+"]),
  monthlyWageYen: z.number().int().positive(),
  year: z.number().int().min(2019).max(2035),
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

const ProductionJsonSchema = z.object({
  year: z.number().int().min(2020),
  rows: z.array(ProductionStatsRowSchema).length(47),
});

const MunicipalityRecordJsonSchema = z.object({
  municipality: z.string().min(1),
  municipalityCode: z.string().min(5),
  prefecture: z.string().min(1),
  prefCode: z.string().length(2),
  agriculturalOutputOkuYen: z.number().nonnegative(),
  livestockSharePct: z.number().min(0).max(100),
  primaryCrops: z.array(z.string()).min(1),
  seasonalityProfile: z.string().min(1),
  lat: z.number().min(20).max(46),
  lng: z.number().min(122).max(154),
  year: z.number().int().min(2020),
});

const MunicipalitiesJsonSchema = z.object({
  year: z.number().int().min(2020),
  municipalities: z.array(MunicipalityRecordJsonSchema).min(15),
});

const AgriCensusEntrySchema = z.object({
  prefecture: z.string().min(1),
  prefCode: z.string().length(2),
  coreAgriWorkers2025: z.number().int().nonnegative(),
  coreAgriWorkers2020: z.number().int().nonnegative(),
  coreAgriWorkersChangePct: z.number(),
  averageAgeCoreAgri: z.number().positive(),
  age65PlusRate: z.number().min(0).max(1),
  age60PlusRate: z.number().min(0).max(1),
  managementEntities2025: z.number().int().nonnegative(),
  corporateEntities2025: z.number().int().nonnegative(),
  hiredAgriWorkers2025: z.number().int().nonnegative(),
});

const AgriCensusJsonSchema = z.object({
  year: z.literal(2025),
  national: AgriCensusEntrySchema,
  prefectures: z.array(AgriCensusEntrySchema).length(47),
});

const PrefecturePopulationsJsonSchema = z.object({
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  nationalTotal: z.number().int().positive(),
  prefectures: z
    .array(
      z.object({
        prefecture: z.string().min(1),
        prefCode: z.string().length(2),
        population: z.number().int().positive(),
      }),
    )
    .length(47),
});

const SupportOrgsJsonSchema = z.object({
  publishedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  rows: z.array(SupportOrgRegistryRowSchema).min(10000),
});

const ExamStatsJsonSchema = z.object({
  periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  rows: z.array(ExamStatsRowSchema).min(1),
});

const SendingOrgRowSchema = z.object({
  orgId: z.string().min(1),
  orgName: z.string().min(1),
  country: z.string().min(1),
  province: z.string().min(1),
  industries: z.array(z.string()).min(1),
  approvalStatus: z.string().min(1),
  approvalDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  annualCapacity: z.number().int().nonnegative(),
});

const SendingOrgsJsonSchema = z.object({
  publishedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  rows: z.array(SendingOrgRowSchema).min(1),
});

const SugukuruContractsJsonSchema = z.object({
  updatedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  rows: z
    .array(
      z.object({
        sendingOrgId: z.string().min(1),
        contractDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        maxAnnualWorkers: z.number().int().positive(),
        industries: z.array(z.string()).min(1),
        isActive: z.boolean(),
      }),
    )
    .min(1),
});

const IsaCoeProcessingJsonSchema = z.object({
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  febAprPeakBufferDays: z.number().int().nonnegative(),
  bureaus: z
    .array(
      z.object({
        bureau: z.string().min(1),
        officialName: z.string().min(1),
        coeAvgDays: z.number().positive(),
        statusChangeAvgDays: z.number().positive(),
        renewalAvgDays: z.number().positive(),
        jurisdictionPrefectures: z.array(z.string()).min(1),
      }),
    )
    .length(8),
});

// ============================================================================
// CSV helper
// ============================================================================

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let buf = "";
  let inQuote = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuote && line[i + 1] === '"') {
        buf += '"';
        i++;
      } else {
        inQuote = !inQuote;
      }
    } else if (ch === "," && !inQuote) {
      out.push(buf);
      buf = "";
    } else {
      buf += ch;
    }
  }
  out.push(buf);
  return out.map((c) => c.trim());
}

function readCsvRows(relPath: string, headerPrefix: string): string[][] {
  const content = readFileSync(resolve(REPO_ROOT, relPath), "utf-8");
  const rows: string[][] = [];
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.toLowerCase().startsWith(headerPrefix.toLowerCase())) continue;
    rows.push(splitCsvLine(line));
  }
  return rows;
}

function sha256File(relPath: string): { sha256: string; bytes: number } {
  const buf = readFileSync(resolve(REPO_ROOT, relPath));
  return {
    sha256: createHash("sha256").update(buf).digest("hex"),
    bytes: buf.length,
  };
}

// ============================================================================
// Dataset validation + manifest computation
// ============================================================================

export interface ValidationEntry {
  path: string;
  recordCount: number;
  sha256: string;
  bytes: number;
  valid: boolean;
  error?: string;
}

export function validateAllDatasets(): { ok: boolean; entries: ValidationEntry[] } {
  const entries: ValidationEntry[] = [];

  const runCheck = (path: string, fn: () => number): void => {
    try {
      const recordCount = fn();
      const { sha256, bytes } = sha256File(path);
      entries.push({ path, recordCount, sha256, bytes, valid: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      let sha256 = "";
      let bytes = 0;
      if (existsSync(resolve(REPO_ROOT, path))) {
        ({ sha256, bytes } = sha256File(path));
      }
      entries.push({ path, recordCount: 0, sha256, bytes, valid: false, error: msg });
    }
  };

  runCheck("data/minimum-wage-by-prefecture.csv", () => {
    const rows = readCsvRows("data/minimum-wage-by-prefecture.csv", "prefecture,");
    const parsed = rows.map((c) =>
      MinWageCsvRowSchema.parse({
        prefecture: c[0],
        minimum_wage_yen: Number(c[1]),
        effective_from: c[2],
        fiscal_year: Number(c[3]),
      }),
    );
    if (parsed.length !== 47) throw new Error(`Expected 47 prefectures, got ${parsed.length}`);
    return parsed.length;
  });

  runCheck("data/ssw-stats-2026-06.csv", () => {
    const rows = readCsvRows("data/ssw-stats-2026-06.csv", "prefecture,");
    const parsed = rows.map((c) =>
      SswSnapshotCsvRowSchema.parse({
        prefecture: c[0],
        industry: c[1],
        count: Number(c[2]),
        asOf: c[3],
        ssw1Count: c[4] !== undefined ? Number(c[4]) : undefined,
        ssw2Count: c[5] !== undefined ? Number(c[5]) : undefined,
      }),
    );
    const prefs = new Set(parsed.map((r) => r.prefecture));
    if (prefs.size !== 47) throw new Error(`Expected 47 prefectures, got ${prefs.size}`);
    return parsed.length;
  });

  runCheck("data/ssw-stats-historical.csv", () => {
    const rows = readCsvRows("data/ssw-stats-historical.csv", "year,");
    const parsed = rows.map((c) =>
      HistoricalSswCsvRowSchema.parse({
        year: Number(c[0]),
        industry: c[1],
        count: Number(c[2]),
        asOf: c[3],
        ssw2Count: c[4] ? Number(c[4]) : undefined,
      }),
    );
    if (!parsed.some((r) => r.year === 2026)) throw new Error("Missing 2026 rows");
    return parsed.length;
  });

  runCheck("data/wage-by-visa-historical.csv", () => {
    const rows = readCsvRows("data/wage-by-visa-historical.csv", "year,");
    const parsed = rows.map((c) =>
      WageByVisaCsvRowSchema.parse({
        year: Number(c[0]),
        visaStatus: c[1],
        monthlyWageYen: Number(c[2]),
        ageAvgYears: Number(c[3]),
        tenureAvgYears: Number(c[4]),
        asOf: c[5],
      }),
    );
    if (!parsed.some((r) => r.year === 2025)) throw new Error("Missing 2025 rows");
    return parsed.length;
  });

  runCheck("data/wage-by-industry-foreign.csv", () => {
    const rows = readCsvRows("data/wage-by-industry-foreign.csv", "industry,");
    const parsed = rows.map((c) =>
      WageByIndustryCsvRowSchema.parse({
        industry: c[0],
        monthlyWageYen: Number(c[1]),
        ageAvgYears: Number(c[2]),
        tenureAvgYears: Number(c[3]),
        year: Number(c[4]),
        asOf: c[5],
      }),
    );
    if (!parsed.some((r) => r.year === 2025)) throw new Error("Missing 2025 rows");
    return parsed.length;
  });

  runCheck("data/wage-by-industry-tenure.csv", () => {
    const rows = readCsvRows("data/wage-by-industry-tenure.csv", "industry,");
    const parsed = rows.map((c) =>
      WageByTenureCsvRowSchema.parse({
        industry: c[0],
        tenureBand: c[1],
        monthlyWageYen: Number(c[2]),
        year: Number(c[5]),
        asOf: c[6],
      }),
    );
    if (parsed.filter((r) => r.year === 2025).length < 8) {
      throw new Error("Expected all 8 tenure bands for 2025");
    }
    return parsed.length;
  });

  runCheck("data/production-stats/latest.json", () => {
    const data = ProductionJsonSchema.parse(
      JSON.parse(readFileSync(resolve(REPO_ROOT, "data/production-stats/latest.json"), "utf-8")),
    );
    return data.rows.length;
  });

  runCheck("data/production-stats/municipalities-2024.json", () => {
    const data = MunicipalitiesJsonSchema.parse(
      JSON.parse(
        readFileSync(resolve(REPO_ROOT, "data/production-stats/municipalities-2024.json"), "utf-8"),
      ),
    );
    return data.municipalities.length;
  });

  runCheck("data/agri-census-2025.json", () => {
    const data = AgriCensusJsonSchema.parse(
      JSON.parse(readFileSync(resolve(REPO_ROOT, "data/agri-census-2025.json"), "utf-8")),
    );
    return data.prefectures.length;
  });

  runCheck("data/prefecture-populations.json", () => {
    const data = PrefecturePopulationsJsonSchema.parse(
      JSON.parse(readFileSync(resolve(REPO_ROOT, "data/prefecture-populations.json"), "utf-8")),
    );
    return data.prefectures.length;
  });

  runCheck("data/isa-coe-processing-days.json", () => {
    const data = IsaCoeProcessingJsonSchema.parse(
      JSON.parse(readFileSync(resolve(REPO_ROOT, "data/isa-coe-processing-days.json"), "utf-8")),
    );
    return data.bureaus.length;
  });

  runCheck("src/data/support-orgs/latest.json", () => {
    const data = SupportOrgsJsonSchema.parse(
      JSON.parse(readFileSync(resolve(REPO_ROOT, "src/data/support-orgs/latest.json"), "utf-8")),
    );
    const prefs = new Set(data.rows.map((r) => r.prefecture));
    if (prefs.size !== 47) throw new Error(`Expected 47 prefectures, got ${prefs.size}`);
    return data.rows.length;
  });

  runCheck("src/data/exam-stats/latest.json", () => {
    const data = ExamStatsJsonSchema.parse(
      JSON.parse(readFileSync(resolve(REPO_ROOT, "src/data/exam-stats/latest.json"), "utf-8")),
    );
    return data.rows.length;
  });

  runCheck("src/data/sending-orgs/kp2mi-approved.json", () => {
    const data = SendingOrgsJsonSchema.parse(
      JSON.parse(
        readFileSync(resolve(REPO_ROOT, "src/data/sending-orgs/kp2mi-approved.json"), "utf-8"),
      ),
    );
    return data.rows.length;
  });

  runCheck("src/data/sending-orgs/bp2mi-approved.json", () => {
    const data = SendingOrgsJsonSchema.parse(
      JSON.parse(
        readFileSync(resolve(REPO_ROOT, "src/data/sending-orgs/bp2mi-approved.json"), "utf-8"),
      ),
    );
    return data.rows.length;
  });

  runCheck("src/data/sending-orgs/sugukuru-contracts.json", () => {
    const data = SugukuruContractsJsonSchema.parse(
      JSON.parse(
        readFileSync(resolve(REPO_ROOT, "src/data/sending-orgs/sugukuru-contracts.json"), "utf-8"),
      ),
    );
    return data.rows.length;
  });

  return { ok: entries.every((e) => e.valid), entries };
}

export function writeManifest(entries: ValidationEntry[]): string {
  const manifestPath = resolve(REPO_ROOT, "data/manifest.json");
  const payload = {
    schemaVersion: "2026.12",
    generatedAt: new Date().toISOString(),
    files: entries.map(({ path, recordCount, sha256, bytes }) => ({
      path,
      recordCount,
      sha256,
      bytes,
    })),
  };
  writeFileSync(manifestPath, JSON.stringify(payload, null, 2) + "\n", "utf-8");
  return manifestPath;
}

// ============================================================================
// Live Official Fetchers (Cloud Scheduler / CI Automation)
// ============================================================================

async function discoverLinks(pageUrl: string, pattern: RegExp): Promise<string[]> {
  const res = await fetch(pageUrl, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${pageUrl}`);
  const html = await res.text();
  const base = new URL(pageUrl);
  const found: string[] = [];
  for (const m of html.matchAll(/href=["']([^"']+)["']/gi)) {
    const href = m[1];
    if (href && pattern.test(href)) {
      found.push(new URL(href, base).toString());
    }
  }
  return Array.from(new Set(found));
}

export async function probeLiveOfficialSources(source: IngestSource): Promise<Record<string, unknown>> {
  const results: Record<string, unknown> = {};

  if (source === "all" || source === "mhlw") {
    const minWageLinks = await discoverLinks(
      "https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/koyou_roudou/roudoukijun/minimumichiran/",
      /\.xlsx$/i,
    );
    results.mhlw = { minimumWageExcelUrls: minWageLinks };
  }

  if (source === "all" || source === "isa") {
    const [sswExcelUrls, supportOrgUrls, coePdfUrls] = await Promise.all([
      discoverLinks("https://www.moj.go.jp/isa/applications/ssw/nyuukokukanri07_00215.html", /\.xlsx$/i),
      discoverLinks("https://www.moj.go.jp/isa/applications/ssw/nyuukokukanri07_00205.html", /\.xlsx$/i),
      discoverLinks(
        "https://www.moj.go.jp/isa/applications/resources/nyuukokukanri07_00140.html",
        /\.pdf$/i,
      ),
    ]);
    results.isa = {
      sswExcelCount: sswExcelUrls.length,
      latestSswExcelSample: sswExcelUrls.slice(0, 6),
      supportOrgRegistryExcel: supportOrgUrls[0] ?? null,
      latestCoeProcessingPdf: coePdfUrls[0] ?? null,
    };
  }

  if (source === "all" || source === "maff") {
    const [prodLinks, muniLinks] = await Promise.all([
      discoverLinks("https://www.maff.go.jp/j/tokei/kouhyou/nougyou_sansyutu/", /lid=\d+/i),
      discoverLinks("https://www.maff.go.jp/j/tokei/kouhyou/sityoson_sansyutu/index.html", /\.xlsx$/i),
    ]);
    results.maff = {
      productionStatsEStatLists: prodLinks.slice(0, 4),
      municipalityExcelSample: muniLinks.slice(0, 4),
    };
  }

  if (source === "all" || source === "estat") {
    const appId = process.env.ESTAT_APP_ID;
    if (!appId) {
      results.estat = { skipped: true, reason: "ESTAT_APP_ID not set" };
    } else {
      const client = new EStatClient({ appId });
      const codes = ["00450222", "00450091", "00500201", "00500209"];
      const tables: Record<string, string | null> = {};
      for (const statsCode of codes) {
        const list = await client.getStatsList({ statsCode, limit: 3 });
        tables[statsCode] = list.tables[0]?.id ?? null;
      }
      results.estat = { discoveredLatestTables: tables };
    }
  }

  return results;
}

// ============================================================================
// CLI Entrypoint
// ============================================================================

async function main(): Promise<void> {
  const opts = parseCliArgs(process.argv.slice(2));
  const validation = validateAllDatasets();

  for (const entry of validation.entries) {
    const status = entry.valid ? "OK" : "FAIL";
    console.log(
      `[${status}] ${entry.path} (records=${entry.recordCount}, sha256=${entry.sha256.slice(0, 12)}...)` +
        (entry.error ? ` -> ${entry.error}` : ""),
    );
  }

  if (!validation.ok) {
    console.error("Dataset validation failed.");
    process.exitCode = 1;
    return;
  }

  if (opts.writeManifest || (!opts.validateOnly && !opts.dryRun)) {
    const manifestPath = writeManifest(validation.entries);
    console.log(`Wrote SHA-256 manifest to ${manifestPath}`);
  }

  if (!opts.validateOnly) {
    const liveProbe = await probeLiveOfficialSources(opts.source);
    console.log("Live official source discovery:", JSON.stringify(liveProbe, null, 2));
    if (opts.dryRun) {
      console.log("Dry run complete; bundled datasets unchanged.");
    }
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch((err) => {
    console.error("Ingestion CLI error:", err);
    process.exit(1);
  });
}
