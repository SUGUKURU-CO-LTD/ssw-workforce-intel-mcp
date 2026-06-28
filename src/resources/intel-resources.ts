import { SSW_INDUSTRIES, SSW_PRIORITY_INDUSTRIES } from "../core/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";

// 都道府県コード → 名前マッピング（JIS X 0401）
// Prefecture code → name mapping (JIS X 0401)
// Pemetaan kode prefektur → nama (JIS X 0401)
const PREFECTURE_CODES: readonly { code: string; name: string }[] = [
  { code: "01", name: "北海道" },
  { code: "02", name: "青森県" },
  { code: "03", name: "岩手県" },
  { code: "04", name: "宮城県" },
  { code: "05", name: "秋田県" },
  { code: "06", name: "山形県" },
  { code: "07", name: "福島県" },
  { code: "08", name: "茨城県" },
  { code: "09", name: "栃木県" },
  { code: "10", name: "群馬県" },
  { code: "11", name: "埼玉県" },
  { code: "12", name: "千葉県" },
  { code: "13", name: "東京都" },
  { code: "14", name: "神奈川県" },
  { code: "15", name: "新潟県" },
  { code: "16", name: "富山県" },
  { code: "17", name: "石川県" },
  { code: "18", name: "福井県" },
  { code: "19", name: "山梨県" },
  { code: "20", name: "長野県" },
  { code: "21", name: "岐阜県" },
  { code: "22", name: "静岡県" },
  { code: "23", name: "愛知県" },
  { code: "24", name: "三重県" },
  { code: "25", name: "滋賀県" },
  { code: "26", name: "京都府" },
  { code: "27", name: "大阪府" },
  { code: "28", name: "兵庫県" },
  { code: "29", name: "奈良県" },
  { code: "30", name: "和歌山県" },
  { code: "31", name: "鳥取県" },
  { code: "32", name: "島根県" },
  { code: "33", name: "岡山県" },
  { code: "34", name: "広島県" },
  { code: "35", name: "山口県" },
  { code: "36", name: "徳島県" },
  { code: "37", name: "香川県" },
  { code: "38", name: "愛媛県" },
  { code: "39", name: "高知県" },
  { code: "40", name: "福岡県" },
  { code: "41", name: "佐賀県" },
  { code: "42", name: "長崎県" },
  { code: "43", name: "熊本県" },
  { code: "44", name: "大分県" },
  { code: "45", name: "宮崎県" },
  { code: "46", name: "鹿児島県" },
  { code: "47", name: "沖縄県" },
];

/**
 * Intel Resource Templates と Completion ハンドラを登録する。
 * Register Intel Resource Templates and Completion handlers.
 * Mendaftarkan Resource Templates dan handler Completion Intel.
 */
export function registerIntelResources(server: McpServer): void {
  // ------------------------------------------------------------------
  // 都道府県別 SSW サマリー — Resource Template
  // Per-prefecture SSW summary — Resource Template
  // Ringkasan SSW per prefektur — Resource Template
  // ------------------------------------------------------------------
  server.registerResource(
    "intel-workforce-prefecture",
    new ResourceTemplate("intel://workforce/prefecture/{prefCode}", {
      list: () => ({
        resources: PREFECTURE_CODES.map(({ code, name }) => ({
          uri: `intel://workforce/prefecture/${code}`,
          name: `${name} — SSW 市場サマリー / SSW Market Summary / Ringkasan Pasar SSW`,
          mimeType: "application/json",
        })),
      }),
      complete: {
        prefCode: () => PREFECTURE_CODES.map(({ code }) => code),
      },
    }),
    {
      description:
        "都道府県コードに対応する SSW 市場サマリーを返す。" +
        " Returns SSW market summary for the given prefecture code." +
        " Mengembalikan ringkasan pasar SSW untuk kode prefektur yang diberikan.",
      mimeType: "application/json",
    },
    (_uri, variables) => {
      const prefCode = variables.prefCode as string;
      const pref = PREFECTURE_CODES.find((p) => p.code === prefCode);
      const uri = `intel://workforce/prefecture/${prefCode}`;
      if (!pref) {
        return {
          contents: [
            {
              uri,
              mimeType: "application/json",
              text: JSON.stringify({ error: `Unknown prefecture code: ${prefCode}` }),
            },
          ],
        };
      }
      return {
        contents: [
          {
            uri,
            mimeType: "application/json",
            text: JSON.stringify(
              {
                prefCode,
                prefName: pref.name,
                message:
                  `intel_get_ssw_stats ツールに prefecture="${pref.name}" を指定して詳細データを取得してください。` +
                  ` / Call intel_get_ssw_stats with prefecture="${pref.name}" to get detailed data.`,
                availableTools: [
                  "intel_get_ssw_stats",
                  "intel_find_underserved_regions",
                  "intel_compare_prefectures",
                  "intel_get_competition_density",
                  "intel_get_wage_by_industry",
                ],
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  // ------------------------------------------------------------------
  // 業界別メタデータ — Resource Template
  // Per-industry metadata — Resource Template
  // Metadata per industri — Resource Template
  // ------------------------------------------------------------------
  server.registerResource(
    "intel-workforce-industry",
    new ResourceTemplate("intel://workforce/industry/{industryCode}", {
      list: () => ({
        resources: SSW_INDUSTRIES.map((ind) => ({
          uri: `intel://workforce/industry/${ind.estatCode}`,
          name: `${ind.nameJa} — ${ind.nameEn}${ind.priority ? " ★" : ""}`,
          mimeType: "application/json",
        })),
      }),
      complete: {
        industryCode: () => SSW_INDUSTRIES.map((ind) => ind.estatCode),
      },
    }),
    {
      description:
        "業界コードに対応する SSW 分野メタデータを返す。★ は優先分野。" +
        " Returns SSW industry metadata for the given industry code. ★ marks priority industries." +
        " Mengembalikan metadata industri SSW untuk kode industri yang diberikan. ★ menandai industri prioritas.",
      mimeType: "application/json",
    },
    (_uri, variables) => {
      const industryCode = variables.industryCode as string;
      const industry = SSW_INDUSTRIES.find((ind) => ind.estatCode === industryCode);
      const uri = `intel://workforce/industry/${industryCode}`;
      if (!industry) {
        return {
          contents: [
            {
              uri,
              mimeType: "application/json",
              text: JSON.stringify({ error: `Unknown industry code: ${industryCode}` }),
            },
          ],
        };
      }
      return {
        contents: [
          {
            uri,
            mimeType: "application/json",
            text: JSON.stringify(
              {
                ...industry,
                priorityIndustries: SSW_PRIORITY_INDUSTRIES.map((p) => p.nameJa),
                availableTools: [
                  "intel_get_ssw_stats",
                  "intel_find_underserved_regions",
                  "intel_get_industry_growth",
                  "intel_get_wage_by_visa_status",
                  "intel_get_wage_by_industry",
                  "intel_get_wage_by_industry_tenure",
                  "intel_recommend_target_regions",
                  "intel_get_competition_density",
                ],
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );
}
