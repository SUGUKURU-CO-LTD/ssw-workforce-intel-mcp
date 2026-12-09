/**
 * intel_get_sending_org_capacity — 送出機関のキャパシティ情報ツール（KP2MI/SISKOP2MI 対応・PII フリー）。
 * 個人情報（機関名・住所・電話番号等）は一切出力しない。
 */

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { type IntelEngine, type McpEdition, normalizeIndustry } from "../core/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ConfidenceSchema, IntelAttributionSchema } from "../types/intel.js";
import { registerStandardTool } from "./register-standard-tool.js";

const DEFAULT_DATA_DIR = resolve(import.meta.dirname ?? ".", "../data/sending-orgs");

const INPUT_SCHEMA = z
  .object({
    industry: z.string().optional().describe("対象分野 / Target industry"),
  })
  .strict();

const OUTPUT_SCHEMA = z.object({
  agencyName: z.string(),
  totalContractedOrgs: z.number().int().nonnegative(),
  totalAnnualCapacity: z.number().int().nonnegative(),
  byIndustry: z.array(
    z.object({
      industry: z.string(),
      orgs: z.number().int().nonnegative(),
      capacity: z.number().int().nonnegative(),
    }),
  ),
  channelSummary: z
    .object({
      lombok_lpk: z
        .object({
          monthlyCohortSlots: z.number().int().nonnegative(),
          annualCapacity: z.number().int().nonnegative(),
          typicalLeadTimeDays: z.number().int().nonnegative(),
        })
        .optional(),
      domestic_transfer: z
        .object({
          monthlyCohortSlots: z.number().int().nonnegative(),
          annualCapacity: z.number().int().nonnegative(),
          typicalLeadTimeDays: z.number().int().nonnegative(),
        })
        .optional(),
    })
    .optional(),
  kp2miApprovedTotal: z.number().int().nonnegative(),
  bp2miApprovedTotal: z.number().int().nonnegative(),
  degraded: z.boolean(),
  degradedReasons: z.array(z.string()),
  confidence: ConfidenceSchema,
  attribution: IntelAttributionSchema,
});

interface Kp2miRow {
  orgId: string;
  industries: string[];
  approvalStatus: string;
  annualCapacity: number;
}

interface Kp2miData {
  agency?: {
    code?: string;
    officialNameJa?: string;
    portalUrl?: string;
  };
  rows: Kp2miRow[];
  publishedAt: string;
}

interface ContractRow {
  sendingOrgId: string;
  channelType?: string;
  maxAnnualWorkers: number;
  monthlyCohortSlots?: number;
  industries: string[];
  isActive: boolean;
}

interface ContractData {
  rows: ContractRow[];
  channelSummary?: {
    lombok_lpk?: {
      monthlyCohortSlots: number;
      annualCapacity: number;
      typicalLeadTimeDays: number;
    };
    domestic_transfer?: {
      monthlyCohortSlots: number;
      annualCapacity: number;
      typicalLeadTimeDays: number;
    };
  };
  updatedAt: string;
}

async function readKp2miFile(dataDir: string): Promise<{ data: Kp2miData; usedLegacyFile: boolean }> {
  try {
    const raw = await readFile(resolve(dataDir, "kp2mi-approved.json"), "utf-8");
    return { data: JSON.parse(raw) as Kp2miData, usedLegacyFile: false };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      const legacyRaw = await readFile(resolve(dataDir, "bp2mi-approved.json"), "utf-8");
      return { data: JSON.parse(legacyRaw) as Kp2miData, usedLegacyFile: true };
    }
    throw err;
  }
}

export function registerGetSendingOrgCapacity(
  server: Pick<McpServer, "registerTool">,
  _engine: IntelEngine,
  dataDir?: string,
  edition: McpEdition = "sugukuru",
): void {
  const resolvedDataDir = dataDir ?? DEFAULT_DATA_DIR;
  const isPublic = edition === "public";

  registerStandardTool(server, {
    name: "intel_get_sending_org_capacity",
    title: "インドネシア送出機関（KP2MI）キャパシティ / Indonesia Sending Org Capacity",
    description: isPublic
      ? "インドネシア移住労働者保護省（KP2MI / 旧BP2MI）認定送出機関の年間供給キャパシティ統計を返す（PIIフリー）。" +
        " Returns KP2MI-approved sending organization capacity in Indonesia (PII-free)."
      : "送出機関（KP2MI認定・ロンボクLPK・国内転職プール）の契約キャパシティを返す（PIIフリー）。" +
        " Returns sending organization capacity (KP2MI-approved, Indonesia, PII-free).",
    inputSchema: INPUT_SCHEMA,
    outputSchema: OUTPUT_SCHEMA,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    spanName: "get_sending_org_capacity",
    spanAttributes: (args) => ({ industry: args.industry ?? "all" }),
    handler: async (args) => {
      let industry: string | undefined;
      if (args.industry !== undefined) {
        const indNorm = normalizeIndustry(args.industry);
        if (!indNorm.ok) {
          return {
            isError: true as const,
            error: { message: indNorm.error, candidates: indNorm.candidates },
          };
        }
        industry = indNorm.value;
      }
      const today = new Date().toISOString().slice(0, 10);

      try {
        const { data: kp2miData, usedLegacyFile } = await readKp2miFile(resolvedDataDir);

        let filteredKp2mi = kp2miData.rows.filter((r) => r.approvalStatus === "approved");
        if (industry) {
          filteredKp2mi = filteredKp2mi.filter((r) => r.industries.includes(industry));
        }

        if (isPublic) {
          const industryMap = new Map<string, { orgs: Set<string>; capacity: number }>();
          for (const row of filteredKp2mi) {
            for (const ind of row.industries) {
              if (industry && ind !== industry) continue;
              const entry = industryMap.get(ind) ?? {
                orgs: new Set<string>(),
                capacity: 0,
              };
              entry.orgs.add(row.orgId);
              entry.capacity += row.annualCapacity;
              industryMap.set(ind, entry);
            }
          }

          const byIndustry = [...industryMap.entries()].map(([ind, data]) => ({
            industry: ind,
            orgs: data.orgs.size,
            capacity: data.capacity,
          }));
          const totalContractedOrgs = new Set(filteredKp2mi.map((r) => r.orgId)).size;
          const totalAnnualCapacity = filteredKp2mi.reduce((sum, r) => sum + r.annualCapacity, 0);

          const degradedReasons: string[] = [];
          if (usedLegacyFile) {
            degradedReasons.push(
              "kp2mi-approved.json が見つからないためレガシー bp2mi-approved.json を参照しました",
            );
          }
          if (filteredKp2mi.length === 0) {
            degradedReasons.push(
              "KP2MI 認定データなし / No KP2MI approval data / Tidak ada data persetujuan KP2MI",
            );
          }

          const isDegraded = degradedReasons.length > 0;
          const hasData = filteredKp2mi.length > 0;

          return {
            agencyName:
              kp2miData.agency?.officialNameJa ??
              "インドネシア移住労働者保護省（KP2MI / 旧BP2MI）",
            totalContractedOrgs,
            totalAnnualCapacity,
            byIndustry,
            kp2miApprovedTotal: filteredKp2mi.length,
            bp2miApprovedTotal: filteredKp2mi.length,
            degraded: isDegraded,
            degradedReasons,
            confidence: {
              overall: isDegraded ? ("degraded" as const) : ("actual" as const),
              perField: {
                totalContractedOrgs: hasData ? ("actual" as const) : ("missing" as const),
                totalAnnualCapacity: hasData ? ("actual" as const) : ("missing" as const),
                byIndustry: byIndustry.length > 0 ? ("actual" as const) : ("missing" as const),
                kp2miApprovedTotal: hasData ? ("actual" as const) : ("missing" as const),
              },
              methodology:
                "インドネシア移住労働者保護省（KP2MI / SISKOP2MI）公式認定送出機関リストから機関別・分野別キャパシティを集計。",
            },
            attribution: {
              sourceId: "kp2mi-siskop2mi",
              source: "KP2MI（旧BP2MI）公式認定送出機関リスト",
              sourceUrl: kp2miData.agency?.portalUrl ?? "https://siskop2mi.bp2mi.go.id/",
              license: "Public Official Portal (KP2MI)",
              asOf: today,
              note: "PII フリー: 公式認定件数および年間供給キャパシティの集計値のみを出力。個人名・送出機関名・所在地は含まれません。",
            },
          };
        }

        const contractsRaw = await readFile(resolve(resolvedDataDir, "sugukuru-contracts.json"), "utf-8");
        const contractsData = JSON.parse(contractsRaw) as ContractData;

        let filteredContracts = contractsData.rows.filter((r) => r.isActive);
        if (industry) {
          filteredContracts = filteredContracts.filter((r) => r.industries.includes(industry));
        }

        const industryMap = new Map<string, { orgs: Set<string>; capacity: number }>();

        for (const contract of filteredContracts) {
          for (const ind of contract.industries) {
            if (industry && ind !== industry) continue;
            const entry = industryMap.get(ind) ?? {
              orgs: new Set<string>(),
              capacity: 0,
            };
            entry.orgs.add(contract.sendingOrgId);
            entry.capacity += contract.maxAnnualWorkers;
            industryMap.set(ind, entry);
          }
        }

        const byIndustry = [...industryMap.entries()].map(([ind, data]) => ({
          industry: ind,
          orgs: data.orgs.size,
          capacity: data.capacity,
        }));

        const totalContractedOrgs = new Set(filteredContracts.map((c) => c.sendingOrgId)).size;
        const totalAnnualCapacity = filteredContracts.reduce(
          (sum, c) => sum + c.maxAnnualWorkers,
          0,
        );

        const degradedReasons: string[] = [];
        if (usedLegacyFile) {
          degradedReasons.push(
            "kp2mi-approved.json が見つからないためレガシー bp2mi-approved.json を参照しました",
          );
        }
        if (filteredContracts.length === 0) {
          degradedReasons.push("契約データなし / No contract data / Tidak ada data kontrak");
        }
        if (filteredKp2mi.length === 0) {
          degradedReasons.push(
            "KP2MI 認定データなし / No KP2MI approval data / Tidak ada data persetujuan KP2MI",
          );
        }

        const isDegraded = degradedReasons.length > 0;

        return {
          agencyName:
            kp2miData.agency?.officialNameJa ??
            "インドネシア移住労働者保護省（KP2MI / 旧BP2MI）",
          totalContractedOrgs,
          totalAnnualCapacity,
          byIndustry,
          ...(contractsData.channelSummary ? { channelSummary: contractsData.channelSummary } : {}),
          kp2miApprovedTotal: filteredKp2mi.length,
          bp2miApprovedTotal: filteredKp2mi.length,
          degraded: isDegraded,
          degradedReasons,
          confidence: {
            overall: isDegraded ? ("degraded" as const) : ("actual" as const),
            perField: {
              totalContractedOrgs: filteredContracts.length > 0 ? ("actual" as const) : ("missing" as const),
              totalAnnualCapacity: filteredContracts.length > 0 ? ("actual" as const) : ("missing" as const),
              byIndustry: byIndustry.length > 0 ? ("actual" as const) : ("missing" as const),
              kp2miApprovedTotal: filteredKp2mi.length > 0 ? ("actual" as const) : ("missing" as const),
            },
            methodology:
              "スグクル契約データ + インドネシア移住労働者保護省（KP2MI / SISKOP2MI）認定送出機関リストから集計。",
          },
          attribution: {
            sourceId: "kp2mi-siskop2mi",
            source: "KP2MI（旧BP2MI）認定送出機関リスト + スグクル契約データ",
            sourceUrl: kp2miData.agency?.portalUrl ?? "https://siskop2mi.bp2mi.go.id/",
            license: "Proprietary + Public Official Portal (KP2MI)",
            asOf: today,
            note: "PII フリー: 機関 ID と数値のみを出力。個人名・送出機関名・所在地等の識別情報は含まれません。",
          },
        };
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === "ENOENT") {
          return {
            isError: true as const,
            error: "送出機関データファイルが見つかりません / Sending org data files not found",
          };
        }
        return {
          isError: true as const,
          error: "送出機関データの読み込みに失敗しました / Failed to load sending org data",
        };
      }
    },
  });
}
