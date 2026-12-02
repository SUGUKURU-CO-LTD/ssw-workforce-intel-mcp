/**
 * PII パターン検出ユーティリティ。
 * PII pattern detection utility.
 * Utilitas deteksi pola PII.
 *
 * MCP tool の入力に PII が含まれていないことを検証する。
 */

export const PII_PATTERNS = {
  residenceCardNumber: /(?<![A-Za-z0-9])[A-Za-z]{2}\d{8}[A-Za-z]{2}(?![A-Za-z0-9])/i,
  passportNumber: /(?<![A-Za-z0-9])[A-Za-z]{2}\d{7}(?![A-Za-z0-9])/i,
  indonesianNik: /(?<!\d)\d{16}(?!\d)/,
  myNumber: /(?<!\d)\d{4}[-\s\u2212\u2010-\u2014]?\d{4}[-\s\u2212\u2010-\u2014]?\d{4}(?!\d)/,
  phoneNumber:
    /(?<!\d)(?:\+81[-\s]?\d{1,4}[-\s]?\d{1,4}[-\s]?\d{4}|(?!000\d{7}(?!\d))0\d{1,4}[-\s]?\d{1,4}[-\s]?\d{4})(?!\d)/,
  emailAddress: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/,
} as const;

export type PiiPatternName = keyof typeof PII_PATTERNS;

/**
 * 文字列から PII パターンを検出し、理由を返す（NFKC 正規化済み）。
 * Detect PII patterns in a string (after NFKC normalization) and return reason.
 */
export function detectPiiInText(text: string): { detected: boolean; reason?: string } {
  const normalized = text.normalize("NFKC");
  for (const [name, pattern] of Object.entries(PII_PATTERNS) as [PiiPatternName, RegExp][]) {
    if (pattern.test(normalized)) {
      return { detected: true, reason: `PII pattern detected (${name})` };
    }
  }
  return { detected: false };
}

/**
 * 文字列に PII パターンが含まれるか検出する。
 * Detects if a string contains PII patterns.
 * Mendeteksi apakah string berisi pola PII.
 */
export function containsPii(text: string): boolean {
  return detectPiiInText(text).detected;
}

/**
 * 任意のツール入力値（文字列・配列・ネストされたオブジェクト）を再帰的に走査し、PII を検出する。
 * Recursively scans any tool input value (string, array, nested object) for PII.
 */
export function containsPiiInValue(
  val: unknown,
  visited: WeakSet<object> = new WeakSet(),
): { detected: boolean; reason?: string } {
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
        return { detected: true, reason: `${res.reason} at [${i}]` };
      }
    }
    return { detected: false };
  }

  for (const [key, entry] of Object.entries(val as Record<string, unknown>)) {
    const res = containsPiiInValue(entry, visited);
    if (res.detected) {
      return { detected: true, reason: `${res.reason} at "${key}"` };
    }
  }
  return { detected: false };
}
