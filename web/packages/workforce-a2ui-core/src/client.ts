/**
 * Workforce A2UI v1.0 HTTP & SSE Client with Pre-Flight Zero-PII Airlock
 * and Monotonic Latest-Wins Race Guard (`AbortController` + sequence counter).
 */

import type { ActionPayload } from "@a2ui/web_core";
import { assertZeroPii } from "./pii-guard.js";

export const A2UI_WIRE_VERSION = "1.0" as const;
export const A2UI_WIRE_MIME_TYPE = "application/a2ui+json" as const;

export interface A2uiWireActionPayload {
  name: string;
  surfaceId: string;
  sourceComponentId: string;
  timestamp?: string;
  context?: Record<string, unknown>;
  userMessage?: string;
  metadata?: Record<string, unknown>;
}

export interface A2uiWireActionMessage {
  version: "1.0";
  action: A2uiWireActionPayload;
}

export type A2uiWireMessage = Record<string, unknown>;

export interface WorkforceA2uiClientOptions {
  /**
   * Base endpoint URL:
   * - `""` (default in Next.js browser): routes to `/api/a2ui/surface`, `/api/a2ui/action`, `/api/agent/a2ui`
   * - `"/api"` or `"https://.../api"`: routes to `{baseUrl}/a2ui/surface`, `{baseUrl}/a2ui/action`, `{baseUrl}/agent/a2ui`
   * - `"http://127.0.0.1:8081"` (direct MCP server): routes to `{baseUrl}/a2ui/surface`, `{baseUrl}/a2ui/action`, `{baseUrl}/api/agent/a2ui`
   */
  baseUrl?: string;
  surfacePath?: string;
  actionPath?: string;
  agentPromptPath?: string;
  catalogPath?: string;
  bearerToken?: string;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
}

export interface FetchSurfaceOptions {
  surfaceId?: string;
  concurrencyKey?: string;
  disableRaceGuard?: boolean;
  signal?: AbortSignal;
  onStaleDrop?: (droppedSeq: number) => void;
}

export interface SendActionOptions {
  concurrencyKey?: string;
  disableRaceGuard?: boolean;
  signal?: AbortSignal;
  onStaleDrop?: (droppedSeq: number) => void;
}

export interface StreamAgentPromptOptions {
  prefecture?: string;
  context?: Record<string, unknown>;
  concurrencyKey?: string;
  disableRaceGuard?: boolean;
  signal?: AbortSignal;
  onStaleDrop?: (droppedSeq: number) => void;
}

export class WorkforceA2uiHttpError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(message: string, status: number, body: unknown) {
    super(message);
    this.name = "WorkforceA2uiHttpError";
    this.status = status;
    this.body = body;
  }
}

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = (err as { name?: unknown }).name;
  return name === "AbortError";
}

function tryParseJsonText(text: string): { ok: true; value: unknown } | { ok: false } {
  if (!text) return { ok: true, value: null };
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

/**
 * Normalizes either a bare `@a2ui/web_core` `ActionPayload` or an `{ version: "1.0", action }`
 * envelope into a strict Phase 1 `A2uiWireActionMessage` (omitting non-wire keys such as `catalogId`).
 */
export function toWireActionMessage(
  input: A2uiWireActionMessage | ActionPayload | A2uiWireActionPayload,
): A2uiWireActionMessage {
  const raw: Record<string, unknown> =
    "action" in input && typeof input.action === "object" && input.action !== null
      ? (input.action as unknown as Record<string, unknown>)
      : (input as unknown as Record<string, unknown>);

  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : "refresh_tool";
  const surfaceId =
    typeof raw.surfaceId === "string" && raw.surfaceId.trim() ? raw.surfaceId.trim() : "default";
  const sourceComponentId =
    typeof raw.sourceComponentId === "string" && raw.sourceComponentId.trim()
      ? raw.sourceComponentId.trim()
      : "ui-control";

  const payload: A2uiWireActionPayload = {
    name,
    surfaceId,
    sourceComponentId,
  };

  if (typeof raw.timestamp === "string" && raw.timestamp.length > 0) {
    payload.timestamp = raw.timestamp;
  }
  if (raw.context && typeof raw.context === "object" && !Array.isArray(raw.context)) {
    payload.context = raw.context as Record<string, unknown>;
  }
  if (typeof raw.userMessage === "string" && raw.userMessage.length > 0) {
    payload.userMessage = raw.userMessage;
  }
  if (raw.metadata && typeof raw.metadata === "object" && !Array.isArray(raw.metadata)) {
    payload.metadata = raw.metadata as Record<string, unknown>;
  }

  return {
    version: A2UI_WIRE_VERSION,
    action: payload,
  };
}

function parseJsonOrA2uiMessages(payload: unknown): A2uiWireMessage[] {
  if (Array.isArray(payload)) {
    return payload.filter(
      (item): item is A2uiWireMessage => typeof item === "object" && item !== null,
    );
  }
  if (payload && typeof payload === "object") {
    const rec = payload as Record<string, unknown>;
    if (Array.isArray(rec.messages)) {
      return rec.messages.filter(
        (item): item is A2uiWireMessage => typeof item === "object" && item !== null,
      );
    }
    return [rec];
  }
  return [];
}

/**
 * Parses SSE (`data: ...\n\n`) or NDJSON chunks incrementally.
 */
export function extractSseDataPayloads(buffer: string): {
  events: A2uiWireMessage[][];
  remainder: string;
} {
  const normalized = buffer.replace(/\r\n/g, "\n");
  const blocks = normalized.split("\n\n");
  const remainder = blocks.pop() ?? "";
  const events: A2uiWireMessage[][] = [];

  for (const block of blocks) {
    const lines = block.split("\n").filter((line) => {
      const t = line.trim();
      return t.length > 0 && !t.startsWith(":");
    });
    if (lines.length === 0) continue;

    const dataLines = lines
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .filter((line) => line.length > 0 && line !== "[DONE]");

    if (dataLines.length === 0) continue;
    const joined = dataLines.join("\n");
    try {
      const parsed = JSON.parse(joined) as unknown;
      const msgs = parseJsonOrA2uiMessages(parsed);
      if (msgs.length > 0) {
        events.push(msgs);
      }
    } catch {
      // Ignore malformed comment/heartbeat frames
    }
  }

  return { events, remainder };
}

export class WorkforceA2uiClient {
  private readonly baseUrl: string;
  private readonly surfacePath: string;
  private readonly actionPath: string;
  private readonly agentPromptPath: string;
  private readonly catalogPath: string;
  private readonly bearerToken?: string;
  private readonly customHeaders: Record<string, string>;
  private readonly fetchImpl: typeof fetch;

  private seqCounter = 0;
  private readonly latestSeqByChannel = new Map<string, number>();
  private readonly activeControllerByChannel = new Map<string, AbortController>();

  constructor(options: WorkforceA2uiClientOptions = {}) {
    const rawBase = stripTrailingSlash(options.baseUrl ?? "");
    this.baseUrl = rawBase;

    const isRelativeSameOrigin = rawBase === "";
    const endsWithApi = rawBase === "/api" || rawBase.endsWith("/api");

    this.surfacePath =
      options.surfacePath ?? (isRelativeSameOrigin ? "/api/a2ui/surface" : "/a2ui/surface");
    this.actionPath =
      options.actionPath ?? (isRelativeSameOrigin ? "/api/a2ui/action" : "/a2ui/action");
    this.catalogPath =
      options.catalogPath ?? (isRelativeSameOrigin ? "/api/a2ui/catalog" : "/a2ui/catalog");
    this.agentPromptPath =
      options.agentPromptPath ??
      (endsWithApi ? "/agent/a2ui" : "/api/agent/a2ui");

    this.bearerToken = options.bearerToken;
    this.customHeaders = { ...(options.headers ?? {}) };
    this.fetchImpl = options.fetchImpl ?? ((...args) => globalThis.fetch(...args));
  }

  get currentSequence(): number {
    return this.seqCounter;
  }

  /**
   * Aborts all in-flight requests across all channels (e.g. on component unmount or tab switch)
   * and advances `latestSeqByChannel` so any already-resolving responses are dropped as stale.
   */
  abortAll(): void {
    const barrierSeq = ++this.seqCounter;
    for (const channel of this.latestSeqByChannel.keys()) {
      this.latestSeqByChannel.set(channel, barrierSeq);
    }
    for (const channel of this.activeControllerByChannel.keys()) {
      this.latestSeqByChannel.set(channel, barrierSeq);
    }
    for (const controller of this.activeControllerByChannel.values()) {
      controller.abort("client_disposed");
    }
    this.activeControllerByChannel.clear();
  }

  private resolveUrl(path: string): string {
    if (/^https?:\/\//i.test(path)) return path;
    const normalizedPath = path.startsWith("/") ? path : `/${path}`;
    return `${this.baseUrl}${normalizedPath}`;
  }

  private buildHeaders(accept: string, contentType?: string): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: accept,
      ...this.customHeaders,
    };
    if (contentType) {
      headers["Content-Type"] = contentType;
    }
    if (this.bearerToken) {
      headers.Authorization = `Bearer ${this.bearerToken}`;
    }
    return headers;
  }

  private beginChannelRequest(
    channel: string,
    disableRaceGuard = false,
    externalSignal?: AbortSignal,
  ): { seq: number; signal: AbortSignal; cleanup: () => void } {
    const seq = ++this.seqCounter;
    const controller = new AbortController();

    if (!disableRaceGuard) {
      const prev = this.activeControllerByChannel.get(channel);
      if (prev) {
        prev.abort("superseded_by_newer_request");
      }
      this.latestSeqByChannel.set(channel, seq);
      this.activeControllerByChannel.set(channel, controller);
    }

    const onExternalAbort = () => controller.abort(externalSignal?.reason ?? "external_abort");
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort(externalSignal.reason ?? "external_abort");
      } else {
        externalSignal.addEventListener("abort", onExternalAbort, { once: true });
      }
    }

    const cleanup = () => {
      if (externalSignal) {
        externalSignal.removeEventListener("abort", onExternalAbort);
      }
      if (!disableRaceGuard && this.activeControllerByChannel.get(channel) === controller) {
        this.activeControllerByChannel.delete(channel);
      }
    };

    return { seq, signal: controller.signal, cleanup };
  }

  private isStale(channel: string, seq: number, disableRaceGuard = false): boolean {
    if (disableRaceGuard) return false;
    const latest = this.latestSeqByChannel.get(channel);
    return latest !== undefined && latest !== seq;
  }

  /**
   * Mode 1 Fast Path: Executes an MCP tool and returns the full A2UI v1.0
   * `[createSurface, updateComponents, updateDataModel]` message sequence.
   *
   * Runs mandatory NFKC `assertZeroPii` BEFORE touching the network.
   * Superseded rapid requests cleanly resolve to `[]` without overwriting newer state.
   */
  async fetchSurface(
    toolName: string,
    args: Record<string, unknown> = {},
    opts: FetchSurfaceOptions = {},
  ): Promise<A2uiWireMessage[]> {
    assertZeroPii({ toolName, arguments: args, surfaceId: opts.surfaceId }, "fetchSurface");

    const channel = opts.concurrencyKey ?? `surface:${opts.surfaceId ?? toolName}`;
    const { seq, signal, cleanup } = this.beginChannelRequest(
      channel,
      opts.disableRaceGuard,
      opts.signal,
    );

    try {
      const bodyPayload: Record<string, unknown> = {
        toolName,
        arguments: args,
      };
      if (opts.surfaceId) {
        bodyPayload.surfaceId = opts.surfaceId;
      }

      const res = await this.fetchImpl(this.resolveUrl(this.surfacePath), {
        method: "POST",
        headers: this.buildHeaders(
          `${A2UI_WIRE_MIME_TYPE}, application/json`,
          "application/json",
        ),
        body: JSON.stringify(bodyPayload),
        signal,
      });

      if (this.isStale(channel, seq, opts.disableRaceGuard)) {
        opts.onStaleDrop?.(seq);
        return [];
      }

      const text = await res.text();
      if (this.isStale(channel, seq, opts.disableRaceGuard)) {
        opts.onStaleDrop?.(seq);
        return [];
      }

      const parsedResult = tryParseJsonText(text);
      if (!res.ok) {
        const parsedErr = parsedResult.ok ? parsedResult.value : text;
        const message =
          parsedResult.ok &&
          parsedErr &&
          typeof parsedErr === "object" &&
          "error" in (parsedErr as Record<string, unknown>)
            ? String((parsedErr as Record<string, unknown>).error)
            : `A2UI surface request failed with status ${res.status}`;
        throw new WorkforceA2uiHttpError(message, res.status, parsedErr);
      }
      if (!parsedResult.ok) {
        throw new WorkforceA2uiHttpError(
          `A2UI surface response contained invalid JSON (status ${res.status})`,
          res.status,
          text,
        );
      }

      return parseJsonOrA2uiMessages(parsedResult.value);
    } catch (err) {
      if (
        !opts.signal?.aborted &&
        (this.isStale(channel, seq, opts.disableRaceGuard) ||
          (signal.aborted && isAbortError(err)))
      ) {
        opts.onStaleDrop?.(seq);
        return [];
      }
      throw err;
    } finally {
      cleanup();
    }
  }

  /**
   * Mode 1 `<50ms` Action Patch: Sends an A2UI v1.0 `action` (or `@a2ui/web_core` `ActionPayload`)
   * and returns the `[updateDataModel]` patch sequence.
   *
   * Runs mandatory NFKC `assertZeroPii` BEFORE touching the network.
   * Rapid slider/input actions automatically cancel older in-flight requests and drop stale responses.
   */
  async sendAction(
    action: A2uiWireActionMessage | ActionPayload | A2uiWireActionPayload,
    opts: SendActionOptions = {},
  ): Promise<A2uiWireMessage[]> {
    const wireMessage = toWireActionMessage(action);
    assertZeroPii(wireMessage, "sendAction");

    const channel =
      opts.concurrencyKey ?? `action:${wireMessage.action.surfaceId}:${wireMessage.action.name}`;
    const { seq, signal, cleanup } = this.beginChannelRequest(
      channel,
      opts.disableRaceGuard,
      opts.signal,
    );

    try {
      const res = await this.fetchImpl(this.resolveUrl(this.actionPath), {
        method: "POST",
        headers: this.buildHeaders(
          `${A2UI_WIRE_MIME_TYPE}, application/json`,
          "application/json",
        ),
        body: JSON.stringify(wireMessage),
        signal,
      });

      if (this.isStale(channel, seq, opts.disableRaceGuard)) {
        opts.onStaleDrop?.(seq);
        return [];
      }

      const text = await res.text();
      if (this.isStale(channel, seq, opts.disableRaceGuard)) {
        opts.onStaleDrop?.(seq);
        return [];
      }

      const parsedResult = tryParseJsonText(text);
      if (!res.ok) {
        const parsedErr = parsedResult.ok ? parsedResult.value : text;
        const message =
          parsedResult.ok &&
          parsedErr &&
          typeof parsedErr === "object" &&
          "error" in (parsedErr as Record<string, unknown>)
            ? String((parsedErr as Record<string, unknown>).error)
            : `A2UI action request failed with status ${res.status}`;
        throw new WorkforceA2uiHttpError(message, res.status, parsedErr);
      }
      if (!parsedResult.ok) {
        throw new WorkforceA2uiHttpError(
          `A2UI action response contained invalid JSON (status ${res.status})`,
          res.status,
          text,
        );
      }

      return parseJsonOrA2uiMessages(parsedResult.value);
    } catch (err) {
      if (
        !opts.signal?.aborted &&
        (this.isStale(channel, seq, opts.disableRaceGuard) ||
          (signal.aborted && isAbortError(err)))
      ) {
        opts.onStaleDrop?.(seq);
        return [];
      }
      throw err;
    } finally {
      cleanup();
    }
  }

  /**
   * Mode 2 Natural-Language SSE Stream: Sends an employer's natural-language question
   * after NFKC Zero-PII verification and streams A2UI v1.0 messages into `onMessages`.
   */
  async streamAgentPrompt(
    prompt: string,
    onMessages: (messages: A2uiWireMessage[]) => void,
    opts: StreamAgentPromptOptions = {},
  ): Promise<A2uiWireMessage[]> {
    assertZeroPii(
      { prompt, prefecture: opts.prefecture, context: opts.context },
      "streamAgentPrompt",
    );

    const channel = opts.concurrencyKey ?? "agent:stream";
    const { seq, signal, cleanup } = this.beginChannelRequest(
      channel,
      opts.disableRaceGuard,
      opts.signal,
    );

    const collected: A2uiWireMessage[] = [];

    try {
      const res = await this.fetchImpl(this.resolveUrl(this.agentPromptPath), {
        method: "POST",
        headers: this.buildHeaders(
          "text/event-stream, application/a2ui+json, application/json",
          "application/json",
        ),
        body: JSON.stringify({
          prompt,
          ...(opts.prefecture ? { prefecture: opts.prefecture } : {}),
          ...(opts.context ? { context: opts.context } : {}),
        }),
        signal,
      });

      if (this.isStale(channel, seq, opts.disableRaceGuard)) {
        opts.onStaleDrop?.(seq);
        return [];
      }

      if (!res.ok) {
        const errText = await res.text();
        let parsedErr: unknown = errText;
        try {
          parsedErr = errText ? JSON.parse(errText) : null;
        } catch {
          // keep text
        }
        const message =
          parsedErr &&
          typeof parsedErr === "object" &&
          "error" in (parsedErr as Record<string, unknown>)
            ? String((parsedErr as Record<string, unknown>).error)
            : `Agent A2UI stream failed with status ${res.status}`;
        throw new WorkforceA2uiHttpError(message, res.status, parsedErr);
      }

      const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
      if (!res.body || !contentType.includes("text/event-stream")) {
        const text = await res.text();
        if (this.isStale(channel, seq, opts.disableRaceGuard)) {
          opts.onStaleDrop?.(seq);
          return [];
        }
        const parsedResult = tryParseJsonText(text);
        if (!parsedResult.ok) {
          throw new WorkforceA2uiHttpError(
            `Agent A2UI response contained invalid JSON (status ${res.status})`,
            res.status,
            text,
          );
        }
        const batch = parseJsonOrA2uiMessages(parsedResult.value);
        if (batch.length > 0) {
          collected.push(...batch);
          onMessages(batch);
        }
        return collected;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (this.isStale(channel, seq, opts.disableRaceGuard)) {
          await reader.cancel().catch(() => undefined);
          opts.onStaleDrop?.(seq);
          return [];
        }
        if (done) {
          buffer += decoder.decode();
          break;
        }
        buffer += decoder.decode(value, { stream: true });
        const { events, remainder } = extractSseDataPayloads(buffer);
        buffer = remainder;
        for (const batch of events) {
          collected.push(...batch);
          onMessages(batch);
        }
      }

      if (buffer.trim().length > 0) {
        const { events } = extractSseDataPayloads(`${buffer}\n\n`);
        for (const batch of events) {
          collected.push(...batch);
          onMessages(batch);
        }
      }

      return collected;
    } catch (err) {
      if (
        !opts.signal?.aborted &&
        (this.isStale(channel, seq, opts.disableRaceGuard) ||
          (signal.aborted && isAbortError(err)))
      ) {
        opts.onStaleDrop?.(seq);
        return [];
      }
      throw err;
    } finally {
      cleanup();
    }
  }

  /**
   * Fetches the active server's A2UI v1.0 catalog JSON (`/a2ui/catalog`).
   */
  async fetchCatalog(): Promise<Record<string, unknown>> {
    const res = await this.fetchImpl(this.resolveUrl(this.catalogPath), {
      method: "GET",
      headers: this.buildHeaders("application/json"),
    });
    const text = await res.text();
    const parsedResult = tryParseJsonText(text);
    if (!res.ok) {
      throw new WorkforceA2uiHttpError(
        `A2UI catalog request failed with status ${res.status}`,
        res.status,
        parsedResult.ok ? parsedResult.value : text,
      );
    }
    if (!parsedResult.ok || !parsedResult.value || typeof parsedResult.value !== "object") {
      throw new WorkforceA2uiHttpError(
        `A2UI catalog response contained invalid JSON (status ${res.status})`,
        res.status,
        text,
      );
    }
    return parsedResult.value as Record<string, unknown>;
  }
}
