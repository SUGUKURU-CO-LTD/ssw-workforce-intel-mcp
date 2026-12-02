/**
 * MCP サーバーのエディション解決およびメタデータ定義。
 * Resolves the active MCP server edition ("sugukuru" | "public") and provides its metadata.
 */

export type McpEdition = "sugukuru" | "public";

export interface EditionMetadata {
  edition: McpEdition;
  serverName: string;
  displayTitle: string;
  displayTitleEn: string;
}

/**
 * Resolves the MCP edition from `MCP_EDITION` (defaults to `"sugukuru"` for 100% backward compatibility).
 */
export function resolveMcpEdition(raw = process.env.MCP_EDITION): McpEdition {
  return raw?.trim().toLowerCase() === "public" ? "public" : "sugukuru";
}

export const EDITION_METADATA: Record<McpEdition, EditionMetadata> = {
  sugukuru: {
    edition: "sugukuru",
    serverName: "ssw-workforce-intel-mcp",
    displayTitle: "Sugukuru Workforce & Dispatch Intelligence",
    displayTitleEn: "Sugukuru Workforce & Dispatch Intelligence",
  },
  public: {
    edition: "public",
    serverName: "japan-foreign-workforce-data",
    displayTitle: "日本の外国人雇用・賃金と単価データ",
    displayTitleEn: "Japan Foreign Workforce Wage & Pricing Data",
  },
};
