/**
 * intel_validate_hypothesis ツール。
 * ユーザーが提示した仮説をデータに基づいて検証する。
 *
 * intel_validate_hypothesis tool.
 * Validates a user-provided hypothesis against actual data.
 *
 * Tool intel_validate_hypothesis.
 * Memvalidasi hipotesis yang diberikan pengguna berdasarkan data aktual.
 */

import type { IntelEngine } from "../core/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { withToolSpan } from "../observability.js";

const INPUT_SCHEMA = {
  hypothesis: z
    .string()
    .min(1)
    .describe("検証する仮説 / Hypothesis to validate / Hipotesis yang akan divalidasi"),
  industry: z.string().optional().describe("対象分野 / Target industry / Bidang target"),
  prefecture: z
    .string()
    .optional()
    .describe(
      "都道府県（省略時は全国） / Prefecture (all if omitted) / Prefektur (semua jika dihilangkan)",
    ),
};

/**
 * 都道府県名リスト（仮説からの抽出用）。
 * Prefecture names for entity extraction from hypothesis.
 * Daftar nama prefektur untuk ekstraksi entitas dari hipotesis.
 */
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

/**
 * 業界名リスト（仮説からの抽出用）。
 * Industry names for entity extraction.
 * Daftar nama industri untuk ekstraksi entitas.
 */
const INDUSTRY_NAMES = [
  "農業",
  "漁業",
  "飲食料品製造業",
  "外食業",
  "介護",
  "ビルクリーニング",
  "建設",
  "造船・舶用工業",
  "自動車整備",
  "航空",
  "宿泊",
  "素形材・産業機械・電気電子情報関連製造業",
];

/**
 * トレンドキーワードの方向性マッピング。
 * Trend keyword direction mapping.
 * Pemetaan arah kata kunci tren.
 */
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

/**
 * 仮説テキストからエンティティを抽出する。
 * Extract entities from hypothesis text.
 * Mengekstrak entitas dari teks hipotesis.
 */
function parseHypothesis(
  hypothesis: string,
  industryHint?: string,
  prefectureHint?: string,
): HypothesisEntities {
  const prefectures = PREFECTURE_NAMES.filter((p) => hypothesis.includes(p));
  if (prefectureHint && !prefectures.includes(prefectureHint)) {
    prefectures.push(prefectureHint);
  }

  const industries = INDUSTRY_NAMES.filter((i) => hypothesis.includes(i));
  if (industryHint && !industries.includes(industryHint)) {
    industries.push(industryHint);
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

  return { prefectures, industries, trendDirection, trendKeyword };
}

/**
 * intel_validate_hypothesis ツールを登録する。
 * Register the intel_validate_hypothesis tool.
 * Mendaftarkan tool intel_validate_hypothesis.
 */
export function registerValidateHypothesis(server: McpServer, engine: IntelEngine): void {
  server.tool(
    "intel_validate_hypothesis",
    "ユーザーが提示した仮説を SSW 統計・ギャップ・競合密度・枠状況データに基づいて検証する。" +
      " Validate a user-provided hypothesis against SSW stats, gap, competition density, and quota data." +
      " Memvalidasi hipotesis pengguna berdasarkan data statistik SSW, gap, kepadatan persaingan, dan status kuota.",
    INPUT_SCHEMA,
    async (args: Record<string, unknown>) => {
      const hypothesis = args.hypothesis as string;
      const industryHint = args.industry as string | undefined;
      const prefectureHint = args.prefecture as string | undefined;

      return withToolSpan(
        "validate_hypothesis",
        { industry: industryHint ?? "all", prefecture: prefectureHint ?? "all" },
        async () => {
          const entities = parseHypothesis(hypothesis, industryHint, prefectureHint);
          const evidence: EvidencePiece[] = [];
          const industry = entities.industries[0] ?? industryHint ?? "農業";
          const prefecture = entities.prefectures[0] ?? prefectureHint;

          // SSW 統計を取得して仮説を検証
          // Fetch SSW stats and validate hypothesis
          // Ambil statistik SSW dan validasi hipotesis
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
                  finding: `${prefecture ?? "全国"}の${industry} SSW は前年比${growthRate >= 0 ? "+" : ""}${growthRate.toFixed(1)}%`,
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

          // ギャップデータを検証
          // Validate against gap data
          // Validasi terhadap data gap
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
            // ギャップ検証失敗は無視して続行
            // Ignore gap validation failure
            // Abaikan kegagalan validasi gap
          }

          // 競合密度を検証
          // Validate against competition density
          // Validasi terhadap kepadatan persaingan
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
            // 競合密度検証失敗は無視
            // Ignore competition density failure
            // Abaikan kegagalan kepadatan persaingan
          }

          // 枠状況を検証
          // Validate against quota status
          // Validasi terhadap status kuota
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
            // 枠状況検証失敗は無視
            // Ignore quota status failure
            // Abaikan kegagalan status kuota
          }

          // 判定を算出
          // Calculate verdict
          // Hitung putusan
          const verdict = calculateVerdict(evidence);
          const supportCount = evidence.filter((e) => e.supports).length;
          const confidence = evidence.length > 0 ? supportCount / evidence.length : 0;

          const recommendation = buildRecommendation(verdict, entities, evidence);

          // 縮退判定 / Degradation check / Pemeriksaan degradasi
          const degradedReasons: string[] = [];
          if (evidence.length < 3) {
            degradedReasons.push(
              "検証に使用できるエビデンスが限定的 / Limited evidence available for validation / Bukti yang tersedia untuk validasi terbatas",
            );
          }
          if (verdict === "insufficient_data") {
            degradedReasons.push(
              "データ不足で判定不可 / Insufficient data for verdict / Data tidak cukup untuk putusan",
            );
          }

          const output = {
            hypothesis,
            verdict,
            confidence: Math.round(confidence * 100) / 100,
            evidence,
            recommendation,
            degraded: degradedReasons.length > 0,
            degradedReasons,
            dataConfidence: {
              overall: evidence.length >= 3 ? ("mixed" as const) : ("estimated" as const),
              perField: {
                sswStats: evidence.some((e) => e.source === "e-Stat SSW")
                  ? ("actual" as const)
                  : ("missing" as const),
                gapAnalysis: evidence.some((e) => e.source === "Gap Analysis")
                  ? ("estimated" as const)
                  : ("missing" as const),
                competition: evidence.some((e) => e.source === "Competition Density")
                  ? ("estimated" as const)
                  : ("missing" as const),
                quotaStatus: evidence.some((e) => e.source === "Quota Status")
                  ? ("actual" as const)
                  : ("missing" as const),
              },
            },
            attribution: {
              source: "Workforce Intel + 出入国在留管理庁統計",
              license: "政府標準利用規約（CC BY compatible）",
              asOf: new Date().toISOString().slice(0, 10),
            },
          };

          return {
            content: [{ type: "text" as const, text: JSON.stringify(output, null, 2) }],
            structuredContent: output,
          };
        },
      );
    },
  );
}

/**
 * 証拠から判定を算出する。
 * Calculate verdict from evidence.
 * Menghitung putusan dari bukti.
 */
function calculateVerdict(evidence: EvidencePiece[]): Verdict {
  if (evidence.length === 0) return "insufficient_data";

  const supportCount = evidence.filter((e) => e.supports).length;
  const ratio = supportCount / evidence.length;

  if (ratio >= 0.75) return "supported";
  if (ratio >= 0.4) return "partially_supported";
  if (ratio > 0) return "partially_supported";
  return "refuted";
}

/**
 * 判定に基づく推奨を生成する。
 * Generate recommendation based on verdict.
 * Menghasilkan rekomendasi berdasarkan putusan.
 */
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
