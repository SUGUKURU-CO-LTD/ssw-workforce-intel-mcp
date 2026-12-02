/**
 * ツール実行の OpenTelemetry トレーシングヘルパー。
 * OpenTelemetry tracing helpers for tool execution.
 * Helper tracing OpenTelemetry untuk eksekusi tool.
 */

import { type Span, SpanStatusCode, trace } from "@opentelemetry/api";

const tracer = trace.getTracer("ssw-workforce-intel-mcp", "1.0.0");

/**
 * ツール実行をトレースするラッパー。
 * Wraps tool execution with OpenTelemetry tracing.
 * Membungkus eksekusi tool dengan tracing OpenTelemetry.
 */
export async function withToolSpan<T>(
  toolName: string,
  attributes: Record<string, string | number | boolean>,
  fn: (span: Span) => Promise<T>,
): Promise<T> {
  return tracer.startActiveSpan(`tool.${toolName}`, async (span) => {
    try {
      for (const [key, value] of Object.entries(attributes)) {
        span.setAttribute(key, value);
      }
      const result = await fn(span);
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (err) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: String(err) });
      throw err;
    } finally {
      span.end();
    }
  });
}

/**
 * e-Stat API 呼び出しをトレースするラッパー。
 * Wraps an e-Stat API call with OpenTelemetry tracing.
 * Membungkus panggilan API e-Stat dengan tracing OpenTelemetry.
 */
export async function withEStatSpan<T>(
  statsDataId: string,
  fn: (span: Span) => Promise<T>,
): Promise<T> {
  return tracer.startActiveSpan("estat.getStatsData", async (span) => {
    span.setAttribute("estat.stats_data_id", statsDataId);
    try {
      const result = await fn(span);
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (err) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: String(err) });
      throw err;
    } finally {
      span.end();
    }
  });
}
