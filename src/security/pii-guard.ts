/**
 * PII パターン検出ユーティリティ。
 * PII pattern detection utility.
 * Utilitas deteksi pola PII.
 *
 * MCP tool の入力に PII が含まれていないことを検証する。
 */

export const PII_PATTERNS = {
  residenceCardNumber: /[A-Z]{2}\d{8}[A-Z]{2}/,
  passportNumber: /[A-Z]{2}\d{7}/,
  myNumber: /\d{12}/,
  phoneNumber: /0\d{1,4}-?\d{1,4}-?\d{4}/,
} as const;

/**
 * 文字列に PII パターンが含まれるか検出する。
 * Detects if a string contains PII patterns.
 * Mendeteksi apakah string berisi pola PII.
 */
export function containsPii(text: string): boolean {
  for (const pattern of Object.values(PII_PATTERNS)) {
    if (pattern.test(text)) {
      return true;
    }
  }
  return false;
}
