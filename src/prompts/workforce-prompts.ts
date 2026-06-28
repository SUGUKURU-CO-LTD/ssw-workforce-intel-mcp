import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

/**
 * Workforce Intel の MCP プロンプト 3 本を登録する。
 * Register 3 MCP prompts for Workforce Intel.
 * Mendaftarkan 3 prompt MCP untuk Workforce Intel.
 */
export function registerWorkforcePrompts(server: McpServer): void {
  // ------------------------------------------------------------------
  // workforce_briefing — 日次ブリーフィング
  // workforce_briefing — daily briefing
  // workforce_briefing — briefing harian
  // ------------------------------------------------------------------
  server.registerPrompt(
    "workforce_briefing",
    {
      description:
        "指定分野の市場概況ブリーフィングを生成する。" +
        " Generate a market overview briefing for the specified industry." +
        " Hasilkan briefing gambaran pasar untuk industri yang ditentukan.",
      argsSchema: {
        industry: z
          .string()
          .min(1)
          .describe(
            "対象分野（例: 農業、介護） / Target industry (e.g. Agriculture, Caregiving) / Bidang target",
          ),
        prefecture: z
          .string()
          .optional()
          .describe("都道府県（省略時は全国） / Prefecture (all if omitted) / Prefektur"),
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
                `${scope}${industry}分野における特定技能 1 号の市場概況をブリーフィングしてください。`,
                `以下のツールを順に呼び出して分析を行ってください:`,
                `1. intel_get_ssw_stats — 在留者数の現状`,
                `2. intel_find_underserved_regions — 地域ギャップ分析`,
                `3. intel_get_competition_density — 競合密度`,
                `4. intel_get_wage_by_industry — 業界別の賃金水準（必要に応じて）`,
                ``,
                `ブリーフィングには以下を含めてください:`,
                `- 在留者数のサマリー（全国・${prefecture ?? "都道府県別"}）`,
                `- 上位 3 件の空白地域と理由`,
                `- 賃金水準が採用難易度に与える示唆`,
                `- 市場参入に適した地域の推奨`,
                `- データ取得日時と出典`,
                ``,
                `回答は日本語で、経営層向けに簡潔にまとめてください。`,
              ].join("\n"),
            },
          },
        ],
      };
    },
  );

  // ------------------------------------------------------------------
  // recruitment_strategy — 採用戦略立案
  // recruitment_strategy — recruitment strategy planning
  // recruitment_strategy — perencanaan strategi rekrutmen
  // ------------------------------------------------------------------
  server.registerPrompt(
    "recruitment_strategy",
    {
      description:
        "地域・分野を指定して採用戦略を立案する。" +
        " Plan a recruitment strategy for a specified region and industry." +
        " Rencanakan strategi rekrutmen untuk wilayah dan industri yang ditentukan.",
      argsSchema: {
        industry: z.string().min(1).describe("対象分野 / Target industry / Bidang target"),
        targetPrefectures: z
          .string()
          .optional()
          .describe(
            "候補都道府県（カンマ区切り） / Candidate prefectures (comma-separated) / Prefektur kandidat (dipisahkan koma)",
          ),
        headcount: z
          .string()
          .optional()
          .describe("採用予定人数 / Target headcount / Jumlah karyawan target"),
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
                prefList,
                hcText,
                ``,
                `以下のツールを活用して分析してください:`,
                `1. intel_recommend_target_regions — 優先地域の特定`,
                `2. intel_compare_prefectures — 候補地域の比較`,
                `3. intel_get_competition_density — 競合状況の確認`,
                `4. intel_get_wage_by_visa_status / intel_get_wage_by_industry — 報酬相場の確認`,
                ``,
                `戦略には以下を含めてください:`,
                `- 推奨進出地域（上位 3〜5 件）とその根拠`,
                `- 各地域の競合状況と差別化ポイント`,
                `- 賃金水準を踏まえた募集条件の目安`,
                `- 採用タイムラインの目安（在留申請〜着任まで）`,
                `- リスクと対策`,
                ``,
                `回答は日本語で、営業担当者が即座に使えるアクションプランとしてまとめてください。`,
              ]
                .filter(Boolean)
                .join("\n"),
            },
          },
        ],
      };
    },
  );

  // ------------------------------------------------------------------
  // compare_industries — 業界横断比較
  // compare_industries — cross-industry comparison
  // compare_industries — perbandingan lintas industri
  // ------------------------------------------------------------------
  server.registerPrompt(
    "compare_industries",
    {
      description:
        "複数の特定技能分野を横断比較してポートフォリオ戦略を支援する。" +
        " Cross-compare multiple SSW industries to support portfolio strategy." +
        " Membandingkan beberapa industri SSW untuk mendukung strategi portofolio.",
      argsSchema: {
        industries: z
          .string()
          .min(1)
          .describe(
            "比較する分野（カンマ区切り、例: 農業,介護,漁業） / Industries to compare (comma-separated) / Industri yang dibandingkan (dipisahkan koma)",
          ),
        prefecture: z
          .string()
          .optional()
          .describe("絞り込む都道府県（省略時は全国） / Filter prefecture / Prefektur filter"),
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
                `${scope}以下の特定技能 1 号分野を横断比較してください:`,
                industryList.map((ind, i) => `${i + 1}. ${ind}`).join("\n"),
                ``,
                `各分野について以下を分析してください:`,
                `- intel_get_ssw_stats で在留者数を取得`,
                `- intel_find_underserved_regions でギャップ分析`,
                `- intel_get_wage_by_industry で業界別賃金を確認`,
                `- intel_get_competition_density で競合密度を確認`,
                ``,
                `比較結果を以下の形式でまとめてください:`,
                `| 分野 | 在留者数 | 賃金水準 | 市場成熟度 | 競合密度 | 推奨優先度 |`,
                ``,
                `最後に、今後 12 ヶ月で注力すべき分野を優先順に推奨してください。`,
                `理由には数値根拠を含めてください。`,
              ].join("\n"),
            },
          },
        ],
      };
    },
  );
}
