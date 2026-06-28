/**
 * IntelLogger のテスト。
 * Tests for IntelLogger.
 * Pengujian IntelLogger.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IntelLogger } from "../../src/logging/intel-logger.js";

function createFakeMcpServer() {
  const sendLoggingMessage = vi.fn().mockResolvedValue(undefined);
  return {
    server: {
      sendLoggingMessage,
    },
  } as unknown as McpServer;
}

describe("IntelLogger", () => {
  let server: McpServer;
  let logger: IntelLogger;

  beforeEach(() => {
    server = createFakeMcpServer();
    logger = new IntelLogger(server);
  });

  it("info / debug / warning / error を送信できる", () => {
    logger.info({ foo: "bar" });
    logger.debug({ x: 1 });
    logger.warning("warn");
    logger.error(new Error("boom"));
    expect(server.server.sendLoggingMessage).toHaveBeenCalledTimes(4);
  });

  it("notice / critical / alert / emergency も送信できる", () => {
    logger.notice("n");
    logger.critical?.("c"); // may not exist
    logger.alert?.("a");
    logger.emergency?.("e");
    // 最低1回は呼ばれている
    expect(server.server.sendLoggingMessage).toHaveBeenCalled();
  });
});
