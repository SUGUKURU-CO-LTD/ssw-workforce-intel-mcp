/**
 * Workforce Intel のサーバーサイド pino ロガー。
 * Server-side pino logger for Workforce Intel.
 * Logger pino sisi server untuk Workforce Intel.
 */

import pino from "pino";

const REDACT_PATHS = ["password", "access_key", "*.password", "*.access_key", "appId", "*.appId"];

const isStdioTransport =
  process.env.MCP_TRANSPORT === "stdio" || process.argv.includes("--stdio");

export const logger = pino(
  {
    name: "ssw-workforce-intel-mcp",
    level: process.env.LOG_LEVEL ?? (isStdioTransport ? "warn" : "info"),
    redact: {
      paths: REDACT_PATHS,
      censor: "[REDACTED]",
    },
  },
  isStdioTransport ? pino.destination(2) : undefined,
);
