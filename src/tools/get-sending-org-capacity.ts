/**
 * intel_get_sending_org_capacity — 送出機関のキャパシティ情報ツール（PII フリー）。
 * Tool for sending organization capacity information (PII-free).
 * Tool untuk informasi kapasitas organisasi pengirim (bebas PII).
 *
 * 個人情報（名前・住所・電話番号等）は一切出力しない。
 * No personal information (names, addresses, phone numbers, etc.) is ever exposed.
 * Tidak ada informasi pribadi (nama, alamat, nomor telepon, dll.) yang pernah ditampilkan.
 */

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { IntelEngine } from "../core/index.js";
import { containsPii } from "../security/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { withToolSpan } from "../observability.js";

// データファイルのデフォルトパス
// Default paths for data files
// Path default untuk file data
const DEFAULT_DATA_DIR = resolve(import.meta.dirname ?? ".", "../data/sending-orgs");

const InputSchema = z
  .object({
    industry: z.string().optional().describe("対象分野 / Target industry / Bidang target"),
  })
  .strict();

// BP2MI 認定送出機関の JSON 型定義
// BP2MI approved sending org JSON type definition
// Definisi tipe JSON organisasi pengirim yang disetujui BP2MI
interface Bp2miRow {
  orgId: string;
  orgName: string;
  country: string;
  province: string;
  industries: string[];
  approvalStatus: string;
  approvalDate: string;
  annualCapacity: number;
}

interface Bp2miData {
  rows: Bp2miRow[];
  publishedAt: string;
}

// スグクル契約送出機関の JSON 型定義
// Sugukuru contract sending org JSON type definition
// Definisi tipe JSON organisasi pengirim kontrak Sugukuru
interface ContractRow {
  sendingOrgId: string;
  contractDate: string;
  maxAnnualWorkers: number;
  industries: string[];
  isActive: boolean;
}

interface ContractData {
  rows: ContractRow[];
  updatedAt: string;
}

interface IndustryCapacity {
  industry: string;
  orgs: number;
  capacity: number;
}

interface SendingOrgCapacityOutput {
  [key: string]: unknown;
  totalContractedOrgs: number;
  totalAnnualCapacity: number;
  byIndustry: IndustryCapacity[];
  bp2miApprovedTotal: number;
  degraded: boolean;
  degradedReasons: string[];
  confidence: {
    overall: "actual" | "estimated" | "mixed";
    perField: Record<string, "actual" | "estimated" | "missing">;
    methodology: string;
  };
  attribution: {
    source: string;
    license: string;
    asOf: string;
    note: string;
  };
}

/**
 * intel_get_sending_org_capacity ツールを登録する。
 * Register the intel_get_sending_org_capacity tool.
 * Mendaftarkan tool intel_get_sending_org_capacity.
 */
export function registerGetSendingOrgCapacity(
  server: McpServer,
  _engine: IntelEngine,
  dataDir?: string,
): void {
  const resolvedDataDir = dataDir ?? DEFAULT_DATA_DIR;

  server.tool(
    "intel_get_sending_org_capacity",
    "送出機関（インドネシア BP2MI 認定）の契約キャパシティを取得する（PII フリー: 機関 ID と数値のみ）。" +
      " Get sending organization capacity (BP2MI-approved, Indonesia). PII-free: org IDs and numbers only." +
      " Mendapatkan kapasitas organisasi pengirim (disetujui BP2MI, Indonesia). Bebas PII: hanya ID org dan angka.",
    InputSchema.shape,
    async (args: Record<string, unknown>) => {
      const parsed = InputSchema.safeParse(args);
      if (!parsed.success) {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ error: parsed.error.flatten() }),
            },
          ],
          isError: true,
        };
      }

      if (parsed.data.industry && containsPii(parsed.data.industry)) {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ error: "PII detected in input" }),
            },
          ],
          isError: true,
        };
      }

      const { industry } = parsed.data;
      const today = new Date().toISOString().slice(0, 10);

      return withToolSpan("get_sending_org_capacity", { industry: industry ?? "all" }, async () => {
        try {
          // JSON ファイル読み込み
          // Load JSON data files
          // Muat file data JSON
          const [bp2miRaw, contractsRaw] = await Promise.all([
            readFile(resolve(resolvedDataDir, "bp2mi-approved.json"), "utf-8"),
            readFile(resolve(resolvedDataDir, "sugukuru-contracts.json"), "utf-8"),
          ]);

          const bp2miData = JSON.parse(bp2miRaw) as Bp2miData;
          const contractsData = JSON.parse(contractsRaw) as ContractData;

          // 分野フィルタ適用
          // Apply industry filter
          // Terapkan filter bidang
          let filteredBp2mi = bp2miData.rows.filter((r) => r.approvalStatus === "approved");
          let filteredContracts = contractsData.rows.filter((r) => r.isActive);

          if (industry) {
            filteredBp2mi = filteredBp2mi.filter((r) => r.industries.includes(industry));
            filteredContracts = filteredContracts.filter((r) => r.industries.includes(industry));
          }

          // 契約先ごとの分野別集計
          // Aggregate by industry per contracted org
          // Agregasi per bidang per org yang dikontrak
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

          const byIndustry: IndustryCapacity[] = [...industryMap.entries()].map(([ind, data]) => ({
            industry: ind,
            orgs: data.orgs.size,
            capacity: data.capacity,
          }));

          const totalContractedOrgs = new Set(filteredContracts.map((c) => c.sendingOrgId)).size;
          const totalAnnualCapacity = filteredContracts.reduce(
            (sum, c) => sum + c.maxAnnualWorkers,
            0,
          );

          // 縮退判定 / Degradation check / Pemeriksaan degradasi
          const degradedReasons: string[] = [];
          if (filteredContracts.length === 0) {
            degradedReasons.push("契約データなし / No contract data / Tidak ada data kontrak");
          }
          if (filteredBp2mi.length === 0) {
            degradedReasons.push(
              "BP2MI 認定データなし / No BP2MI approval data / Tidak ada data persetujuan BP2MI",
            );
          }

          const output: SendingOrgCapacityOutput = {
            totalContractedOrgs,
            totalAnnualCapacity,
            byIndustry,
            bp2miApprovedTotal: filteredBp2mi.length,
            degraded: degradedReasons.length > 0,
            degradedReasons,
            confidence: {
              overall: "actual",
              perField: {
                totalContractedOrgs: "actual",
                totalAnnualCapacity: "actual",
                byIndustry: "actual",
                bp2miApprovedTotal: "actual",
              },
              methodology: "スグクル契約データ + BP2MI 認定送出機関リストから集計。",
            },
            attribution: {
              source: "BP2MI 認定送出機関リスト + スグクル契約データ",
              license: "Proprietary",
              asOf: today,
              note: "PII フリー: 機関 ID と数値のみを出力。個人情報は含まれません。",
            },
          };

          return {
            content: [{ type: "text" as const, text: JSON.stringify(output, null, 2) }],
            structuredContent: { ...output } as Record<string, unknown>,
          };
        } catch (err) {
          const code = (err as NodeJS.ErrnoException).code;
          if (code === "ENOENT") {
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify({
                    error:
                      "送出機関データファイルが見つかりません / Sending org data files not found",
                  }),
                },
              ],
              isError: true,
            };
          }
          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify({
                  error: "送出機関データの読み込みに失敗しました / Failed to load sending org data",
                }),
              },
            ],
            isError: true,
          };
        }
      });
    },
  );
}
