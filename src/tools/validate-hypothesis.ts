/**
 * intel_validate_hypothesis ツール。
 * ユーザーが提示した仮説を全 19 分野の最新統計に基づいて検証する。
 */

import {
  type IntelEngine,
  normalizeIndustry,
  normalizePrefecture,
  SSW_INDUSTRIES,
  SSW_INDUSTRY_NAMES,
} from "../core/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ConfidenceSchema, IntelAttributionSchema } from "../types/intel.js";
import {
  getEStatFallbackStatus,
  mergeDegradedState,
  registerStandardTool,
} from "./register-standard-tool.js";

const INPUT_SCHEMA = z
  .object({
    hypothesis: z
      .string()
      .min(1)
      .describe("検証する仮説 / Hypothesis to validate / Hipotesis yang akan divalidasi"),
    industry: z.string().optional().describe("対象分野 / Target industry / Bidang target"),
    prefecture: z
      .string()
      .optional()
      .describe("都道府県（省略時は全国） / Prefecture (all if omitted)"),
  })
  .strict();

const OUTPUT_SCHEMA = z.object({
  hypothesis: z.string(),
  verdict: z.enum(["supported", "partially_supported", "refuted", "insufficient_data"]),
  confidence: z.number(),
  evidence: z.array(
    z.object({
      source: z.string(),
      finding: z.string(),
      supports: z.boolean(),
    }),
  ),
  recommendation: z.string(),
  degraded: z.boolean().optional(),
  degradedReasons: z.array(z.string()).optional(),
  dataConfidence: ConfidenceSchema,
  attribution: IntelAttributionSchema,
});

const PREFECTURE_NAMES = [
  "北海道",
  "青森県",
  "岩手県",
  "宮城県",
  "秋田県",
  "山形県",
  "福島県",
  "茨城県",
  "栃木県",
  "群馬県",
  "埼玉県",
  "千葉県",
  "東京都",
  "神奈川県",
  "新潟県",
  "富山県",
  "石川県",
  "福井県",
  "山梨県",
  "長野県",
  "岐阜県",
  "静岡県",
  "愛知県",
  "三重県",
  "滋賀県",
  "京都府",
  "大阪府",
  "兵庫県",
  "奈良県",
  "和歌山県",
  "鳥取県",
  "島根県",
  "岡山県",
  "広島県",
  "山口県",
  "徳島県",
  "香川県",
  "愛媛県",
  "高知県",
  "福岡県",
  "佐賀県",
  "長崎県",
  "熊本県",
  "大分県",
  "宮崎県",
  "鹿児島県",
  "沖縄県",
];

const TREND_KEYWORDS: { keyword: string; direction: "up" | "down" | "stable" }[] = [
  { keyword: "急成長", direction: "up" },
  { keyword: "成長", direction: "up" },
  { keyword: "増加", direction: "up" },
  { keyword: "急増", direction: "up" },
  { keyword: "伸び", direction: "up" },
  { keyword: "拡大", direction: "up" },
  { keyword: "減少", direction: "down" },
  { keyword: "衰退", direction: "down" },
  { keyword: "縮小", direction: "down" },
  { keyword: "低下", direction: "down" },
  { keyword: "横ばい", direction: "stable" },
  { keyword: "安定", direction: "stable" },
];

interface HypothesisEntities {
  prefectures: string[];
  industries: string[];
  trendDirection: "up" | "down" | "stable" | null;
  trendKeyword: string | null;
}

interface EvidencePiece {
  source: string;
  finding: string;
  supports: boolean;
}

type Verdict = "supported" | "partially_supported" | "refuted" | "insufficient_data";

function normalizeIndustryAlias(name: string): string {
  const renamed = SSW_INDUSTRIES.find((i) => i.previousNameJa === name);
  return renamed ? renamed.nameJa : name;
}

function parseHypothesis(
  hypothesis: string,
  industryHint?: string,
  prefectureHint?: string,
): HypothesisEntities {
  const prefectures = PREFECTURE_NAMES.filter((p) => hypothesis.includes(p));
  if (prefectureHint && !prefectures.includes(prefectureHint)) {
    prefectures.push(prefectureHint);
  }

  const matchedIndustries = new Set<string>(
    SSW_INDUSTRY_NAMES.filter((i) => hypothesis.includes(i)),
  );
  for (const ind of SSW_INDUSTRIES) {
    if (ind.previousNameJa && hypothesis.includes(ind.previousNameJa)) {
      matchedIndustries.add(ind.nameJa);
    }
  }
  if (industryHint) {
    matchedIndustries.add(normalizeIndustryAlias(industryHint));
  }

  let trendDirection: "up" | "down" | "stable" | null = null;
  let trendKeyword: string | null = null;
  for (const tk of TREND_KEYWORDS) {
    if (hypothesis.includes(tk.keyword)) {
      trendDirection = tk.direction;
      trendKeyword = tk.keyword;
      break;
    }
  }

  return {
    prefectures,
    industries: [...matchedIndustries],
    trendDirection,
    trendKeyword,
  };
}

export function registerValidateHypothesis(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
): void {
  registerStandardTool(server, {
    name: "intel_validate_hypothesis",
    title: "市場仮説検証 / Market Hypothesis Validator",
    description:
      "労働市場に関する仮説を全19分野のSSW統計・ギャップ・競合密度・枠状況で検証する。" +
      " Validate a market hypothesis against SSW stats, gaps, competition, and quotas.",
    inputSchema: INPUT_SCHEMA,
    outputSchema: OUTPUT_SCHEMA,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    spanName: "validate_hypothesis",
    spanAttributes: (args) => ({
      industry: args.industry ?? "all",
      prefecture: args.prefecture ?? "all",
    }),
    handler: async (args) => {
      let normalizedIndustryHint: string | undefined;
      if (args.industry !== undefined && args.industry.trim() !== "") {
        const indNorm = normalizeIndustry(args.industry);
        if (!indNorm.ok) {
          return {
            isError: true as const,
            error: `${indNorm.error} 候補: ${indNorm.candidates.join("、")}`,
          };
        }
        normalizedIndustryHint = indNorm.value;
      }

      let normalizedPrefectureHint: string | undefined;
      if (args.prefecture !== undefined && args.prefecture.trim() !== "") {
        const prefNorm = normalizePrefecture(args.prefecture);
        if (!prefNorm.ok) {
          return {
            isError: true as const,
            error: `${prefNorm.error} 候補例: ${prefNorm.candidates.slice(0, 10).join("、")}…`,
          };
        }
        normalizedPrefectureHint = prefNorm.value;
      }

      const { hypothesis } = args;
      const entities = parseHypothesis(hypothesis, normalizedIndustryHint, normalizedPrefectureHint);
      const evidence: EvidencePiece[] = [];
      const industry = entities.industries[0] ?? normalizedIndustryHint ?? "農業";
      const prefecture = entities.prefectures[0] ?? normalizedPrefectureHint;

      try {
        const sswStats = await engine.getSswStats({ industry, prefecture });
        const totalCount = sswStats.rows.reduce((s, r) => s + r.count, 0);

        if (entities.trendDirection) {
          const growth = await engine.getIndustryGrowth({ industry, prefecture });
          const validRows = growth.rows.filter((r) => r.sswCount > 0);

          if (validRows.length >= 2) {
            const first = validRows[0]?.sswCount ?? 0;
            const last = validRows[validRows.length - 1]?.sswCount ?? 0;
            const growthRate = first > 0 ? ((last - first) / first) * 100 : 0;
            const isGrowing = growthRate > 5;
            const isShrinking = growthRate < -5;

            const supports =
              (entities.trendDirection === "up" && isGrowing) ||
              (entities.trendDirection === "down" && isShrinking) ||
              (entities.trendDirection === "stable" && !isGrowing && !isShrinking);

            evidence.push({
              source: "e-Stat SSW",
              finding: `${prefecture ?? "全国"}の${industry} SSW は比較期間比${growthRate >= 0 ? "+" : ""}${growthRate.toFixed(1)}%`,
              supports,
            });
          } else {
            evidence.push({
              source: "e-Stat SSW",
              finding: `${prefecture ?? "全国"}の${industry} SSW 在留者数は ${totalCount.toLocaleString()} 名（トレンドデータ不足）`,
              supports: false,
            });
          }
        } else {
          evidence.push({
            source: "e-Stat SSW",
            finding: `${prefecture ?? "全国"}の${industry} SSW 在留者数は ${totalCount.toLocaleString()} 名`,
            supports: totalCount > 0,
          });
        }
      } catch {
        evidence.push({
          source: "e-Stat SSW",
          finding: "SSW 統計の取得に失敗",
          supports: false,
        });
      }

      try {
        const underserved = await engine.findUnderservedRegions({ industry, prefecture });
        if (underserved.regions.length > 0) {
          const targetRegion = prefecture
            ? underserved.regions.find((r) => r.prefecture === prefecture)
            : underserved.regions[0];
          if (targetRegion) {
            const isHighGap = targetRegion.gapScore > 50;
            evidence.push({
              source: "Gap Analysis",
              finding: `${targetRegion.prefecture}のギャップスコアは ${targetRegion.gapScore.toFixed(1)}（${isHighGap ? "高" : "低"}）`,
              supports: entities.trendDirection === "up" ? isHighGap : !isHighGap,
            });
          }
        }
      } catch {
        // skip
      }

      try {
        const competition = await engine.getCompetitionDensity({ industry, prefecture });
        if (competition.rows.length > 0) {
          const row = prefecture
            ? competition.rows.find((r) => r.prefecture === prefecture)
            : competition.rows[0];
          if (row) {
            evidence.push({
              source: "Competition Density",
              finding: `登録支援機関 ${row.supportOrgsCount} 社、密度レベル「${row.densityLevel}」`,
              supports: row.densityLevel !== "saturated",
            });
          }
        }
      } catch {
        // skip
      }

      try {
        const quota = await engine.getQuotaStatus({ includeNew2024: true, industry });
        if (quota.rows.length > 0) {
          const row = quota.rows.find((r) => r.industry === industry);
          if (row) {
            evidence.push({
              source: "Quota Status",
              finding: `${industry}の枠利用率 ${(row.utilizationRate * 100).toFixed(1)}%、残余 ${(row.remaining ?? 0).toLocaleString()} 名`,
              supports: (row.remaining ?? 0) > 0,
            });
          }
        }
      } catch {
        // skip
      }

      const verdict = calculateVerdict(evidence);
      const supportCount = evidence.filter((e) => e.supports).length;
      const confidence = evidence.length > 0 ? supportCount / evidence.length : 0;
      const recommendation = buildRecommendation(verdict, entities, evidence);

      const extraReasons: string[] = [];
      if (evidence.length < 3) {
        extraReasons.push(
          "検証に使用できるエビデンスが限定的 / Limited evidence available for validation",
        );
      }
      if (verdict === "insufficient_data") {
        extraReasons.push("データ不足で判定不可 / Insufficient data for verdict");
      }
      const estatStatus = getEStatFallbackStatus(engine, false);
      if (estatStatus.isFallback) extraReasons.push(estatStatus.reason ?? "e-Stat fallback");

      const degradedState = mergeDegradedState(false, [], extraReasons);

      return {
        hypothesis,
        verdict,
        confidence: Math.round(confidence * 100) / 100,
        evidence,
        recommendation,
        ...degradedState,
        dataConfidence: {
          overall:
            degradedState.degraded
              ? ("degraded" as const)
              : evidence.length >= 3
                ? ("mixed" as const)
                : ("estimated" as const),
          perField: {
            sswStats: evidence.some((e) => e.source === "e-Stat SSW")
              ? ("actual" as const)
              : ("missing" as const),
            gapAnalysis: evidence.some((e) => e.source === "Gap Analysis")
              ? ("estimated" as const)
              : ("missing" as const),
            competition: evidence.some((e) => e.source === "Competition Density")
              ? ("actual" as const)
              : ("missing" as const),
            quotaStatus: evidence.some((e) => e.source === "Quota Status")
              ? ("actual" as const)
              : ("missing" as const),
          },
        },
        attribution: {
          source: "Workforce Intel + 出入国在留管理庁統計（19分野・2026年1月23日閣議決定）",
          license: "政府標準利用規約 第2.0版（CC BY 4.0 互換）",
          asOf: new Date().toISOString().slice(0, 10),
        },
      };
    },
  });
}

function calculateVerdict(evidence: EvidencePiece[]): Verdict {
  if (evidence.length === 0) return "insufficient_data";
  const supportCount = evidence.filter((e) => e.supports).length;
  const ratio = supportCount / evidence.length;
  if (ratio >= 0.75) return "supported";
  if (ratio > 0) return "partially_supported";
  return "refuted";
}

function buildRecommendation(
  verdict: Verdict,
  entities: HypothesisEntities,
  evidence: EvidencePiece[],
): string {
  const location = entities.prefectures[0] ?? "対象地域";
  const industry = entities.industries[0] ?? "対象分野";

  switch (verdict) {
    case "supported":
      return `仮説はデータで裏付けられています。${location}の${industry}分野は注目に値します。`;
    case "partially_supported": {
      const refuting = evidence.filter((e) => !e.supports);
      const caveats = refuting.map((e) => e.finding).join("、");
      return `仮説は部分的に裏付けられていますが、${caveats ? `以下の点に注意が必要です: ${caveats}` : "追加データによる検証を推奨します"}。`;
    }
    case "refuted":
      return `仮説はデータと矛盾しています。${location}の${industry}分野について再検討を推奨します。`;
    case "insufficient_data":
      return "検証に十分なデータがありません。より具体的な分野・地域を指定して再度お試しください。";
  }
}
