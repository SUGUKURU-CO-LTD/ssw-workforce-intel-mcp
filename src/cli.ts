#!/usr/bin/env node
/**
 * Stdio CLI entrypoint for `@sugukuru/ssw-workforce-intel-mcp` (`dist/cli.js`, defaults to `MCP_EDITION=public`).
 */
process.env.MCP_EDITION ||= "public";
process.env.MCP_TRANSPORT ||= "stdio";
process.env.LOG_LEVEL ||= "silent";

const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js");
const { createConfiguredMcpServer } = await import("./index.js");

const server = createConfiguredMcpServer();
const transport = new StdioServerTransport();
await server.connect(transport);
