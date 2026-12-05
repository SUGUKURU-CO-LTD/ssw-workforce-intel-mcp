/**
 * MCP Resource registrations for A2UI v1.0 catalog and per-tool surface templates.
 *
 * Exposes:
 * - Static resource: `a2ui://workforce/catalog` (`application/json`, edition-aware)
 * - ResourceTemplate: `a2ui://workforce/surface/{toolName}` (`application/a2ui+json`, `list: undefined`)
 *
 * Public edition compliance:
 * - Zero proprietary/internal strings in catalog or surface template outputs when `edition === "public"`.
 * - Does not touch `UI_URIS` so `/.well-known/mcp.json` preserves `ui_resources.length === 5`.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import {
  A2UI_MIME_TYPE,
  A2UI_URIS,
  ALL_WORKFORCE_TOOL_NAMES,
  buildA2uiTemplate,
  getWorkforceCatalog,
  isWorkforceToolName,
} from "../a2ui/index.js";
import type { McpEdition } from "../core/index.js";

/**
 * Discovery URIs advertised under `a2ui_resources` in `/.well-known/mcp.json`.
 */
export const A2UI_DISCOVERY_URIS = [
  A2UI_URIS.catalog,
  A2UI_URIS.surfaceTemplate,
] as const;

/**
 * Registers the static A2UI v1.0 catalog resource and the per-tool surface ResourceTemplate.
 */
export function registerA2uiResources(
  server: McpServer,
  edition: McpEdition = "sugukuru",
): void {
  // 1. Static A2UI v1.0 Catalog Resource (`a2ui://workforce/catalog`)
  server.registerResource(
    "a2ui-workforce-catalog",
    A2UI_URIS.catalog,
    {
      mimeType: "application/json",
      description:
        edition === "public"
          ? "A2UI v1.0 信頼コンポーネント・アクションカタログ（公開エディション）。Trusted A2UI v1.0 component and action catalog."
          : "A2UI v1.0 信頼コンポーネント・アクションカタログ。Trusted A2UI v1.0 workforce component and action catalog.",
    },
    async () => ({
      contents: [
        {
          uri: A2UI_URIS.catalog,
          mimeType: "application/json",
          text: JSON.stringify(getWorkforceCatalog(edition), null, 2),
        },
      ],
    }),
  );

  // 2. Per-tool A2UI v1.0 Surface Template Resource (`a2ui://workforce/surface/{toolName}`)
  server.registerResource(
    "a2ui-workforce-surface",
    new ResourceTemplate(A2UI_URIS.surfaceTemplate, {
      list: undefined,
      complete: {
        toolName: (value: string) => {
          const prefix = value.trim().toLowerCase();
          return prefix
            ? ALL_WORKFORCE_TOOL_NAMES.filter((name) => name.toLowerCase().startsWith(prefix))
            : [...ALL_WORKFORCE_TOOL_NAMES];
        },
      },
    }),
    {
      mimeType: A2UI_MIME_TYPE,
      description:
        "指定ツールに対応する A2UI v1.0 サーフェステンプレート（createSurface + updateComponents）。A2UI v1.0 surface template for a registered tool.",
    },
    async (_uri, variables) => {
      const toolName = String(variables.toolName ?? "");
      if (!isWorkforceToolName(toolName)) {
        throw new McpError(ErrorCode.InvalidParams, "Unknown tool");
      }

      const resolvedUri = A2UI_URIS.surfaceForTool(toolName);
      const template = buildA2uiTemplate(toolName, edition);
      return {
        contents: [
          {
            uri: resolvedUri,
            mimeType: A2UI_MIME_TYPE,
            text: JSON.stringify(template, null, 2),
          },
        ],
      };
    },
  );
}
