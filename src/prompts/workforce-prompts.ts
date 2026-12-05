import { type McpEdition, SSW_QUOTA_CABINET_DECISION_DATE } from "../core/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

const ZERO_PII_RULE =
  "【Zero-PII 厳守】本サーバーおよび他 MCP（sugukuru-data 等）との横断分析では、個人名・パスポート番号・在留カード番号・マイナンバー・NIK・電話番号・メールアドレスを絶対に渡さないでください（都道府県・市区町村・品目・人数・時給等の集計パラメータのみ使用）。";

const PUBLIC_ZERO_PII_RULE =
  "【Zero-PII 厳守】本サーバーとの分析では、個人名・パスポート番号・在留カード番号・マイナンバー・NIK・電話番号・メールアドレスを絶対に渡さないでください（都道府県・市区町村・品目・人数・時給等の集計パラメータのみ使用）。";

/**
 * Workforce Intel の MCP プロンプトを登録する（公開エディション: 4本 / Sugukuru エディション: 7本）。
 */
export function registerWorkforcePrompts(
  server: McpServer,
  edition: McpEdition = "sugukuru",
): void {
  const isPublic = edition === "public";
  const zeroPiiRule = isPublic ? PUBLIC_ZERO_PII_RULE : ZERO_PII_RULE;

  // 1. workforce_briefing
  server.registerPrompt(
    "workforce_briefing",
    {
      description:
        "指定分野（19分野対応・2026年1月23日閣議決定版）の市場概況ブリーフィングを生成する。" +
        " Generate a market overview briefing for the specified SSW industry (19 fields).",
      argsSchema: {
        industry: z
          .string()
          .min(1)
          .describe(
            "対象分野（全19分野対応: 農業, 介護, 工業製品製造業, 自動車運送業, 物流倉庫 等）",
          ),
        prefecture: z
          .string()
          .optional()
          .describe("都道府県（省略時は全国） / Prefecture (all if omitted)"),
      },
    },
    ({ industry, prefecture }) => {
      const scope = prefecture ? `${prefecture}の` : "全国の";
      return {
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: [
                `${scope}${industry}分野における特定技能 1 号（令和8年1月23日閣議決定・全19分野枠）の市場概況をブリーフィングしてください。`,
                zeroPiiRule,
                `以下のツールを順に呼び出して分析を行ってください:`,
                `1. intel_get_ssw_stats — 在留者数の現状（ISA 2026-06-30）`,
                `2. intel_get_quota_status — 19分野・805,700人枠の消化状況（閣議決定 ${SSW_QUOTA_CABINET_DECISION_DATE}）`,
                `3. intel_find_branch_candidates_v2 — 7軸/v3支部候補スコア`,
                `4. intel_find_underserved_regions — 地域ギャップ分析`,
                `5. intel_get_competition_density — 競合密度（入管庁登録支援機関11,900機関）`,
                `6. intel_get_minimum_wage_premium / intel_get_wage_by_industry — FY2026最賃比較と業界別賃金`,
                ``,
                `ブリーフィングには以下を含めてください:`,
                `- 在留者数・5年枠残余のサマリー（全国・${prefecture ?? "都道府県別"}）`,
                `- 上位 3 件の空白地域 / 支部候補と根拠`,
                `- 最低賃金プレミアム（FY2026）と賃金水準が採用難易度に与える示唆`,
                `- データ取得日時と出典（ISA / MAFF 2025年農林業センサス / MHLW）`,
                ``,
                `回答は日本語で、経営層向けに簡潔にまとめてください。`,
              ].join("\n"),
            },
          },
        ],
      };
    },
  );

  // 2. recruitment_strategy
  server.registerPrompt(
    "recruitment_strategy",
    {
      description:
        "地域・分野（19分野対応）を指定して採用・リードタイム戦略を立案する。" +
        " Plan a recruitment and lead-time strategy for a specified region and industry.",
      argsSchema: {
        industry: z.string().min(1).describe("対象分野（19分野対応） / Target industry"),
        targetPrefectures: z
          .string()
          .optional()
          .describe("候補都道府県（カンマ区切り） / Candidate prefectures (comma-separated)"),
        headcount: z.string().optional().describe("採用予定人数 / Target headcount"),
      },
    },
    ({ industry, targetPrefectures, headcount }) => {
      const prefList = targetPrefectures
        ? `候補地域: ${targetPrefectures}`
        : "地域は未指定（全国から推奨）";
      const hcText = headcount ? `採用予定人数: ${headcount} 名` : "";
      return {
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: [
                `${industry}分野での特定技能 1 号スタッフの採用戦略を立案してください。`,
                zeroPiiRule,
                prefList,
                hcText,
                ``,
                `以下の v2/v3 ツールを活用して分析してください:`,
                `1. intel_find_branch_candidates_v2 — 7軸戦略スコアによる優先地域特定`,
                `2. intel_compare_prefectures — 候補地域の比較`,
                isPublic
                  ? `3. intel_get_indonesian_supply / intel_get_sending_org_capacity — KP2MI・海外教育訓練機関（LPK等）・JFT/ASAT供給力`
                  : `3. intel_get_indonesian_supply / intel_get_sending_org_capacity — KP2MI・ロンボクLPK・JFT/ASAT供給力`,
                isPublic
                  ? `4. intel_plan_recruitment_leadtime — 海外教育訓練機関（LPK等） / 国内転職 / 社内リレーの逆算工程表`
                  : `4. intel_plan_recruitment_leadtime — ロンボクLPK / 国内転職 / 社内リレーの逆算工程表`,
                `5. intel_get_minimum_wage_premium / intel_simulate_dispatch_unit_economics — FY2026最賃と単価試算`,
                ``,
                `戦略には以下を含めてください:`,
                `- 推奨進出地域（上位 3〜5 件）と v2/v3 スコア根拠`,
                isPublic
                  ? `- 調達トラック（海外教育訓練機関・国内転職・社内リレー）と入管局COE審査期間`
                  : `- 調達トラック（ロンボクLPK・国内転職・社内リレー）と入管局COE審査期間`,
                `- FY2026 最低賃金を踏まえた募集時給・請求単価の目安`,
                `- コンプライアンス要件（農業特定技能協議会事前加入・変更許可前就労禁止・随時届出14日等）`,
                ``,
                `回答は日本語で、営業・採用担当者が即座に使えるアクションプランとしてまとめてください。`,
              ]
                .filter(Boolean)
                .join("\n"),
            },
          },
        ],
      };
    },
  );

  // 3. compare_industries
  server.registerPrompt(
    "compare_industries",
    {
      description:
        "複数の特定技能分野（19分野対応: 物流倉庫・リネンサプライ・資源循環等含む）を横断比較する。" +
        " Cross-compare multiple SSW industries (all 19 fields supported).",
      argsSchema: {
        industries: z
          .string()
          .min(1)
          .describe("比較する分野（カンマ区切り、例: 農業,漁業,物流倉庫,介護）"),
        prefecture: z.string().optional().describe("絞り込む都道府県（省略時は全国）"),
      },
    },
    ({ industries, prefecture }) => {
      const industryList = industries
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const scope = prefecture ? `${prefecture}における` : "全国の";
      return {
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: [
                `${scope}以下の特定技能 1 号分野（2026年1月23日閣議決定・19分野体系）を横断比較してください:`,
                zeroPiiRule,
                industryList.map((ind, i) => `${i + 1}. ${ind}`).join("\n"),
                ``,
                `各分野について以下を分析してください:`,
                `- intel_get_ssw_stats で在留者数を取得`,
                `- intel_get_quota_status で5年間枠利用率・残余枠を確認`,
                `- intel_find_branch_candidates_v2 で戦略スコア上位地域を特定`,
                `- intel_get_wage_by_industry で業界別賃金を確認`,
                `- intel_get_competition_density で競合密度を確認`,
                ``,
                `比較結果を以下の形式でまとめてください:`,
                `| 分野 | 在留者数 | 5年枠残余 | 派遣可否 | 賃金水準 | 競合密度 | 推奨優先度 |`,
                ``,
                `最後に、農業・漁業特例の派遣可否や育成就労（2027年4月施行予定）も見据えた注力順位を推奨してください。`,
              ].join("\n"),
            },
          },
        ],
      };
    },
  );

  // 4. service_pricing_benchmark (available in BOTH editions)
  server.registerPrompt(
    "service_pricing_benchmark",
    {
      description:
        "サービス料金・派遣単価・賃金統計ベンチマーク設計（FY2026最低賃金・在留資格別/業界別/勤続年数別賃金・競合密度・単価B*を統合分析）。" +
        " Design a service pricing & dispatch unit economics benchmark grounded in official Japanese wage statistics.",
      argsSchema: {
        industry: z.string().min(1).describe("対象分野（19分野対応） / Target industry"),
        prefecture: z.string().min(1).describe("都道府県 / Prefecture"),
        targetMarginRate: z
          .string()
          .optional()
          .describe("目標純利益率（例: 0.20） / Target net margin rate (optional)"),
        proposedHourlyWageYen: z
          .string()
          .optional()
          .describe("想定時給（円） / Proposed hourly wage in JPY (optional)"),
      },
    },
    ({ industry, prefecture, targetMarginRate, proposedHourlyWageYen }) => {
      const marginText = targetMarginRate ? `目標純利益率: ${targetMarginRate}` : "";
      const wageText = proposedHourlyWageYen ? `想定時給: ${proposedHourlyWageYen}円` : "";
      return {
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: [
                `${prefecture}・${industry}分野のサービス料金・派遣単価・賃金統計ベンチマークを設計してください。`,
                zeroPiiRule,
                marginText,
                wageText,
                ``,
                `以下のツールを順に呼び出して分析を行ってください:`,
                `1. intel_get_minimum_wage_premium — ${prefecture}の令和8年度（FY2026）地域別最低賃金とSSW賃金プレミアム確認`,
                `2. intel_get_wage_by_visa_status — 在留資格別賃金水準（令和7年賃金構造基本統計調査）`,
                `3. intel_get_wage_by_industry — ${industry}分野の外国人労働者賃金水準`,
                `4. intel_get_wage_by_industry_tenure — 一般労働者の産業別・勤続年数別賃金カーブ（労使協定方式の比較参照）`,
                `5. intel_get_competition_density — ${prefecture}の登録支援機関密度・競争環境`,
                `6. intel_simulate_dispatch_unit_economics — 推奨請求単価 B*、労働者派遣法第23条第5項マージン率、休業手当耐性、受入先ROIを算出`,
                ``,
                `出力構成: ①地域別最賃・賃金統計ベンチマーク ②推奨請求単価 B* と派遣法マージン率内訳 ③最低賃金・労使協定方式コンプライアンス留意点 ④受入先向け価格提案サマリー。`,
              ]
                .filter(Boolean)
                .join("\n"),
            },
          },
        ],
      };
    },
  );

  if (isPublic) {
    return;
  }

  // 5. weekly_sales_pipeline_review (Sugukuru-internal Zero-PII Cross-MCP)
  server.registerPrompt(
    "weekly_sales_pipeline_review",
    {
      description:
        "週次営業パイプラインレビュー（Zero-PII Cross-MCP: 商談件数/地域/品目と提案パック・単価試算・補助金・リードタイムを連携）。",
      argsSchema: {
        prefecture: z.string().min(1).describe("重点都道府県 / Priority prefecture"),
        municipality: z.string().optional().describe("重点市区町村（任意） / Municipality"),
        cropTypes: z.string().min(1).describe("対象品目（カンマ区切り、例: さつまいも,露地野菜）"),
        requestedCount: z.string().default("3").describe("見込み配置人数 / Expected headcount"),
        targetStartMonth: z.string().describe("希望稼働開始月 YYYY-MM / Target start month"),
      },
    },
    ({ prefecture, municipality, cropTypes, requestedCount, targetStartMonth }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `週次営業パイプラインレビューを実施してください（対象: ${prefecture}${municipality ?? ""} / 品目: ${cropTypes} / 希望人数: ${requestedCount}名 / 開始希望: ${targetStartMonth}）。`,
              ZERO_PII_RULE,
              `sugukuru-data 等から取得した商談サマリーは「件数・都道府県・市町村・品目・希望開始月・提示単価」のみに匿名化集約した上で、以下のツールを順次実行してください:`,
              `1. intel_generate_sales_pitch_pack — 商談先別エビデンス付き提案パック生成`,
              `2. intel_simulate_dispatch_unit_economics — 提案時給・請求単価・休業手当耐性・農家ROI検証`,
              `3. intel_find_subsidies_for_employer — FY2026活用検討補助金カタログ抽出`,
              `4. intel_plan_recruitment_leadtime — 開始月からの逆算で実現可能トラック判定`,
              ``,
              `出力構成: ①提案可能トラックとボトルネック ②粗利・最賃コンプライアンス判定 ③顧客提示ROI・補助金メモ ④今週のネクストアクション。`,
            ].join("\n"),
          },
        },
      ],
    }),
  );

  // 6. zero_standby_relay_ops (Zero-PII Cross-MCP)
  server.registerPrompt(
    "zero_standby_relay_ops",
    {
      description:
        "待機ゼロ化リレー運用レビュー（Zero-PII Cross-MCP: 待機人数・満了予定コホート・新規需要をマッチングし休業手当削減と14日以内随時届出期限を管理）。",
      argsSchema: {
        standbyHeadcount: z.string().default("0").describe("現在待機中の集約人数（氏名不可）"),
        focusRegion: z
          .string()
          .optional()
          .describe("重点対象エリア（例: 九州↔関東・北日本）"),
      },
    },
    ({ standbyHeadcount, focusRegion }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `待機ゼロ化リレー派遣オペレーションレビューを実施してください（現在待機人数: ${standbyHeadcount}名${focusRegion ? ` / エリア: ${focusRegion}` : ""}）。`,
              ZERO_PII_RULE,
              `社内配置・待機データは必ず「siteKey / 都道府県 / 品目 / 人数 / contractEndMonth」の非個人情報構造へ集約してから実行してください:`,
              `1. intel_optimize_dispatch_relay — 12か月労働強度マトリクスによるリレー接続・休業手当削減額・随時届出期限算出`,
              `2. intel_plan_recruitment_leadtime (track="internal_relay") — 社内リレー着手期限と配属開始後14日以内 dispatch_change 届出スケジュール確認`,
              `3. intel_get_minimum_wage_premium — 異動先都道府県のFY2026最賃充足確認`,
              ``,
              `出力構成: ①リレーペア一覧と削減休業手当額 ②月別稼働率改善（Before/After） ③通年型65-70%・季節型30-35%ポートフォリオ評価 ④入管随時届出（transferDate+14日）期限一覧。`,
            ].join("\n"),
          },
        },
      ],
    }),
  );

  // 7. executive_branch_and_lpk_review (Zero-PII Cross-MCP)
  server.registerPrompt(
    "executive_branch_and_lpk_review",
    {
      description:
        "経営会議向け 拠点戦略＆LPK供給枠レビュー（Zero-PII Cross-MCP: v2/v3支部候補・KP2MI/ロンボクLPKキャパシティ・意思決定ブリーフを統合）。",
      argsSchema: {
        industry: z.string().default("農業").describe("対象分野（デフォルト: 農業）"),
        candidatePrefectures: z
          .string()
          .default("茨城県,熊本県,宮崎県,北海道")
          .describe("重点評価都道府県（カンマ区切り）"),
      },
    },
    ({ industry, candidatePrefectures }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `経営会議向けに「${industry}」分野の拠点展開優先度・ロンボクLPK供給枠レビューを作成してください（重点候補県: ${candidatePrefectures}）。`,
              ZERO_PII_RULE,
              `以下のツールを横断実行してください:`,
              `1. intel_find_branch_candidates_v2 — 7軸＋v3投資軸（産出額・人口・試験・最賃・入管審査日数）で候補地域ランキング`,
              `2. intel_get_sending_org_capacity & intel_get_indonesian_supply — KP2MI・ロンボクLPK（月15名/年180名枠）とインドネシア供給余力`,
              `3. intel_get_quota_status — 2026年1月23日閣議決定枠の残余確認`,
              `4. intel_get_decision_brief — 重点候補県ごとの進出判定（enter_now / watch / deprioritize）とFY2026最賃遵守チェック`,
              ``,
              `出力構成: ①拠点優先順位と投資根拠 ②LPK月次コホート配分 vs 国内転職比率の最適化提言 ③データ鮮度・縮退フラグおよび出典一覧。`,
            ].join("\n"),
          },
        },
      ],
    }),
  );
}
