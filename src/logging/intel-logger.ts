import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

/**
 * RFC5424 準拠の severity レベル。
 * RFC5424-compliant severity levels.
 * Level severity sesuai RFC5424.
 */
export type LogSeverity =
  | "emergency"
  | "alert"
  | "critical"
  | "error"
  | "warning"
  | "notice"
  | "info"
  | "debug";

/**
 * MCP notifications/message を使って RFC5424 準拠のログを送信する。
 * Send RFC5424-compliant logs via MCP notifications/message.
 * Kirim log sesuai RFC5424 melalui MCP notifications/message.
 */
export class IntelLogger {
  constructor(private readonly server: McpServer) {}

  log(severity: LogSeverity, data: unknown, logger?: string): void {
    this.server.server
      .sendLoggingMessage({
        level: severity,
        data,
        logger: logger ?? "ssw-workforce-intel-mcp",
      })
      .catch(() => {
        // MCP 接続前のログ送信エラーは無視（起動直後など）
        // Ignore send errors before MCP connection (e.g. at startup)
        // Abaikan error pengiriman sebelum koneksi MCP (mis. saat startup)
      });
  }

  debug(data: unknown, logger?: string): void {
    this.log("debug", data, logger);
  }

  info(data: unknown, logger?: string): void {
    this.log("info", data, logger);
  }

  notice(data: unknown, logger?: string): void {
    this.log("notice", data, logger);
  }

  warning(data: unknown, logger?: string): void {
    this.log("warning", data, logger);
  }

  error(data: unknown, logger?: string): void {
    this.log("error", data, logger);
  }
}
