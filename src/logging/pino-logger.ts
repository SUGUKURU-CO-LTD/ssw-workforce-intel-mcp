/**
 * Workforce Intel のサーバーサイド pino ロガー。
 * Server-side pino logger for Workforce Intel.
 * Logger pino sisi server untuk Workforce Intel.
 */

import pino from "pino";

const REDACT_PATHS = ["password", "access_key", "*.password", "*.access_key", "appId", "*.appId"];

export const logger = pino({
  name: "ssw-workforce-intel-mcp",
  level: process.env.LOG_LEVEL ?? "info",
  redact: {
    paths: REDACT_PATHS,
    censor: "[REDACTED]",
  },
});
