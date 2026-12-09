/**
 * intel_generate_sales_pitch_pack — 農業法人・農家・JA向け 根拠データ付き営業提案パック生成ツール。
 */

import {
  type IntelEngine,
  type McpEdition,
  normalizePrefecture,
  SSW_INDUSTRY_BY_NAME_JA,
  SSW_QUOTA_CABINET_DECISION_DATE,
} from "../core/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ManualExamStatsFetcher } from "../adapters/exam-stats-fetcher.js";
import { MunicipalityAgriFetcher } from "../adapters/municipality-agri-fetcher.js";
import { ManualProductionStatsFetcher } from "../adapters/production-stats-fetcher.js";
import {
  GenerateSalesPitchPackInputSchema,
  GenerateSalesPitchPackOutputSchema,
  type SalesPitchEvidenceBlock,
} from "../types/intel.js";
import {
  FY2026_OFFICIAL_SUBSIDY_CATALOG,
  FY2026_SUBSIDY_DISCLAIMER,
  loadAgriCensus2025,
} from "./official-data-cache.js";
import {
  getEStatFallbackStatus,
  mergeDegradedState,
  registerStandardTool,
} from "./register-standard-tool.js";

function defaultTargetStartMonth(now: Date = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 4, 1))
    .toISOString()
    .slice(0, 7);
}

function estimateDaysUntilStart(targetStartMonth: string): number {
  const startDateMs = Date.parse(`${targetStartMonth}-01T00:00:00Z`);
  if (Number.isNaN(startDateMs)) return 180;
  return Math.round((startDateMs - Date.now()) / 86_400_000);
}

function trackLabelJa(
  track: "lombok_lpk" | "domestic_transfer" | "internal_relay",
  isPublic: boolean,
): string {
  switch (track) {
    case "lombok_lpk":
      return isPublic
        ? "海外教育訓練機関（LPK等）新規育成トラック"
        : "ロンボクLPK新規育成トラック";
    case "domestic_transfer":
      return "国内転職・在留資格変更トラック";
    case "internal_relay":
      return isPublic
        ? "既存在籍スタッフ再配置（短期リレー）トラック"
        : "社内リレー（短期配置転換）トラック";
  }
}

function audienceLabelJa(audience: "farm_owner" | "agri_corp" | "ja_union"): string {
  switch (audience) {
    case "farm_owner":
      return "個人農家・生産者様";
    case "agri_corp":
      return "農業法人経営者様";
    case "ja_union":
      return "JA（農業協同組合）・部会担当者様";
  }
}

export function registerGenerateSalesPitchPack(
  server: Pick<McpServer, "registerTool">,
  engine: IntelEngine,
  edition: McpEdition = "sugukuru",
): void {
  const muniFetcher = new MunicipalityAgriFetcher();
  const prodFetcher = new ManualProductionStatsFetcher();
  const examFetcher = new ManualExamStatsFetcher();
  const isPublic = edition === "public";

  registerStandardTool(server, {
    name: "intel_generate_sales_pitch_pack",
    title: "農業人材提案パック生成 / Agriculture Workforce Proposal Pack",
    description: isPublic
      ? "都道府県×市町村×品目別に2025年農林業センサス・令和6年農業産出額・特定技能農業動向（1号44,050人/73,300枠）・農業派遣特例・KP2MI/海外教育訓練機関（LPK）・FY2026補助金を統合した提案JSON＆Markdownを生成する。" +
        " Generate citation-backed agriculture workforce proposal packs (JSON & Markdown) by prefecture, municipality, and crop."
      : "都道府県×市町村×品目別に2025年農林業センサス・令和6年市町村別農業産出額・特定技能農業動向（1号44,050人/73,300枠）・農業派遣特例・KP2MIロンボク強み・FY2026補助金を統合した営業提案JSON＆Markdownを生成する。" +
        " Generate citation-backed agriculture workforce sales pitch packs (JSON & Markdown).",
    inputSchema: GenerateSalesPitchPackInputSchema,
    outputSchema: GenerateSalesPitchPackOutputSchema,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    spanName: "generate_sales_pitch_pack",
    spanAttributes: (args) => ({
      prefecture: args.prefecture,
      municipality: args.municipality ?? "all",
      audience: args.audience,
      requestedCount: args.requestedCount,
    }),
    handler: async (args) => {
      const prefNorm = normalizePrefecture(args.prefecture);
      if (!prefNorm.ok) {
        return {
          isError: true as const,
          error: `${prefNorm.error} 候補例: ${prefNorm.candidates.slice(0, 10).join("、")}…`,
        };
      }
      const prefecture = prefNorm.value;
      const { municipality, cropTypes, requestedCount, audience } = args;
      const targetStartMonth = args.targetStartMonth ?? defaultTargetStartMonth();
      const today = new Date().toISOString().slice(0, 10);

      const [sswStats, quotaStatus, prodSnapshot, muniSnapshot, examSnapshot] = await Promise.all([
        engine.getSswStats({ industry: "農業" }),
        engine.getQuotaStatus({ industry: "農業", includeNew2024: true }),
        prodFetcher.fetch({ industry: "農業", prefecture }),
        muniFetcher.fetchMunicipalityHubs({
          prefecture,
          ...(municipality ? { municipality } : {}),
        }),
        examFetcher.fetch({ country: "インドネシア" }),
      ]);

      const census = loadAgriCensus2025();
      const censusPref = census?.byPrefecture.get(prefecture);
      const nationalCensus = census?.national;

      const prefSswCount = sswStats.rows
        .filter((r) => r.prefecture === prefecture)
        .reduce((s, r) => s + r.count, 0);
      const nationalAgriSsw = quotaStatus.rows[0]?.currentCount ?? 44_050;
      const agriQuota =
        quotaStatus.rows[0]?.fiveYearQuota ??
        SSW_INDUSTRY_BY_NAME_JA.get("農業")?.fiveYearQuota ??
        73_300;
      const agriRemaining = Math.max(0, agriQuota - nationalAgriSsw);

      const prefOutputMillion = prodSnapshot.rows[0]?.value ?? null;
      const topMuni = muniSnapshot.details[0] ?? null;

      const jftRow = examSnapshot.rows.find((r) => r.examType === "japanese_jft");
      const asatRow = examSnapshot.rows.find(
        (r) => r.examType === "skills" && r.industry === "農業",
      );

      const bureau = muniFetcher.getBureauForPrefecture(prefecture);
      const daysUntil = estimateDaysUntilStart(targetStartMonth);
      const monthsUntil = Math.max(0, Math.round(daysUntil / 30.4375));
      const overseasMinDays = 165 + Math.max(0, bureau.coeAvgDays - 45);
      const recommendedTrack: "lombok_lpk" | "domestic_transfer" | "internal_relay" =
        daysUntil <= 35
          ? "internal_relay"
          : daysUntil < overseasMinDays
            ? "domestic_transfer"
            : "lombok_lpk";
      const recommendedTrackLabel = trackLabelJa(recommendedTrack, isPublic);
      const areaLabel = municipality ? `${prefecture}${municipality}` : prefecture;
      const cropLabel = cropTypes.join("・");

      const evidenceBlocks: SalesPitchEvidenceBlock[] = [
        {
          id: "agri-census-2025",
          heading: "1. 構造的人手不足の現実（2025年農林業センサス確定値）",
          summary: `${prefecture}の基幹的農業従事者は ${censusPref ? censusPref.coreAgriWorkers2025.toLocaleString() : "—"} 人（2020年比 ${censusPref ? `${censusPref.coreAgriWorkersChangePct}%` : "全国-24.0%"}）、平均年齢 ${censusPref ? `${censusPref.averageAgeCoreAgri}歳` : "全国67.7歳"}。全国全体でも103万6千人（-24.0%）・65歳以上69.6%と国内採用のみでの維持が困難な水準です。`,
          metrics: [
            {
              label: "全国 基幹的農業従事者",
              value: `${(nationalCensus?.coreAgriWorkers2025 ?? 1_036_228).toLocaleString()}人（-24.0%）`,
              source: "MAFF 2025年農林業センサス",
              asOf: "2026-05-29",
            },
            {
              label: `${prefecture} 農業従事者・平均年齢`,
              value: censusPref
                ? `${censusPref.coreAgriWorkers2025.toLocaleString()}人 / ${censusPref.averageAgeCoreAgri}歳（65歳以上 ${(censusPref.age65PlusRate * 100).toFixed(1)}%）`
                : "67.7歳（全国）",
              source: "MAFF 2025年農林業センサス",
              asOf: "2026-05-29",
            },
          ],
          source: "農林水産省「2025年農林業センサス（確定値）」",
          asOf: "2026-05-29",
        },
        {
          id: "municipality-production-2024",
          heading: `2. 地域農業ポテンシャル（令和6年 農業産出額：${areaLabel}）`,
          summary: topMuni
            ? `${topMuni.municipality}の農業産出額は ${topMuni.agriculturalOutputOkuYen.toLocaleString()}億円（畜産比率 ${topMuni.livestockSharePct}%、主要品目: ${topMuni.primaryCrops.join("・")}）。${cropLabel}の生産維持に安定的な通年・繁忙期労働力の確保が直結します。`
            : `${prefecture}の農業産出額は ${prefOutputMillion !== null ? `${(prefOutputMillion / 100).toLocaleString()}億円` : "集計対象"}。${cropLabel}の規模維持・拡大に即戦力人材が不可欠です。`,
          metrics: [
            {
              label: `${prefecture} 農業産出額（令和6年確報）`,
              value:
                prefOutputMillion !== null ? `${(prefOutputMillion / 100).toLocaleString()}億円` : "—",
              source: "MAFF 生産農業所得統計",
              asOf: "2026-03-31",
            },
            ...(topMuni
              ? [
                  {
                    label: `${topMuni.municipality} 市町村別産出額`,
                    value: `${topMuni.agriculturalOutputOkuYen}億円（主要: ${topMuni.primaryCrops.join("・")}）`,
                    source: "MAFF 市町村別農業産出額",
                    asOf: "2026-06-30",
                  },
                ]
              : []),
          ],
          source: "農林水産省「令和6年 生産農業所得統計・市町村別農業産出額」",
          asOf: "2026-06-30",
        },
        {
          id: "ssw-agri-trend-quota",
          heading: "3. 特定技能（農業）の拡大余地と受入枠（2026年1月23日閣議決定）",
          summary: `特定技能1号・農業分野の全国在留者数は ${nationalAgriSsw.toLocaleString()}人（${prefecture} ${prefSswCount.toLocaleString()}人）。令和8年1月23日閣議決定の受入見込数 ${agriQuota.toLocaleString()}人に対し残余枠が ${agriRemaining.toLocaleString()}人あり、制度上限への余裕が十分に残っています。`,
          metrics: [
            {
              label: "農業 特定技能1号 在留者数 / 5年枠",
              value: `${nationalAgriSsw.toLocaleString()}人 / ${agriQuota.toLocaleString()}人（残余 ${agriRemaining.toLocaleString()}人）`,
              source: `ISA 2026-06-30 + 閣議決定(${SSW_QUOTA_CABINET_DECISION_DATE})`,
              asOf: "2026-06-30",
            },
            {
              label: `${prefecture} 農業SSW在留者数`,
              value: `${prefSswCount.toLocaleString()}人`,
              source: "出入国在留管理庁 在留外国人統計",
              asOf: "2026-06-30",
            },
          ],
          source: "出入国在留管理庁「特定技能在留外国人数（2026-06-30）」・令和8年1月23日閣議決定",
          asOf: "2026-06-30",
        },
        {
          id: "agri-dispatch-compliance",
          heading: "4. 農業特例「特定技能派遣」の事務負担ゼロ化（3点セット・協議会・巡回代行）",
          summary: isPublic
            ? "農業・漁業のみ特定技能での労働者派遣が特例で認められています。登録支援機関・派遣元事業者の派遣スキームを活用することで、受入農家・法人様の煩雑な事務負担（派遣3点セット管理、申請前の農業特定技能協議会への事前加入調整、月1回以上の定期巡回訪問・支援計画実施代行）をワンストップで代行できます。"
            : "農業・漁業のみ特定技能での労働者派遣が特例で認められています。スグクルの派遣スキームにより、受入農家・法人様の煩雑な事務負担（派遣3点セット管理、申請前の農業特定技能協議会への事前加入調整、月1回以上の定期巡回訪問・支援計画実施代行）をワンストップで代行します。",
          metrics: [
            {
              label: "農業派遣特例・協議会要件",
              value: "特定技能派遣可（農業・漁業特例）／在留申請前の農業特定技能協議会事前加入必須",
              source: "出入国在留管理庁・農水省 農業特定技能運用要領",
              asOf: "2026-01-23",
            },
            {
              label: "支援・労務代行範囲",
              value: "派遣3点セット（契約/管理台帳/通知）・月1回以上巡回訪問・生活支援一括代行",
              source: isPublic
                ? "登録支援機関・派遣元事業者 標準運用スキーム"
                : "スグクル株式会社 標準運用スキーム",
              asOf: today,
            },
          ],
          source: "農林水産省・出入国在留管理庁 特定技能（農業）派遣運用要領",
          asOf: "2026-01-23",
        },
        {
          id: "kp2mi-lombok-strength",
          heading: isPublic
            ? "5. インドネシア KP2MI × 海外教育訓練機関（LPK）の人材品質"
            : "5. インドネシア KP2MI × ロンボク直営/提携 LPK の人材品質",
          summary: isPublic
            ? `特定技能外国人のうちインドネシア人は25.2%と最大級の成長プール。インドネシア会場のJFT-Basic合格率 ${jftRow ? `${(jftRow.passRate * 100).toFixed(1)}%` : "54.4%"}（世界計45.1%）、ASAT1号合格率 ${asatRow ? `${(asatRow.passRate * 100).toFixed(1)}%` : "90.1%"}。KP2MI認定送出機関・海外教育訓練機関（LPK）では標準コホート枠で農業実技・日本語を一貫教育しています。`
            : `特定技能外国人のうちインドネシア人は25.2%と最大級の成長プール。インドネシア会場のJFT-Basic合格率 ${jftRow ? `${(jftRow.passRate * 100).toFixed(1)}%` : "54.4%"}（世界計45.1%）、ASAT1号合格率 ${asatRow ? `${(asatRow.passRate * 100).toFixed(1)}%` : "90.1%"}。スグクル提携のロンボクLPKでは月15名コホート枠で農業実技・日本語を一貫教育しています。`,
          metrics: [
            {
              label: "インドネシア JFT-Basic / ASAT1号合格率",
              value: `JFT ${(jftRow?.passRate ? jftRow.passRate * 100 : 54.4).toFixed(1)}% / ASAT ${(asatRow?.passRate ? asatRow.passRate * 100 : 90.1).toFixed(1)}%`,
              source: "国際交流基金・全国農業会議所",
              asOf: "2025-09-30",
            },
            {
              label: "管轄入管局・標準審査期間目安",
              value: `${bureau.officialName}（COE平均 ${bureau.coeAvgDays}日 / 変更 ${bureau.statusChangeAvgDays}日）`,
              source: "ISA 在留審査処理期間（2026-09）",
              asOf: "2026-09-30",
            },
          ],
          source: "KP2MI（旧BP2MI）・国際交流基金・全国農業会議所・ISA",
          asOf: "2026-09-30",
        },
        {
          id: "fy2026-subsidies",
          heading: "6. 令和8年度（FY2026）活用検討可能な公的補助金・助成金",
          summary:
            "採用・就労環境整備・無期雇用転換等に活用余地のある令和8年度主要制度（雇用就農資金・人材確保等支援助成金・キャリアアップ助成金等）を整理しています。" +
            " " +
            FY2026_SUBSIDY_DISCLAIMER,
          metrics: FY2026_OFFICIAL_SUBSIDY_CATALOG.slice(0, 3).map((s) => ({
            label: s.title,
            value: s.maxAmount,
            source: s.ministry,
            asOf: "2026-04-01",
          })),
          source: "農林水産省・厚生労働省 令和8年度（FY2026）制度要領",
          asOf: "2026-04-01",
        },
      ];

      const title = `${areaLabel}（${cropLabel}）向け 特定技能（農業）派遣ご提案資料 — ${audienceLabelJa(audience)}`;
      const executiveSummary = [
        `${areaLabel}で${cropLabel}を手掛ける${audienceLabelJa(audience)}向けに、${targetStartMonth}からの${requestedCount}名配属を前提とした特定技能（農業）派遣プランをご提案します。`,
        `2025年農林業センサスでは基幹的農業従事者が全国で-24.0%（103.6万人・平均67.7歳）まで減少する一方、農業特定技能の5年枠は73,300名と十分な受入余力があります。`,
        `希望開始月（${targetStartMonth}、約${monthsUntil}か月/${Math.max(0, daysUntil)}日先）を踏まえた最適調達トラックは「${recommendedTrackLabel}」です。`,
      ].join(" ");

      const markdownDeck = [
        `# ${title}`,
        ``,
        `> 対象地域: **${areaLabel}** / 品目: **${cropLabel}** / 希望人数: **${requestedCount}名** / 希望稼働開始: **${targetStartMonth}** / 推奨トラック: **${recommendedTrackLabel}**`,
        ``,
        `## エグゼクティブサマリー`,
        executiveSummary,
        ``,
        ...evidenceBlocks.flatMap((b) => [
          `## ${b.heading}`,
          b.summary,
          ``,
          `| 指標 | 数値・内容 | 出典 | 基準日 |`,
          `|---|---|---|---|`,
          ...b.metrics.map((m) => `| ${m.label} | ${m.value} | ${m.source} | ${m.asOf} |`),
          ``,
        ]),
        `---`,
        `*${FY2026_SUBSIDY_DISCLAIMER}*`,
      ].join("\n");

      const estatStatus = getEStatFallbackStatus(engine, false);
      const degradedState = mergeDegradedState(
        sswStats.degraded || quotaStatus.degraded,
        [...(sswStats.degradedReasons ?? []), ...(quotaStatus.degradedReasons ?? [])],
        [
          municipality && !topMuni
            ? `市町村「${municipality}」は上位市町村別産出額JSONに含まれないため県単位値で補完しました`
            : undefined,
          estatStatus.isFallback ? estatStatus.reason : undefined,
        ],
      );

      return {
        prefecture,
        municipality: municipality ?? null,
        cropTypes,
        requestedCount,
        targetStartMonth,
        audience,
        title,
        executiveSummary,
        evidenceBlocks,
        recommendedTrack,
        markdownDeck,
        ...degradedState,
        attribution: {
          source:
            "MAFF 2025年農林業センサス + MAFF 令和6年農業産出額 + ISA 2026-06 + JFT-Basic/ASAT + MHLW/MAFF FY2026補助金",
          sourceUrl: "https://www.maff.go.jp/j/tokei/census/afc/",
          license: isPublic
            ? "政府標準利用規約 第2.0版（CC BY 4.0 互換）"
            : "政府標準利用規約 第2.0版（CC BY 4.0 互換）+ Proprietary",
          asOf: today,
        },
        confidence: {
          overall: degradedState.degraded ? ("degraded" as const) : ("actual" as const),
          perField: {
            census2025: censusPref ? ("actual" as const) : ("estimated" as const),
            production2024: prefOutputMillion !== null ? ("actual" as const) : ("missing" as const),
            sswStats: sswStats.rows.length > 0 ? ("actual" as const) : ("missing" as const),
            examStats: examSnapshot.rows.length > 0 ? ("actual" as const) : ("missing" as const),
          },
        },
      };
    },
  });
}
