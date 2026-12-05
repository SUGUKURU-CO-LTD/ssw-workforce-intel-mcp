/**
 * Japanese NTA 13-Digit Corporate Number Validator & Lookup (`src/lib/phase3/corporate-number.ts`).
 *
 * Implements the official National Tax Agency (国税庁) check-digit specification:
 *   Let d_1 be the rightmost digit and d_12 be the 12th digit from the right.
 *   checkDigit = 9 - (sum_{i=1..12} (d_i * (i % 2 === 1 ? 1 : 2)) % 9)
 *   The leftmost digit d_13 MUST equal checkDigit (always in 1..9).
 *
 * Lookup strategy:
 * 1. Validate format & check digit locally after NFKC normalization and hyphen/space stripping.
 * 2. If `PUBLIC_MCP_JP_GATEWAY_URL` is configured, query it with a 2-second timeout.
 * 3. Fall back cleanly to the seeded agricultural corporations registry (all using
 *    mathematically valid 13-digit NTA check-digit corporate numbers).
 */

export interface CorporateNumberValidationResult {
  valid: boolean;
  normalized: string;
  expectedCheckDigit?: number;
  actualCheckDigit?: number;
  error?: string;
}

export interface SeededAgriculturalCorporation {
  corporateNumber: string;
  companyName: string;
  nameKana: string;
  representative: string;
  address: string;
  prefecture: string;
  municipality: string;
  cropTypes: string[];
}

export type CorporateLookupSource =
  | "jp_gateway"
  | "seeded_registry"
  | "check_digit_only";

export interface CorporateNumberLookupResult {
  valid: boolean;
  found: boolean;
  corporateNumber: string;
  companyName: string | null;
  nameKana: string | null;
  representative: string | null;
  address: string | null;
  prefecture: string | null;
  municipality: string | null;
  source?: CorporateLookupSource;
  error?: string;
}

/**
 * Computes the official NTA check digit (leftmost digit d_13) for a 12-digit body.
 * Throws if `body12` is not exactly 12 ASCII digits.
 */
export function computeCorporateNumberCheckDigit(body12: string): number {
  if (!/^\d{12}$/.test(body12)) {
    throw new Error("Expected exactly 12 ASCII digits for corporate number body.");
  }
  let weightedSum = 0;
  // i = 1..12 from rightmost digit (index 11) to leftmost body digit (index 0)
  for (let i = 1; i <= 12; i++) {
    const digit = Number(body12[12 - i]);
    const weight = i % 2 === 1 ? 1 : 2;
    weightedSum += digit * weight;
  }
  return 9 - (weightedSum % 9);
}

/**
 * Strips hyphens, full-width hyphens/spaces, normalizes via NFKC, enforces 13 digits,
 * and verifies the official Japanese NTA check digit.
 */
export function validateCorporateNumber(raw: string): CorporateNumberValidationResult {
  if (typeof raw !== "string") {
    return {
      valid: false,
      normalized: "",
      error: "法人番号は文字列で入力してください。",
    };
  }

  const normalized = raw
    .normalize("NFKC")
    .replace(/[\s\-‐‑‒–—―ー−]+/g, "")
    .trim();

  if (!/^\d{13}$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: "法人番号はハイフンを除き13桁の半角数字で入力してください。",
    };
  }

  const actualCheckDigit = Number(normalized[0]);
  const body12 = normalized.slice(1);
  const expectedCheckDigit = computeCorporateNumberCheckDigit(body12);

  if (actualCheckDigit !== expectedCheckDigit) {
    return {
      valid: false,
      normalized,
      expectedCheckDigit,
      actualCheckDigit,
      error: `法人番号のチェックデジット（検査用数字）が不正です（先頭桁は ${expectedCheckDigit} である必要があります）。`,
    };
  }

  return {
    valid: true,
    normalized,
    expectedCheckDigit,
    actualCheckDigit,
  };
}

/**
 * Deterministic seeded agricultural corporations with mathematically valid
 * 13-digit NTA corporate numbers (every check digit satisfies the NTA formula).
 */
export const SEEDED_AGRICULTURAL_CORPORATIONS: readonly SeededAgriculturalCorporation[] = [
  {
    corporateNumber: "5330001012345",
    companyName: "株式会社くまもとグリーンファーム",
    nameKana: "カブシキガイシャクマモトグリーンファーム",
    representative: "肥後 健一",
    address: "熊本県八代市鏡町上鏡123-4",
    prefecture: "熊本県",
    municipality: "八代市",
    cropTypes: ["施設園芸", "トマト"],
  },
  {
    corporateNumber: "9350001024681",
    companyName: "みやざきサンシャイン農園株式会社",
    nameKana: "ミヤザキサンシャインノウエンカブシキガイシャ",
    representative: "日向 陽子",
    address: "宮崎県西都市大字妻456-7",
    prefecture: "宮崎県",
    municipality: "西都市",
    cropTypes: ["ピーマン", "露地野菜"],
  },
  {
    corporateNumber: "5050001031415",
    companyName: "株式会社いばらきアグリリレー",
    nameKana: "カブシキガイシャイバラキアグリリレー",
    representative: "常陸 誠",
    address: "茨城県鉾田市塔ケ崎789-2",
    prefecture: "茨城県",
    municipality: "鉾田市",
    cropTypes: ["レタス", "さつまいも", "露地野菜"],
  },
  {
    corporateNumber: "9100001045678",
    companyName: "農事組合法人ながの高原ベジタブル",
    nameKana: "ノウジクミアイホウジンナガノコウゲンベジタブル",
    representative: "信州 達也",
    address: "長野県南佐久郡川上村大字大深山210-1",
    prefecture: "長野県",
    municipality: "川上村",
    cropTypes: ["高原野菜", "レタス", "キャベツ"],
  },
  {
    corporateNumber: "4340001054321",
    companyName: "株式会社かごしまスイートファーム",
    nameKana: "カブシキガイシャカゴシマスイートファーム",
    representative: "薩摩 裕子",
    address: "鹿児島県鹿屋市串良町上小原301-8",
    prefecture: "鹿児島県",
    municipality: "鹿屋市",
    cropTypes: ["さつまいも", "畜産"],
  },
] as const;

const SEEDED_CORP_MAP = new Map<string, SeededAgriculturalCorporation>(
  SEEDED_AGRICULTURAL_CORPORATIONS.map((corp) => [corp.corporateNumber, corp]),
);

function parseValidatedGatewayUrl(rawGateway: string): string | null {
  if (!rawGateway) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawGateway);
  } catch {
    return null;
  }

  const isProd = process.env.NODE_ENV === "production";
  if (isProd) {
    if (parsed.protocol !== "https:") return null;
  } else if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return null;
  }

  if (parsed.username || parsed.password) {
    return null;
  }

  return parsed.toString().replace(/\/+$/, "");
}

async function tryGatewayCorporateLookup(
  corporateNumber: string,
  timeoutMs = 2000,
): Promise<CorporateNumberLookupResult | null> {
  const rawGateway = (process.env.PUBLIC_MCP_JP_GATEWAY_URL ?? "").trim();
  const baseUrl = parseValidatedGatewayUrl(rawGateway);
  if (!baseUrl) {
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("gateway_timeout"), timeoutMs);

  try {
    const res = await fetch(
      `${baseUrl}/corporate-number/${encodeURIComponent(corporateNumber)}`,
      {
        method: "GET",
        headers: { Accept: "application/json" },
        redirect: "error",
        signal: controller.signal,
      },
    );
    if (!res.ok) {
      return null;
    }
    const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
    if (!contentType.includes("json")) {
      return null;
    }
    const json = (await res.json()) as Record<string, unknown>;
    const companyName =
      typeof json.companyName === "string"
        ? json.companyName
        : typeof json.name === "string"
          ? json.name
          : null;
    const address = typeof json.address === "string" ? json.address : null;
    if (!companyName) {
      return null;
    }
    return {
      valid: true,
      found: true,
      corporateNumber,
      companyName,
      nameKana: typeof json.nameKana === "string" ? json.nameKana : null,
      representative:
        typeof json.representative === "string" ? json.representative : null,
      address,
      prefecture: typeof json.prefecture === "string" ? json.prefecture : null,
      municipality:
        typeof json.municipality === "string" ? json.municipality : null,
      source: "jp_gateway",
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Validates the 13-digit NTA check digit, optionally queries `PUBLIC_MCP_JP_GATEWAY_URL`
 * (2s timeout), and falls back to the seeded agricultural corporations registry.
 */
export async function lookupCorporateNumber(
  raw: string,
): Promise<CorporateNumberLookupResult> {
  const validation = validateCorporateNumber(raw);
  if (!validation.valid) {
    return {
      valid: false,
      found: false,
      corporateNumber: validation.normalized,
      companyName: null,
      nameKana: null,
      representative: null,
      address: null,
      prefecture: null,
      municipality: null,
      error: validation.error,
    };
  }

  const gatewayHit = await tryGatewayCorporateLookup(validation.normalized, 2000);
  if (gatewayHit) {
    return gatewayHit;
  }

  const seeded = SEEDED_CORP_MAP.get(validation.normalized);
  if (seeded) {
    return {
      valid: true,
      found: true,
      corporateNumber: seeded.corporateNumber,
      companyName: seeded.companyName,
      nameKana: seeded.nameKana,
      representative: seeded.representative,
      address: seeded.address,
      prefecture: seeded.prefecture,
      municipality: seeded.municipality,
      source: "seeded_registry",
    };
  }

  return {
    valid: true,
    found: false,
    corporateNumber: validation.normalized,
    companyName: null,
    nameKana: null,
    representative: null,
    address: null,
    prefecture: null,
    municipality: null,
    source: "check_digit_only",
  };
}
