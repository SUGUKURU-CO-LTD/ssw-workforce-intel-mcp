/**
 * A2UI v1.0 Wire Specification Zod Schemas & TypeScript Types.
 *
 * Strictly follows the A2UI v1.0 protocol:
 * - Wire version is `"1.0"` (no `"v"` prefix)
 * - MIME type is `"application/a2ui+json"`
 * - Dynamic DataBinding uses `{ "@path": "..." }`
 * - Dynamic FunctionCall uses `{ "@call": "...", args: {...}, catalogId?: "..." }`
 * - ChildList template `path` and `updateDataModel.path` remain unprefixed `"path"`
 * - `updateDataModel.value` is REQUIRED (`null` deletes the key; never omitted)
 * - Supports canonical v1.0 inbound `action` plus legacy v0.8 `userAction` normalization
 */

import { z } from "zod";

export const A2UI_VERSION = "1.0" as const;
export const A2UI_MIME_TYPE = "application/a2ui+json" as const;

// ==========================================================================
// Dynamic Values, Data Bindings, Function Calls, Checks & Child Lists
// ==========================================================================

export const DataBindingSchema = z
  .object({
    // Accepts RFC 6901 root pointer `""`, absolute `/...` pointers, and relative template paths
    "@path": z.string(),
  })
  .strict();
export type DataBinding = z.infer<typeof DataBindingSchema>;

export const FunctionCallSchema = z
  .object({
    "@call": z.string().min(1),
    args: z.record(z.string(), z.unknown()).default({}),
    catalogId: z.string().min(1).optional(),
  })
  .strict();
export type FunctionCall = z.infer<typeof FunctionCallSchema>;

export const DynamicStringSchema = z.union([z.string(), DataBindingSchema, FunctionCallSchema]);
export type DynamicString = z.infer<typeof DynamicStringSchema>;

export const DynamicNumberSchema = z.union([z.number(), DataBindingSchema, FunctionCallSchema]);
export type DynamicNumber = z.infer<typeof DynamicNumberSchema>;

export const DynamicBooleanSchema = z.union([z.boolean(), DataBindingSchema, FunctionCallSchema]);
export type DynamicBoolean = z.infer<typeof DynamicBooleanSchema>;

export const DynamicValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
  DataBindingSchema,
  FunctionCallSchema,
  z.array(z.unknown()),
  z.record(z.string(), z.unknown()),
]);
export type DynamicValue = z.infer<typeof DynamicValueSchema>;

/**
 * A2UI v1.0 ChildList: either an explicit array of child component IDs or a
 * template binding using unprefixed `path` + `componentId`.
 */
export const ChildListTemplateSchema = z
  .object({
    path: z.string().min(1),
    componentId: z.string().min(1),
  })
  .strict();
export type ChildListTemplate = z.infer<typeof ChildListTemplateSchema>;

export const ChildListSchema = z.union([z.array(z.string().min(1)), ChildListTemplateSchema]);
export type ChildList = z.infer<typeof ChildListSchema>;

/**
 * Declarative v1.0 validation rule attached to components via `"@checks"`.
 */
export const CheckRuleSchema = z
  .object({
    condition: DynamicBooleanSchema,
    message: DynamicStringSchema,
    severity: z.enum(["error", "warning", "info"]).optional(),
  })
  .strict();
export type CheckRule = z.infer<typeof CheckRuleSchema>;

export const ComponentActionEventSchema = z
  .object({
    name: z.string().min(1),
    context: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type ComponentActionEvent = z.infer<typeof ComponentActionEventSchema>;

export const ComponentActionSchema = z
  .object({
    event: ComponentActionEventSchema,
  })
  .strict();
export type ComponentAction = z.infer<typeof ComponentActionSchema>;

export const AccessibilityMetadataSchema = z
  .object({
    label: DynamicStringSchema.optional(),
    description: DynamicStringSchema.optional(),
  })
  .strict();
export type AccessibilityMetadata = z.infer<typeof AccessibilityMetadataSchema>;

/**
 * Flat adjacency-list component node in `updateComponents.components`.
 * Component-specific Basic/Domain catalog properties are allowed via passthrough,
 * while core A2UI v1.0 structural fields (`id`, `component`, `children`, `action`, `@checks`)
 * are strictly validated.
 */
export const A2uiComponentSchema = z
  .object({
    id: z.string().min(1),
    component: z.string().min(1),
    children: ChildListSchema.optional(),
    child: z.string().min(1).optional(),
    weight: z.number().optional(),
    action: ComponentActionSchema.optional(),
    accessibility: AccessibilityMetadataSchema.optional(),
    "@accessibility": AccessibilityMetadataSchema.optional(),
    "@checks": z.array(CheckRuleSchema).optional(),
    "@catalogId": z.string().min(1).optional(),
    "@metadata": z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();
export type A2uiComponent = z.infer<typeof A2uiComponentSchema>;

// ==========================================================================
// Agent -> Renderer Wire Messages (A2UI v1.0)
// ==========================================================================

export const CreateSurfacePayloadSchema = z
  .object({
    surfaceId: z.string().min(1),
    catalogId: z.string().min(1),
    theme: z.record(z.string(), z.unknown()).optional(),
    sendDataModel: z.boolean().optional(),
  })
  .strict();
export type CreateSurfacePayload = z.infer<typeof CreateSurfacePayloadSchema>;

export const CreateSurfaceMessageSchema = z
  .object({
    version: z.literal(A2UI_VERSION),
    createSurface: CreateSurfacePayloadSchema,
  })
  .strict();
export type CreateSurfaceMessage = z.infer<typeof CreateSurfaceMessageSchema>;

export const UpdateComponentsPayloadSchema = z
  .object({
    surfaceId: z.string().min(1),
    components: z.array(A2uiComponentSchema).min(1),
  })
  .strict();
export type UpdateComponentsPayload = z.infer<typeof UpdateComponentsPayloadSchema>;

export const UpdateComponentsMessageSchema = z
  .object({
    version: z.literal(A2UI_VERSION),
    updateComponents: UpdateComponentsPayloadSchema,
  })
  .strict();
export type UpdateComponentsMessage = z.infer<typeof UpdateComponentsMessageSchema>;

/**
 * `updateDataModel` payload:
 * - `path` MUST remain unprefixed `"path"` (JSON Pointer RFC 6901, e.g. `"/"`).
 * - `value` is REQUIRED in A2UI v1.0 (`null` deletes key; omitting `value` is invalid).
 */
export const UpdateDataModelPayloadSchema = z
  .object({
    surfaceId: z.string().min(1),
    path: z.string().min(1),
    value: z.unknown(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (!Object.prototype.hasOwnProperty.call(data, "value") || data.value === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["value"],
        message: "updateDataModel.value is required in A2UI v1.0 (use null to delete key)",
      });
    }
  });
export type UpdateDataModelPayload = z.infer<typeof UpdateDataModelPayloadSchema>;

export const UpdateDataModelMessageSchema = z
  .object({
    version: z.literal(A2UI_VERSION),
    updateDataModel: UpdateDataModelPayloadSchema,
  })
  .strict();
export type UpdateDataModelMessage = z.infer<typeof UpdateDataModelMessageSchema>;

export const DeleteSurfacePayloadSchema = z
  .object({
    surfaceId: z.string().min(1),
  })
  .strict();
export type DeleteSurfacePayload = z.infer<typeof DeleteSurfacePayloadSchema>;

export const DeleteSurfaceMessageSchema = z
  .object({
    version: z.literal(A2UI_VERSION),
    deleteSurface: DeleteSurfacePayloadSchema,
  })
  .strict();
export type DeleteSurfaceMessage = z.infer<typeof DeleteSurfaceMessageSchema>;

export const A2uiAgentToRendererMessageSchema = z.union([
  CreateSurfaceMessageSchema,
  UpdateComponentsMessageSchema,
  UpdateDataModelMessageSchema,
  DeleteSurfaceMessageSchema,
]);
export type A2uiAgentToRendererMessage = z.infer<typeof A2uiAgentToRendererMessageSchema>;

// ==========================================================================
// Renderer -> Agent Inbound Action Schemas (v1.0 canonical + v0.8 legacy)
// ==========================================================================

export const A2uiActionPayloadSchema = z
  .object({
    name: z.string().min(1),
    surfaceId: z.string().min(1),
    sourceComponentId: z.string().min(1),
    timestamp: z.string().optional(),
    context: z.record(z.string(), z.unknown()).optional(),
    userMessage: z.string().optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type A2uiActionPayload = z.infer<typeof A2uiActionPayloadSchema>;

export const A2uiActionMessageSchema = z
  .object({
    version: z.literal(A2UI_VERSION),
    action: A2uiActionPayloadSchema,
  })
  .strict();
export type A2uiActionMessage = z.infer<typeof A2uiActionMessageSchema>;

export const LegacyUserActionPayloadSchema = z
  .object({
    name: z.string().min(1),
    surfaceId: z.string().min(1),
    sourceComponentId: z.string().min(1),
    timestamp: z.string().optional(),
    context: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type LegacyUserActionPayload = z.infer<typeof LegacyUserActionPayloadSchema>;

export const LegacyUserActionMessageSchema = z
  .object({
    version: z.string().optional(),
    userAction: LegacyUserActionPayloadSchema,
  })
  .strict();
export type LegacyUserActionMessage = z.infer<typeof LegacyUserActionMessageSchema>;

/**
 * Normalizes an inbound renderer action payload into canonical A2UI v1.0 `A2uiActionMessage`.
 * Accepts:
 * - Canonical v1.0: `{ version: "1.0", action: { name, surfaceId, sourceComponentId, ... } }`
 * - Legacy v0.8: `{ userAction: { name, surfaceId, sourceComponentId, ... } }` (optional `version`)
 *
 * Returns `null` if the payload conforms to neither schema.
 */
export function normalizeInboundAction(payload: unknown): A2uiActionMessage | null {
  const canonical = A2uiActionMessageSchema.safeParse(payload);
  if (canonical.success) {
    return canonical.data;
  }

  const legacy = LegacyUserActionMessageSchema.safeParse(payload);
  if (legacy.success) {
    const ua = legacy.data.userAction;
    const action: A2uiActionPayload = {
      name: ua.name,
      surfaceId: ua.surfaceId,
      sourceComponentId: ua.sourceComponentId,
      ...(ua.timestamp !== undefined ? { timestamp: ua.timestamp } : {}),
      ...(ua.context !== undefined ? { context: ua.context } : {}),
      metadata: {
        normalizedFrom: legacy.data.version ?? "v0.8",
      },
    };
    return {
      version: A2UI_VERSION,
      action,
    };
  }

  return null;
}
