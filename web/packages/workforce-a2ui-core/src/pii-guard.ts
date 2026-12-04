/**
 * Client & BFF NFKC Zero-PII Airlock Guard.
 *
 * Enforces Unicode NFKC normalization (`text.normalize("NFKC")`) before checking
 * all 6 statutory PII patterns so full-width digits, Latin characters, and symbols
 * cannot bypass Layer-1 (browser/Web Component) or Layer-2 (Next.js BFF) checks.
 */

export const PII_PATTERNS = {
  residenceCardNumber: /(?<![A-Za-z0-9])[A-Za-z]{2}\d{8}[A-Za-z]{2}(?![A-Za-z0-9])/i,
  passportNumber: /(?<![A-Za-z0-9])[A-Za-z]{2}\d{7}(?![A-Za-z0-9])/i,
  indonesianNik: /(?<!\d)\d{16}(?!\d)/,
  myNumber:
    /(?<!\d)\d{4}[-\s\u2212\u2010-\u2014\u30FC]?\d{4}[-\s\u2212\u2010-\u2014\u30FC]?\d{4}(?!\d)/,
  phoneNumber:
    /(?<!\d)(?:\+81[-\s\u30FC]?\d{1,4}[-\s\u30FC]?\d{1,4}[-\s\u30FC]?\d{4}|(?!000\d{7}(?!\d))0\d{1,4}[-\s\u30FC]?\d{1,4}[-\s\u30FC]?\d{4})(?!\d)/,
  emailAddress: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/,
} as const;

export type PiiPatternName = keyof typeof PII_PATTERNS;

export interface PiiDetectionResult {
  detected: boolean;
  pattern?: PiiPatternName;
  reason?: string;
}

export class ZeroPiiViolationError extends Error {
  readonly code = "PII_DETECTED" as const;
  readonly reason: string;
  readonly pattern?: PiiPatternName;

  constructor(reason: string, pattern?: PiiPatternName) {
    super(`PII detected in input: ${reason}`);
    this.name = "ZeroPiiViolationError";
    this.reason = reason;
    this.pattern = pattern;
  }
}

/**
 * Detects PII patterns in a string after Unicode NFKC normalization.
 */
export function detectPiiInText(text: string): PiiDetectionResult {
  const normalized = text.normalize("NFKC");
  for (const [name, pattern] of Object.entries(PII_PATTERNS) as [PiiPatternName, RegExp][]) {
    if (pattern.test(normalized)) {
      return {
        detected: true,
        pattern: name,
        reason: `PII pattern detected (${name})`,
      };
    }
  }
  return { detected: false };
}

/**
 * Boolean shorthand for `detectPiiInText(text).detected`.
 */
export function containsPii(text: string): boolean {
  return detectPiiInText(text).detected;
}

/**
 * Recursively scans any value (strings, arrays, plain/nested objects) for PII.
 * Safe against circular references via `WeakSet`.
 */
export function containsPiiInValue(
  val: unknown,
  visited: WeakSet<object> = new WeakSet(),
): PiiDetectionResult {
  if (typeof val === "string") {
    return detectPiiInText(val);
  }
  if (val === null || typeof val !== "object") {
    return { detected: false };
  }
  if (visited.has(val)) {
    return { detected: false };
  }
  visited.add(val);

  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i++) {
      const res = containsPiiInValue(val[i], visited);
      if (res.detected) {
        return {
          detected: true,
          pattern: res.pattern,
          reason: `${res.reason} at [${i}]`,
        };
      }
    }
    return { detected: false };
  }

  for (const [key, entry] of Object.entries(val as Record<string, unknown>)) {
    const keyRes = detectPiiInText(key);
    if (keyRes.detected) {
      return {
        detected: true,
        pattern: keyRes.pattern,
        reason: `${keyRes.reason} in key "${key}"`,
      };
    }
    const res = containsPiiInValue(entry, visited);
    if (res.detected) {
      return {
        detected: true,
        pattern: res.pattern,
        reason: `${res.reason} at "${key}"`,
      };
    }
  }
  return { detected: false };
}

/**
 * Throws `ZeroPiiViolationError` if `value` contains any PII pattern.
 * Used as a mandatory pre-flight guard before every client/BFF A2UI network call.
 */
export function assertZeroPii(value: unknown, contextLabel?: string): void {
  const check = containsPiiInValue(value);
  if (check.detected) {
    const baseReason = check.reason ?? "PII pattern detected";
    const fullReason = contextLabel ? `${baseReason} (${contextLabel})` : baseReason;
    throw new ZeroPiiViolationError(fullReason, check.pattern);
  }
}
