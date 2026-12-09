import {
  type DataFetcher,
  type IntelEngine,
  type McpEdition,
  resolveMcpEdition,
} from "../core/index.js";
import {
  A2UI_MIME_TYPE,
  A2UI_URIS,
  A2UI_VERSION,
  buildA2uiDataPatch,
  isWorkforceToolName,
} from "../a2ui/index.js";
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

export interface ToolCallbackExtra {
  _meta?: Record<string, unknown> | undefined;
  [key: string]: unknown;
}

export type ToolContentBlock =
  | { type: "text"; text: string }
  | {
      type: "resource";
      resource: {
        uri: string;
        mimeType: string;
        text: string;
      };
      annotations?: {
        audience?: Array<"user" | "assistant">;
        priority?: number;
      };
    };

export interface ToolDispatchResult {
  content: ToolContentBlock[];
  structuredContent?: Record<string, unknown>;
  parsedArgs?: Record<string, unknown>;
  isError?: true;
}

/**
 * Strips `"Proprietary"` qualifiers from an attribution license string for `public` edition.
 */
export function sanitizePublicLicense(license: string): string {
  const cleaned = license
    .replace(/\s*\+\s*Proprietary\b/gi, "")
    .replace(/\bProprietary\s*\+\s*/gi, "")
    .replace(/\bProprietary\b/gi, "")
    .trim();
  return cleaned.length > 0 ? cleaned : "政府標準利用規約 第2.0版（CC BY 4.0 互換）";
}

function stripProprietaryAttribution(
  validated: Record<string, unknown>,
  edition: McpEdition,
): Record<string, unknown> {
  if (edition !== "public") return validated;
  const attr = validated.attribution;
  if (
    attr &&
    typeof attr === "object" &&
    !Array.isArray(attr) &&
    typeof (attr as Record<string, unknown>).license === "string"
  ) {
    const attrRecord = attr as Record<string, unknown>;
    const cleanedLicense = sanitizePublicLicense(attrRecord.license as string);
    if (cleanedLicense !== attrRecord.license) {
      return {
        ...validated,
        attribution: {
          ...attrRecord,
          license: cleanedLicense,
        },
      };
    }
  }
  return validated;
}

export type ToolDispatchFn = (
  rawArgs: Record<string, unknown>,
  extra?: ToolCallbackExtra,
) => Promise<ToolDispatchResult>;

const engineFetcherRegistry = new WeakMap<IntelEngine, DataFetcher>();
const serverToolDispatchers = new WeakMap<object, Map<string, ToolDispatchFn>>();
const serverEditionRegistry = new WeakMap<object, McpEdition>();

/**
 * Associates an McpServer instance with its active edition ("sugukuru" | "public")
 * so A2UI opt-in embedded data patches follow the exact server edition.
 */
export function setServerEdition(server: object, edition: McpEdition): void {
  serverEditionRegistry.set(server, edition);
}

/**
 * Returns the active edition associated with a server, falling back to `resolveMcpEdition()`.
 */
export function getServerEdition(server: object): McpEdition {
  return serverEditionRegistry.get(server) ?? resolveMcpEdition();
}

/**
 * Returns the tool dispatcher map bound to an McpServer instance.
 */
export function getToolDispatcher(server: object): Map<string, ToolDispatchFn> {
  let map = serverToolDispatchers.get(server);
  if (!map) {
    map = new Map<string, ToolDispatchFn>();
    serverToolDispatchers.set(server, map);
  }
  return map;
}

/**
 * Dispatches a registered standard tool by name through the exact same
 * NFKC Zero-PII guard, Zod schema validation, OTel span, and output schema parser
 * used by MCP `tools/call`.
 */
export async function dispatchToolCall(
  server: object,
  name: string,
  rawArgs: Record<string, unknown> = {},
  extra?: ToolCallbackExtra,
): Promise<ToolDispatchResult> {
  const fn = getToolDispatcher(server).get(name);
  if (!fn) {
    return buildErrorResponse({ error: `Unknown tool: ${name}` });
  }
  return fn(rawArgs, extra);
}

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

function compactOutputFieldSchema(schema: z.ZodTypeAny): z.ZodTypeAny {
  let isOptional = false;
  let isNullable = false;
  let current: z.ZodTypeAny = schema;

  while (true) {
    if (current instanceof z.ZodOptional) {
      isOptional = true;
      current = current._def.innerType;
    } else if (current instanceof z.ZodNullable) {
      isNullable = true;
      current = current._def.innerType;
    } else if (current instanceof z.ZodDefault) {
      isOptional = true;
      current = current._def.innerType;
    } else if (current instanceof z.ZodEffects) {
      current = current._def.schema;
    } else {
      break;
    }
  }

  let base: z.ZodTypeAny;
  if (current instanceof z.ZodString) {
    base = z.string();
  } else if (current instanceof z.ZodNumber) {
    base = current.isInt ? z.number().int() : z.number();
  } else if (current instanceof z.ZodBoolean) {
    base = z.boolean();
  } else if (current instanceof z.ZodEnum) {
    base = z.enum(current._def.values);
  } else if (current instanceof z.ZodLiteral) {
    base = z.literal(current._def.value);
  } else if (current instanceof z.ZodArray) {
    const elem = current._def.type;
    if (elem instanceof z.ZodString) {
      base = z.array(z.string());
    } else if (elem instanceof z.ZodNumber) {
      base = z.array(z.number());
    } else if (elem instanceof z.ZodBoolean) {
      base = z.array(z.boolean());
    } else {
      base = z.array(z.unknown());
    }
  } else if (current instanceof z.ZodObject || current instanceof z.ZodRecord) {
    base = z.record(z.unknown());
  } else if (current instanceof z.ZodUnion) {
    const options = current._def.options as z.ZodTypeAny[];
    const nonNull = options.filter((o) => !(o instanceof z.ZodNull));
    if (nonNull.length < options.length) {
      isNullable = true;
    }
    if (nonNull.length === 1 && nonNull[0]) {
      base = compactOutputFieldSchema(nonNull[0]);
    } else if (
      nonNull.length > 0 &&
      nonNull.every((o) => o instanceof z.ZodObject || o instanceof z.ZodRecord)
    ) {
      base = z.record(z.unknown());
    } else {
      base = z.unknown();
    }
  } else if (current instanceof z.ZodNull) {
    base = z.null();
  } else {
    base = z.unknown();
  }

  if (isNullable && !(base instanceof z.ZodNullable)) {
    base = base.nullable();
  }
  if (isOptional && !(base instanceof z.ZodOptional)) {
    base = base.optional();
  }
  return base;
}

function normalizeOutputShape(outputSchema: z.ZodObject<z.ZodRawShape>): ZodRawShapeCompat {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const [key, fieldSchema] of Object.entries(outputSchema.shape)) {
    shape[key] = compactOutputFieldSchema(fieldSchema);
  }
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

  const outputShape = normalizeOutputShape(outputSchema);

  const callback: ToolDispatchFn = async (
    rawArgs: Record<string, unknown>,
    extra?: ToolCallbackExtra,
  ) => {
    const safeArgs = rawArgs ?? {};
    const piiCheck = containsPiiInValue(safeArgs);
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

    const parsed = inputSchema.safeParse(safeArgs);
    if (!parsed.success) {
      return buildErrorResponse({ error: parsed.error.flatten() });
    }

    const attrs = spanAttributes ? spanAttributes(parsed.data) : {};

    return withToolSpan(spanName ?? name, attrs, async () => {
      const result = await handler(parsed.data);
      if (isErrorResult(result)) {
        return buildErrorResponse(result.error);
      }

      const edition = getServerEdition(server);
      const validated = stripProprietaryAttribution(
        outputSchema.parse(result) as Record<string, unknown>,
        edition,
      );
      const content: ToolContentBlock[] = [
        { type: "text" as const, text: JSON.stringify(validated, null, 2) },
      ];

      const a2uiMetaOptIn = (
        extra?._meta as { a2ui?: { includeDataModel?: unknown } } | undefined
      )?.a2ui?.includeDataModel;

      if (a2uiMetaOptIn === true && isWorkforceToolName(name)) {
        const patch = buildA2uiDataPatch(name, parsed.data, validated, edition);
        content.push({
          type: "resource" as const,
          resource: {
            uri: `${A2UI_URIS.surfaceForTool(name)}/data`,
            mimeType: A2UI_MIME_TYPE,
            text: JSON.stringify(patch),
          },
          annotations: { audience: ["user" as const] },
        });
      }

      return {
        content,
        structuredContent: validated,
        parsedArgs: parsed.data as Record<string, unknown>,
      };
    });
  };

  getToolDispatcher(server).set(name, callback);

  // Wire callback for MCP SDK omits internal `parsedArgs` metadata
  const mcpCallback = async (
    rawArgs: Record<string, unknown>,
    extra?: ToolCallbackExtra,
  ) => {
    const res = await callback(rawArgs, extra);
    if (res.isError) {
      return { content: res.content, isError: true as const };
    }
    return {
      content: res.content,
      ...(res.structuredContent !== undefined ? { structuredContent: res.structuredContent } : {}),
    };
  };

  const resolvedAnnotations: StandardToolAnnotations & { destructiveHint: boolean } = {
    ...annotations,
    destructiveHint: annotations.destructiveHint ?? false,
  };

  const a2uiMeta = {
    resourceUri: A2UI_URIS.surfaceForTool(name),
    mimeType: A2UI_MIME_TYPE,
    version: A2UI_VERSION,
  };

  if (ui) {
    const uiMeta: Record<string, unknown> = {
      resourceUri: ui.resourceUri,
      ...(ui.visibility ? { visibility: ui.visibility } : {}),
    };
    const meta: Record<string, unknown> = {
      ...(_meta ?? {}),
      a2ui: a2uiMeta,
      ui: uiMeta,
      ...(ui.entrypoints ? { "com.google.antigravity/ui": { entrypoints: ui.entrypoints } } : {}),
    };

    registerAppTool(
      server,
      name,
      {
        title,
        description,
        inputSchema: inputSchema as unknown as ZodRawShapeCompat,
        outputSchema: outputShape,
        annotations: resolvedAnnotations,
        _meta: meta as { ui: { resourceUri: string; visibility?: ("model" | "app")[] } } & Record<
          string,
          unknown
        >,
      },
      mcpCallback as never,
    );
    return;
  }

  const standardMeta: Record<string, unknown> = {
    ...(_meta ?? {}),
    a2ui: a2uiMeta,
  };

  server.registerTool(
    name,
    {
      title,
      description,
      inputSchema: inputSchema as unknown as ZodRawShapeCompat,
      outputSchema: outputShape,
      annotations: resolvedAnnotations,
      _meta: standardMeta,
    },
    mcpCallback as never,
  );
}
