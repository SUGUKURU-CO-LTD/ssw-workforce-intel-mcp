/**
 * Deterministic Japanese Agricultural Employer Intent Router (`Mode 2`).
 *
 * Parses natural-language employer queries (e.g.
 * `"宮崎で冬ピーマン4名を3月から確保できる？補助金と単価も知りたい"`)
 * into 1..3 parallel MCP `/a2ui/surface` calls with strict Zod-validated arguments.
 *
 * CRITICAL GUARANTEE:
 * Every statutory figure, `minWageViolation` flag, `roshiKyoteiNotice`,
 * `disclosedMarginRate`, `kyugyoTeateMonthlyYen`, and `FY2026_SUBSIDY_DISCLAIMER`
 * is emitted 100% from the MCP server's A2UI DataModel — ZERO LLM statutory hallucination!
 */

import {
  ALL_47_PREFECTURES,
  getTodayJstIso,
  WORKFORCE_EXPERIENCE_PRESETS,
  type WorkforcePresetToolName,
} from "@sugukuru/workforce-a2ui-core";

export interface PlannedSurfaceInvocation {
  toolName: WorkforcePresetToolName;
  surfaceId: string;
  arguments: Record<string, unknown>;
  intentReason: string;
}

export interface ParsedEmployerIntent {
  normalizedPrompt: string;
  prefecture: string;
  cropTypes: string[];
  headcount: number;
  hourlyRateYen: number | null;
  targetStartDate: string | null;
  invocations: PlannedSurfaceInvocation[];
}

const CROP_KEYWORDS = [
  "ピーマン",
  "ミニトマト",
  "トマト",
  "いちご",
  "レタス",
  "キャベツ",
  "白菜",
  "さつまいも",
  "きゅうり",
  "なす",
  "メロン",
  "スイカ",
  "ねぎ",
  "たまねぎ",
  "アスパラガス",
  "ほうれん草",
  "ブロッコリー",
  "高原野菜",
  "露地野菜",
  "施設園芸",
  "ハウス",
  "果樹",
  "みかん",
  "かんきつ",
  "りんご",
  "ぶどう",
  "梨",
  "桃",
  "酪農",
  "養鶏",
  "養豚",
  "畜産",
  "稲作",
  "茶",
] as const;

function detectPrefecture(normalized: string, fallbackPrefecture?: string): string {
  // Match full name first (e.g. 宮崎県, 北海道, 東京都), then stem (宮崎, 熊本, 茨城, 東京, 大阪, 京都)
  for (const fullPref of ALL_47_PREFECTURES) {
    if (normalized.includes(fullPref)) {
      return fullPref;
    }
  }
  for (const fullPref of ALL_47_PREFECTURES) {
    if (fullPref === "北海道") continue;
    const stem = fullPref.replace(/[都府県]$/, "");
    if (stem.length >= 2 && normalized.includes(stem)) {
      return fullPref;
    }
  }
  if (fallbackPrefecture && ALL_47_PREFECTURES.includes(fallbackPrefecture)) {
    return fallbackPrefecture;
  }
  return "熊本県";
}

function detectCrops(normalized: string): string[] {
  const matched: string[] = [];
  for (const kw of CROP_KEYWORDS) {
    if (normalized.includes(kw) && !matched.includes(kw)) {
      matched.push(kw);
    }
  }
  if (matched.length === 0) {
    if (normalized.includes("冬") || normalized.includes("ビニール")) {
      matched.push("施設園芸");
    } else if (normalized.includes("夏") || normalized.includes("高冷地")) {
      matched.push("高原野菜");
    } else {
      matched.push("施設園芸", "露地野菜");
    }
  }
  return matched.slice(0, 4);
}

function detectHeadcount(normalized: string, fallbackHeadcount = 4): number {
  const match = normalized.match(/(\d{1,3})\s*(?:名|人)/);
  if (match && match[1]) {
    const parsed = Number.parseInt(match[1], 10);
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 200) {
      return parsed;
    }
  }
  return fallbackHeadcount;
}

function detectHourlyWage(normalized: string): number | null {
  // Match explicit 時給 1200 or 1,200円 (excluding 万円 / 千円)
  const explicitMatch = normalized.match(/時給\s*([0-9,]{3,5})\s*円?/);
  if (explicitMatch && explicitMatch[1]) {
    const val = Number.parseInt(explicitMatch[1].replace(/,/g, ""), 10);
    if (val >= 700 && val <= 4000) return val;
  }

  const yenMatches = normalized.matchAll(/([0-9,]{3,5})\s*円(?!\s*\/?\s*月)/g);
  for (const m of yenMatches) {
    const idx = m.index ?? 0;
    const preceding = normalized.slice(Math.max(0, idx - 2), idx);
    if (preceding.includes("万") || preceding.includes("千")) continue;
    const raw = m[1];
    if (!raw) continue;
    const val = Number.parseInt(raw.replace(/,/g, ""), 10);
    if (val >= 750 && val <= 3500) {
      return val;
    }
  }
  return null;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function nextOccurrenceMonthIso(targetMonth: number, referenceIso: string): string {
  const refYear = Number.parseInt(referenceIso.slice(0, 4), 10) || 2026;
  const refMonth = Number.parseInt(referenceIso.slice(5, 7), 10) || 12;
  const year = targetMonth <= refMonth ? refYear + 1 : refYear;
  return `${year}-${String(targetMonth).padStart(2, "0")}-01`;
}

function detectTargetStartDate(
  normalized: string,
  referenceIso: string = getTodayJstIso(),
): string | null {
  const isoMatch = normalized.match(/(202\d)-(\d{1,2})-(\d{1,2})/);
  if (isoMatch && isoMatch[1] && isoMatch[2] && isoMatch[3]) {
    const y = Number.parseInt(isoMatch[1], 10);
    const m = Number.parseInt(isoMatch[2], 10);
    const d = Number.parseInt(isoMatch[3], 10);
    if (isValidCalendarDate(y, m, d)) {
      return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    }
  }

  const ymMatch = normalized.match(/(202\d)年\s*(\d{1,2})月/);
  if (ymMatch && ymMatch[1] && ymMatch[2]) {
    const y = Number.parseInt(ymMatch[1], 10);
    const m = Number.parseInt(ymMatch[2], 10);
    if (isValidCalendarDate(y, m, 1)) {
      return `${y}-${String(m).padStart(2, "0")}-01`;
    }
  }

  // Avoid matching "12ヶ月" / "6か月" duration expressions as calendar months
  const cleanedForMonth = normalized.replace(/\d{1,2}\s*(?:ヶ月|か月|カ月|ヵ月|ケ月)/g, " ");
  const monthMatch = cleanedForMonth.match(/(\d{1,2})\s*月(?:から|頃|開始|初旬|中旬|下旬|受入|稼働|収穫|定植)?/);
  if (monthMatch && monthMatch[1]) {
    const targetMonth = Number.parseInt(monthMatch[1], 10);
    if (targetMonth >= 1 && targetMonth <= 12) {
      return nextOccurrenceMonthIso(targetMonth, referenceIso);
    }
  }

  if (normalized.includes("来春") || normalized.includes("春")) {
    return nextOccurrenceMonthIso(4, referenceIso);
  }
  if (normalized.includes("夏")) {
    return nextOccurrenceMonthIso(7, referenceIso);
  }
  if (normalized.includes("秋")) {
    return nextOccurrenceMonthIso(10, referenceIso);
  }
  if (normalized.includes("冬")) {
    return nextOccurrenceMonthIso(11, referenceIso);
  }
  return null;
}

export function routeEmployerPromptToSurfaces(
  rawPrompt: string,
  context?: Record<string, unknown>,
  referenceDateIso?: string,
): ParsedEmployerIntent {
  const effectiveCurrentDate =
    typeof referenceDateIso === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(referenceDateIso) &&
    isValidCalendarDate(
      Number.parseInt(referenceDateIso.slice(0, 4), 10),
      Number.parseInt(referenceDateIso.slice(5, 7), 10),
      Number.parseInt(referenceDateIso.slice(8, 10), 10),
    )
      ? referenceDateIso
      : getTodayJstIso();

  const normalizedPrompt = rawPrompt.normalize("NFKC").trim();
  const ctxPref = typeof context?.prefecture === "string" ? context.prefecture : undefined;
  const ctxHourly =
    typeof context?.hourlyRateYen === "number" && Number.isFinite(context.hourlyRateYen)
      ? context.hourlyRateYen
      : undefined;

  const prefecture = detectPrefecture(normalizedPrompt, ctxPref);
  const cropTypes = detectCrops(normalizedPrompt);
  const headcount = detectHeadcount(normalizedPrompt, 4);
  const detectedHourly = detectHourlyWage(normalizedPrompt);
  const hourlyRateYen = detectedHourly ?? ctxHourly ?? 1200;
  const targetStartDate = detectTargetStartDate(normalizedPrompt, effectiveCurrentDate);

  const wantsLeadtime =
    /確保|間に合|いつから|スケジュール|リードタイム|入国|転籍|募集|逆算|開始|月から|月頃/.test(
      normalizedPrompt,
    ) || targetStartDate !== null;

  const wantsSubsidy = /補助金|助成金|支援金|雇用就農|キャリアアップ|支援制度/.test(
    normalizedPrompt,
  );

  const wantsRelay = /リレー|季節|閑散期|端境期|待機|休業手当削減|産地間/.test(normalizedPrompt);

  const wantsGapMap = /人手不足|マップ|空白地域|全国|ランキング|県比較|センサス/.test(
    normalizedPrompt,
  );

  const wantsPricing =
    /単価|時給|コスト|費用|見積|料金|マージン|最賃|最低賃金|ROI|収支|採算/.test(
      normalizedPrompt,
    ) || detectedHourly !== null;

  const invocations: PlannedSurfaceInvocation[] = [];

  if (wantsLeadtime) {
    invocations.push({
      toolName: "intel_plan_recruitment_leadtime",
      surfaceId: "agent-leadtime-surface",
      intentReason: "収穫・稼働希望時期からの3トラック逆算リードタイム判定",
      arguments: {
        targetStartDate: targetStartDate ?? nextOccurrenceMonthIso(5, effectiveCurrentDate),
        currentDate: effectiveCurrentDate,
        prefecture,
        requestedCount: headcount,
        track: "all",
        entryJapaneseLevel: "N4_JFT_passed",
        asatPassed: true,
      },
    });
  }

  if (wantsPricing) {
    invocations.push({
      toolName: "intel_simulate_dispatch_unit_economics",
      surfaceId: "agent-economics-surface",
      intentReason: "派遣単価 B*・法定マージン率・FY2026最低賃金・農家ROI試算",
      arguments: {
        ...WORKFORCE_EXPERIENCE_PRESETS.pricing_roi.defaultArguments,
        prefecture,
        cropTypes,
        hourlyRateYen,
      },
    });
  }

  if (wantsRelay) {
    invocations.push({
      toolName: "intel_optimize_dispatch_relay",
      surfaceId: "agent-relay-surface",
      intentReason: "12か月産地間季節リレー派遣＆休業手当削減シミュレーション",
      arguments: {
        ...WORKFORCE_EXPERIENCE_PRESETS.seasonal_relay.defaultArguments,
        standbyHeadcount: headcount,
        avgHourlyRateYen: hourlyRateYen,
      },
    });
  }

  if (wantsSubsidy) {
    invocations.push({
      toolName: "intel_find_subsidies_for_employer",
      surfaceId: "agent-subsidy-surface",
      intentReason: "令和8年度（FY2026）農水省・厚労省 補助金・助成金照会（社労士法注記付）",
      arguments: {
        prefecture,
        industry: "農業",
        includeClosedSubsidies: false,
      },
    });
  }

  if (wantsGapMap) {
    invocations.push({
      toolName: "intel_find_underserved_regions",
      surfaceId: "agent-gap-map-surface",
      intentReason: "47都道府県 農業人手不足・空白地域クロス分析",
      arguments: {
        industry: "農業",
      },
    });
  }

  // Default fallback if prompt is open-ended without specific keywords: run Unit Economics + Leadtime
  if (invocations.length === 0) {
    invocations.push({
      toolName: "intel_simulate_dispatch_unit_economics",
      surfaceId: "agent-economics-surface",
      intentReason: "標準派遣単価・農家ROI・FY2026最低賃金試算",
      arguments: {
        ...WORKFORCE_EXPERIENCE_PRESETS.pricing_roi.defaultArguments,
        prefecture,
        cropTypes,
        hourlyRateYen,
      },
    });
  }

  // Cap at 3 simultaneous surfaces per prompt so UI remains crisp and fast
  return {
    normalizedPrompt,
    prefecture,
    cropTypes,
    headcount,
    hourlyRateYen: detectedHourly,
    targetStartDate,
    invocations: invocations.slice(0, 3),
  };
}
