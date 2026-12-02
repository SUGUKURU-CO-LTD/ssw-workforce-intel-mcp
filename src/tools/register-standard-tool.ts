import type { DataFetcher, IntelEngine } from "../core/index.js";
import { containsPiiInValue } from "../security/index.js";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ZodRawShapeCompat } from "@modelcontextprotocol/sdk/server/zod-compat.js";
import { z } from "zod";
import { withToolSpan } from "../observability.js";

/**
 * Shared degraded-mode output schema fields supported by all Workforce Intel tools.
 */
export const DEGRADED_OUTPUT_FIELDS = {
  degraded: z.boolean().optional(),
  degradedReasons: z.array(z.string()).optional(),
} as const;

export interface StandardToolUiConfig {
  resourceUri: string;
  visibility?: Array<"model" | "app">;
  entrypoints?: {
    aux_pane?: boolean | Record<string, unknown>;
    global?: boolean | Record<string, unknown>;
  };
}

export interface StandardToolAnnotations {
  readOnlyHint: true;
  idempotentHint: boolean;
  openWorldHint: boolean;
  destructiveHint?: boolean;
}

export type StandardToolHandlerResult<TData extends Record<string, unknown>> =
  | TData
  | {
      isError: true;
      error: string | Record<string, unknown>;
    };

export interface StandardToolOptions<
  TInputSchema extends z.ZodObject<z.ZodRawShape>,
  TOutputSchema extends z.ZodObject<z.ZodRawShape>,
> {
  name: string;
  title: string;
  description: string;
  inputSchema: TInputSchema;
  outputSchema: TOutputSchema;
  annotations: StandardToolAnnotations;
  ui?: StandardToolUiConfig | undefined;
  _meta?: Record<string, unknown> | undefined;
  spanName?: string | undefined;
  spanAttributes?: (args: z.infer<TInputSchema>) => Record<string, string | number | boolean>;
  handler: (
    args: z.infer<TInputSchema>,
  ) => Promise<StandardToolHandlerResult<z.infer<TOutputSchema>>>;
}

interface FallbackAwareFetcher {
  getLastFetchStatus?: () => {
    isFallback: boolean;
    isSynthetic?: boolean;
    source?: string;
    reason?: string | undefined;
  };
}

const engineFetcherRegistry = new WeakMap<IntelEngine, DataFetcher>();

/**
 * Associates an IntelEngine instance with its underlying DataFetcher so tools can
 * dynamically inspect e-Stat fallback status without mutating core engine types.
 */
export function registerEngineDataFetcher(engine: IntelEngine, dataFetcher: DataFetcher): void {
  engineFetcherRegistry.set(engine, dataFetcher);
}

/**
 * Checks whether the engine's DataFetcher (or static CSV fallback flag) is currently
 * running in degraded/fallback mode.
 */
export function getEStatFallbackStatus(
  engine: IntelEngine,
  isCsvFallback = false,
): { isFallback: boolean; reason?: string } {
  const fetcher = engineFetcherRegistry.get(engine) as FallbackAwareFetcher | undefined;
  const status = fetcher?.getLastFetchStatus?.();
  if (status?.isFallback) {
    return {
      isFallback: true,
      reason:
        status.reason ??
        "e-Stat API 失敗 → CSV にフォールバックしました / e-Stat API failed, fell back to CSV",
    };
  }
  if (isCsvFallback) {
    return {
      isFallback: true,
      reason:
        "e-Stat API 未接続またはフォールバック → バンドル CSV を使用中 / Using bundled CSV fallback",
    };
  }
  return { isFallback: false };
}

/**
 * Merges tool-level and runtime fallback degraded reasons into a deduplicated pair.
 */
export function mergeDegradedState(
  existingDegraded: boolean | undefined,
  existingReasons: readonly string[] | undefined,
  extraReasons: readonly (string | undefined | null | false)[],
): { degraded: boolean; degradedReasons: string[] } {
  const merged = new Set<string>(existingReasons ?? []);
  for (const r of extraReasons) {
    if (typeof r === "string" && r.trim().length > 0) {
      merged.add(r);
    }
  }
  const degradedReasons = [...merged];
  return {
    degraded: Boolean(existingDegraded) || degradedReasons.length > 0,
    degradedReasons,
  };
}

function isErrorResult<TData extends Record<string, unknown>>(
  res: StandardToolHandlerResult<TData>,
): res is { isError: true; error: string | Record<string, unknown> } {
  return (
    typeof res === "object" &&
    res !== null &&
    "isError" in res &&
    (res as { isError?: unknown }).isError === true
  );
}

function buildErrorResponse(errorPayload: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(
          typeof errorPayload === "object" && errorPayload !== null && "error" in errorPayload
            ? errorPayload
            : { error: errorPayload },
        ),
      },
    ],
    isError: true as const,
  };
}

function normalizeOutputShape(outputSchema: z.ZodObject<z.ZodRawShape>): ZodRawShapeCompat {
  const shape = { ...outputSchema.shape } as Record<string, z.ZodTypeAny>;
  if (!("degraded" in shape)) {
    shape.degraded = DEGRADED_OUTPUT_FIELDS.degraded;
  }
  if (!("degradedReasons" in shape)) {
    shape.degradedReasons = DEGRADED_OUTPUT_FIELDS.degradedReasons;
  }
  return shape as unknown as ZodRawShapeCompat;
}

/**
 * Unified tool registration helper for all Workforce Intel MCP tools.
 *
 * Wraps both standard tools (`server.registerTool`) and UI-bound tools (`registerAppTool`)
 * with:
 * - Required `title`, `inputSchema`, `outputSchema` (supporting `degraded`/`degradedReasons`), and `annotations`
 * - Automatic `containsPiiInValue(args)` PII guard returning `isError: true`
 * - Zod `.safeParse` validation returning `isError: true`
 * - OpenTelemetry span wrapping via `withToolSpan`
 * - `_meta.ui` + optional `com.google.antigravity/ui` `entrypoints` (`aux_pane` / `global`)
 */
export function registerStandardTool<
  TInputSchema extends z.ZodObject<z.ZodRawShape>,
  TOutputSchema extends z.ZodObject<z.ZodRawShape>,
>(
  server: Pick<McpServer, "registerTool">,
  options: StandardToolOptions<TInputSchema, TOutputSchema>,
): void {
  const {
    name,
    title,
    description,
    inputSchema,
    outputSchema,
    annotations,
    ui,
    _meta,
    spanName,
    spanAttributes,
    handler,
  } = options;

  const inputShape = inputSchema.shape as unknown as ZodRawShapeCompat;
  const outputShape = normalizeOutputShape(outputSchema);

  const callback = async (rawArgs: Record<string, unknown>) => {
    const piiCheck = containsPiiInValue(rawArgs);
    if (piiCheck.detected) {
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({
              error: "PII detected in input",
              reason: piiCheck.reason,
            }),
          },
        ],
        isError: true as const,
      };
    }

    const parsed = inputSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return buildErrorResponse({ error: parsed.error.flatten() });
    }

    const attrs = spanAttributes ? spanAttributes(parsed.data) : {};

    return withToolSpan(spanName ?? name, attrs, async () => {
      const result = await handler(parsed.data);
      if (isErrorResult(result)) {
        return buildErrorResponse(result.error);
      }

      const validated = outputSchema.parse(result) as Record<string, unknown>;
      return {
        content: [{ type: "text" as const, text: JSON.stringify(validated, null, 2) }],
        structuredContent: validated,
      };
    });
  };

  const resolvedAnnotations: StandardToolAnnotations & { destructiveHint: boolean } = {
    ...annotations,
    destructiveHint: annotations.destructiveHint ?? false,
  };

  if (ui) {
    const uiMeta: Record<string, unknown> = {
      resourceUri: ui.resourceUri,
      ...(ui.visibility ? { visibility: ui.visibility } : {}),
    };
    const meta: Record<string, unknown> = {
      ...(_meta ?? {}),
      ui: uiMeta,
      ...(ui.entrypoints ? { "com.google.antigravity/ui": { entrypoints: ui.entrypoints } } : {}),
    };

    registerAppTool(
      server,
      name,
      {
        title,
        description,
        inputSchema: inputShape,
        outputSchema: outputShape,
        annotations: resolvedAnnotations,
        _meta: meta as { ui: { resourceUri: string; visibility?: ("model" | "app")[] } } & Record<
          string,
          unknown
        >,
      },
      callback as never,
    );
    return;
  }

  server.registerTool(
    name,
    {
      title,
      description,
      inputSchema: inputShape,
      outputSchema: outputShape,
      annotations: resolvedAnnotations,
      ...(_meta ? { _meta } : {}),
    },
    callback as never,
  );
}
