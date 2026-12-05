/**
 * Phase 4 Internal Ops RBAC Authentication & Security Helpers (`src/lib/phase4/ops-auth.ts`).
 *
 * Security controls inherited from the Hardening Sprint:
 * - Constant-time Bearer token comparison via SHA-256 + `crypto.timingSafeEqual`
 *   whenever `INTERNAL_OPS_TOKEN` is configured.
 * - Explicit demo-mode kill switch (`ENABLE_PHASE4_DEMO_OPS=false` -> `401`).
 * - Role-based write enforcement (`readonly_viewer` -> `403` on mutations).
 * - Rightmost trusted XFF proxy hop extraction (`extractClientIp` from `../rate-limiter`)
 *   + bounded per-IP rate limiting (`checkRouteRateLimit`).
 * - Strict `Cache-Control: no-store, private` + `X-Content-Type-Options: nosniff` headers.
 */

import { createHash, timingSafeEqual } from "node:crypto";
import { checkRouteRateLimit, extractClientIp } from "../rate-limiter";
import { type OpsRole, OpsRoleSchema } from "./types";

export const OPS_NO_STORE_HEADERS = {
  "Cache-Control": "no-store, private",
  "X-Content-Type-Options": "nosniff",
} as const;

export class OpsUnauthorizedError extends Error {
  readonly code = "OPS_UNAUTHORIZED" as const;
  readonly httpStatus = 401 as const;

  constructor(message = "内部運用コンソールへの認証が必要です。") {
    super(message);
    this.name = "OpsUnauthorizedError";
  }
}

export class OpsForbiddenError extends Error {
  readonly code = "OPS_FORBIDDEN" as const;
  readonly httpStatus = 403 as const;

  constructor(message = "現在のロールではこの操作を実行できません。") {
    super(message);
    this.name = "OpsForbiddenError";
  }
}

export class OpsRateLimitError extends Error {
  readonly code = "OPS_RATE_LIMITED" as const;
  readonly httpStatus = 429 as const;
  readonly retryAfterSec: number;

  constructor(retryAfterSec: number) {
    super("リクエスト頻度の上限に達しました。しばらくしてから再試行してください。");
    this.name = "OpsRateLimitError";
    this.retryAfterSec = retryAfterSec;
  }
}

export interface OpsSessionContext {
  operatorRole: OpsRole;
  authMode: "bearer_token" | "demo_header";
  clientIp: string;
}

export interface AuthorizeOpsOptions {
  /** Override rate limit key for distinct routes (default `"phase4-ops"`). */
  rateLimitKey?: string;
  /** Maximum requests per 60s window per trusted IP (default `120`). */
  maxTokensPerMinute?: number;
}

function sha256Digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

function constantTimeTokenMatch(provided: string, expected: string): boolean {
  const providedHash = sha256Digest(provided);
  const expectedHash = sha256Digest(expected);
  return timingSafeEqual(providedHash, expectedHash);
}

function parseRequestedRole(request: Request): OpsRole {
  const rawRole = request.headers.get("x-ops-role")?.trim();
  if (!rawRole) {
    return "ops_admin";
  }
  const parsed = OpsRoleSchema.safeParse(rawRole);
  if (!parsed.success) {
    throw new OpsForbiddenError(
      `不正な運用ロールヘッダー (x-ops-role) が指定されました: ${rawRole}`,
    );
  }
  return parsed.data;
}

/**
 * Authorizes an incoming Phase 4 internal ops HTTP request.
 *
 * - Enforces bounded per-IP rate limiting using rightmost trusted XFF hop (`extractClientIp`).
 * - When `INTERNAL_OPS_TOKEN` is set, verifies `Authorization: Bearer <token>` with SHA-256 + `timingSafeEqual` (`401`).
 * - When unset (local/demo mode), checks `ENABLE_PHASE4_DEMO_OPS !== "false"` (`401` if disabled)
 *   and validates `x-ops-role` (defaulting to `"ops_admin"`).
 * - When `requiredWrite === true` and resolved role is `"readonly_viewer"`, throws `OpsForbiddenError` (`403`).
 */
export function authorizeInternalOpsRequest(
  request: Request,
  requiredWrite = false,
  options?: AuthorizeOpsOptions,
): OpsSessionContext {
  const clientIp = extractClientIp(request);
  const rateDecision = checkRouteRateLimit(options?.rateLimitKey ?? "phase4-ops", clientIp, {
    maxTokens: options?.maxTokensPerMinute ?? 120,
    windowMs: 60_000,
  });

  if (!rateDecision.allowed) {
    throw new OpsRateLimitError(rateDecision.retryAfterSec);
  }

  const configuredToken = (process.env.INTERNAL_OPS_TOKEN ?? "").trim();
  let authMode: "bearer_token" | "demo_header";

  if (configuredToken.length > 0) {
    const authHeader = request.headers.get("authorization")?.trim() ?? "";
    const match = /^Bearer\s+(.+)$/i.exec(authHeader);
    const providedToken = match?.[1]?.trim() ?? "";

    if (!providedToken || !constantTimeTokenMatch(providedToken, configuredToken)) {
      throw new OpsUnauthorizedError(
        "無効または未指定の内部運用Bearerトークンです（401 Unauthorized）。",
      );
    }
    authMode = "bearer_token";
  } else {
    const demoEnabled =
      (process.env.ENABLE_PHASE4_DEMO_OPS ?? "true").trim().toLowerCase() !== "false";
    if (!demoEnabled) {
      throw new OpsUnauthorizedError(
        "デモ運用モードは無効化されています。INTERNAL_OPS_TOKEN を設定して認証してください。",
      );
    }
    authMode = "demo_header";
  }

  const operatorRole = parseRequestedRole(request);

  if (requiredWrite && operatorRole === "readonly_viewer") {
    throw new OpsForbiddenError(
      "readonly_viewer ロールは閲覧専用のため、データ更新・配属変更・ビザ進捗更新を実行できません（403 Forbidden）。",
    );
  }

  return {
    operatorRole,
    authMode,
    clientIp,
  };
}
