import type {
  BranchCandidateRow,
  ComparePrefecturesInput,
  ComparePrefecturesOutput,
  FindBranchCandidatesInput,
  FindBranchCandidatesOutput,
  FindUnderservedRegionsInput,
  FindUnderservedRegionsOutput,
  GetCompetitionDensityInput,
  GetCompetitionDensityOutput,
  GetIndustryGrowthInput,
  GetIndustryGrowthOutput,
  GetQuotaStatusInput,
  GetQuotaStatusOutput,
  GetSswStatsInput,
  GetSswStatsOutput,
  GetWageByIndustryInput,
  GetWageByIndustryOutput,
  GetWageByIndustryTenureInput,
  GetWageByIndustryTenureOutput,
  GetWageByVisaStatusInput,
  GetWageByVisaStatusOutput,
  QuotaStatusRow,
  RecommendTargetRegionsInput,
  RecommendTargetRegionsOutput,
  VisaStatusCategory,
  WageByVisaStatusRow,
} from "../types/intel.js";
import { freshnessTracker } from "../freshness-tracker.js";
import type { CacheStore } from "./cache.js";
import { calculateGap } from "./cross-analyzer.js";
import type { DataFetcher, SupportOrgStats } from "./data-fetcher.js";
import type { IntelDataFetchers, SupportOrgRegistryFetcher } from "./dataset-fetcher.js";
import { SSW_INDUSTRIES, SSW_QUOTA_PERIOD } from "./industries.js";
import { getPrefecturePopulation } from "./prefectures.js";
import type { WageInsightsFetcher } from "./wage-insights-fetcher.js";

/**
 * Intel エンジンの設定。
 * Configuration for the Intel engine.
 * Konfigurasi untuk mesin Intel.
 */
export interface IntelEngineConfig {
  dataFetcher: DataFetcher;
  cache: CacheStore;
  cacheTtlMs?: number | undefined;
  /** v2 Fetcher 群（試験・在留者・求人・賃金・生産高・支援機関）。
   *  v2 fetcher collection (exam/resident/job-opening/wage/production/support-org).
   *  Koleksi fetcher v2 (ujian/penduduk/lowongan/upah/produksi/org-pendukung). */
  dataFetchers?: IntelDataFetchers | undefined;
  /** 賃金インサイト Fetcher（在留資格別×年次／産業別／業界×勤続年数別）。
   *  Wage-insights fetcher (visa-status × year / industry / industry × tenure).
   *  Fetcher wawasan upah (status visa × tahun / industri / industri × masa kerja). */
  wageInsightsFetcher?: WageInsightsFetcher | undefined;
  /** 登録支援機関 Fetcher（v2 Fetcher 群が無い CSV モードでも実 registry を使う）。
   *  Support-org registry fetcher (uses real registry even in CSV mode without v2 fetchers).
   *  Fetcher registry org pendukung (menggunakan registry nyata bahkan dalam mode CSV tanpa fetcher v2). */
  supportOrgRegistryFetcher?: SupportOrgRegistryFetcher | undefined;
}

const DEFAULT_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24h

/**
 * 全 Intel ツール共通のエンジン。DataFetcher と CacheStore をポートとして受け取る。
 * Common engine for all Intel tools. Accepts DataFetcher and CacheStore as ports.
 * Mesin umum untuk semua tool Intel. Menerima DataFetcher dan CacheStore sebagai port.
 */
export class IntelEngine {
  private readonly dataFetcher: DataFetcher;
  private readonly cache: CacheStore;
  private readonly cacheTtlMs: number;
  private readonly _dataFetchers: IntelDataFetchers | null;
  private readonly _wageInsightsFetcher: WageInsightsFetcher | null;
  private readonly _supportOrgRegistryFetcher: SupportOrgRegistryFetcher | null;

  constructor(config: IntelEngineConfig) {
    this.dataFetcher = config.dataFetcher;
    this.cache = config.cache;
    this.cacheTtlMs = config.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
    this._dataFetchers = config.dataFetchers ?? null;
    this._wageInsightsFetcher = config.wageInsightsFetcher ?? null;
    this._supportOrgRegistryFetcher = config.supportOrgRegistryFetcher ?? null;
  }

  /**
   * v2 Fetcher 群を返す。未設定の場合は null。
   * Returns v2 fetcher collection. Null if not configured.
   * Mengembalikan koleksi fetcher v2. Null jika tidak dikonfigurasi.
   */
  get dataFetchers(): IntelDataFetchers | null {
    return this._dataFetchers;
  }

  /**
   * 賃金インサイト Fetcher を返す。未設定の場合は null。
   * Returns wage-insights fetcher. Null if not configured.
   * Mengembalikan fetcher wawasan upah. Null jika tidak dikonfigurasi.
   */
  get wageInsightsFetcher(): WageInsightsFetcher | null {
    return this._wageInsightsFetcher;
  }

  /**
   * 登録支援機関統計を取得する。v2 registry がある場合は実レジストリを県別に集計し、
   * 未設定または空の場合のみ legacy DataFetcher の推計値へフォールバックする。
   *
   * Fetch support organization statistics. Prefer v2 registry aggregation and
   * fall back to legacy DataFetcher estimates only when unavailable or empty.
   *
   * Mengambil statistik organisasi pendukung. Prioritaskan agregasi registri v2
   * dan fallback ke estimasi DataFetcher lama hanya jika tidak tersedia/kosong.
   */
  private async fetchSupportOrgStats(params: { prefecture?: string; industry?: string }): Promise<{
    rows: SupportOrgStats[];
    confidence: "actual" | "estimated";
    methodology: string;
  }> {
    const supportOrgFetcher = this._dataFetchers?.supportOrgs ?? this._supportOrgRegistryFetcher;
    if (supportOrgFetcher) {
      try {
        const registryParams: { prefecture?: string; industry?: string } = {};
        if (params.prefecture) registryParams.prefecture = params.prefecture;
        if (params.industry) registryParams.industry = params.industry;
        const snapshot = await supportOrgFetcher.fetch(registryParams);
        const counts = new Map<string, number>();

        for (const row of snapshot.rows) {
          if (!row.isActive) continue;
          counts.set(row.prefecture, (counts.get(row.prefecture) ?? 0) + 1);
        }

        if (counts.size > 0) {
          freshnessTracker.recordFetch("supportOrgRegistry");
          return {
            rows: Array.from(counts.entries()).map(([prefecture, registeredOrgCount]) => {
              const population = getPrefecturePopulation(prefecture);
              return {
                prefecture,
                registeredOrgCount,
                population,
                populationPerOrg:
                  registeredOrgCount > 0 ? Math.round(population / registeredOrgCount) : population,
              };
            }),
            confidence: "actual",
            methodology:
              "登録支援機関登録簿 JSON の有効機関を都道府県別に集計し、総務省人口推計を用いて人口10万人あたり密度を算出。",
          };
        }
      } catch {
        // v2 registry が読めない場合は legacy 推計へフォールバックする。
        // Fall back to legacy estimates if v2 registry cannot be read.
        // Fallback ke estimasi lama jika registry v2 tidak dapat dibaca.
      }
    }

    const legacyParams: { prefecture?: string } = {};
    if (params.prefecture) legacyParams.prefecture = params.prefecture;
    const rows = await this.dataFetcher.fetchSupportOrgStats(legacyParams);
    return {
      rows,
      confidence: "estimated",
      methodology:
        "legacy DataFetcher の推計支援機関数を使用。登録支援機関 registry が未設定または空。",
    };
  }

  async getSswStats(input: GetSswStatsInput): Promise<GetSswStatsOutput> {
    const cacheKey = `ssw-stats:${input.industry ?? "all"}:${input.prefecture ?? "all"}:${input.asOf ?? "latest"}`;
    const cached = await this.cache.get<GetSswStatsOutput>(cacheKey);
    if (cached) return cached;

    const rawRows = await this.dataFetcher.fetchSswStats({
      industry: input.industry,
      prefecture: input.prefecture,
    });
    if (rawRows.length > 0) {
      freshnessTracker.recordFetch("estatSsw");
    }

    let rows = rawRows;
    if (!input.industry && !input.prefecture && rawRows.length > 0) {
      const byIndustry = new Map<string, { count: number; asOf: string }>();
      for (const r of rawRows) {
        const cur = byIndustry.get(r.industry);
        if (cur) {
          cur.count += r.count;
          if (r.asOf > cur.asOf) cur.asOf = r.asOf;
        } else {
          byIndustry.set(r.industry, { count: r.count, asOf: r.asOf });
        }
      }
      rows = [...byIndustry.entries()]
        .map(([industry, data]) => ({
          prefecture: "全国",
          industry,
          count: data.count,
          asOf: data.asOf,
        }))
        .sort((a, b) => b.count - a.count);
    } else if (!input.industry && input.prefecture && rawRows.length > 0) {
      rows = [...rawRows].sort((a, b) => b.count - a.count);
    }

    const degradedReasons =
      rows.length === 0 ? ["SSW 在留者統計が 0 件のため縮退状態 / SSW stats returned 0 rows"] : [];

    const result: GetSswStatsOutput = {
      rows,
      source: "workforce-intel-data",
      fetchedAt: new Date().toISOString(),
      confidence: {
        overall: rows.length > 0 ? "actual" : "degraded",
        perField: {
          rows: rows.length > 0 ? "actual" : "missing",
        },
      },
      degraded: degradedReasons.length > 0,
      degradedReasons,
    };

    await this.cache.set(cacheKey, result, this.cacheTtlMs);
    return result;
  }

  async findUnderservedRegions(
    input: FindUnderservedRegionsInput,
  ): Promise<FindUnderservedRegionsOutput> {
    const cacheKey = `underserved:${input.industry}:${input.prefecture ?? "all"}`;
    const cached = await this.cache.get<FindUnderservedRegionsOutput>(cacheKey);
    if (cached) return cached;

    const regionParams: { industry: string; prefecture?: string } = { industry: input.industry };
    if (input.prefecture) regionParams.prefecture = input.prefecture;
    const [sswStats, laborStats, supportOrgResult] = await Promise.all([
      this.dataFetcher.fetchSswStats(regionParams),
      this.dataFetcher.fetchLaborStats(regionParams),
      this.fetchSupportOrgStats(regionParams),
    ]);
    if (sswStats.length > 0) {
      freshnessTracker.recordFetch("estatSsw");
    }

    const regions = calculateGap(laborStats, sswStats, supportOrgResult.rows, {
      industry: input.industry,
    });
    const degradedReasons: string[] = [];
    if (supportOrgResult.confidence !== "actual") {
      degradedReasons.push("登録支援機関 registry 未接続のため推計値を使用");
    }
    if (sswStats.length === 0) {
      degradedReasons.push("SSW 在留者統計が 0 件");
    }

    const result: FindUnderservedRegionsOutput = {
      regions,
      asOf: new Date().toISOString().slice(0, 10),
      attribution: {
        sourceId:
          supportOrgResult.confidence === "actual"
            ? "moj-support-org-registry"
            : "support-org-estimate",
        source:
          supportOrgResult.confidence === "actual"
            ? "出入国在留管理庁 登録支援機関登録簿（Curation JSON）"
            : "Workforce Intel legacy support-org estimate",
        license:
          supportOrgResult.confidence === "actual"
            ? "政府標準利用規約 第2.0版（CC BY 4.0 互換）"
            : "Proprietary",
        asOf: new Date().toISOString().slice(0, 10),
        note: "労働力統計は現行 DataFetcher の推計値。支援機関数は registry 優先。",
      },
      confidence: {
        overall: degradedReasons.length === 0 ? "mixed" : "degraded",
        perField: {
          sswCount: sswStats.length > 0 ? "actual" : "missing",
          laborStats: "estimated",
          supportOrgs: supportOrgResult.confidence,
          gapScore: "estimated",
        },
        methodology:
          supportOrgResult.methodology +
          " 労働力統計は現行 DataFetcher の推計値、gapScore は独自の複合指標。",
      },
      degraded: degradedReasons.length > 0,
      degradedReasons,
    };

    await this.cache.set(cacheKey, result, this.cacheTtlMs);
    return result;
  }

  /**
   * 複数都道府県を指定した指標で比較する。
   * Compare multiple prefectures by a specified metric.
   * Membandingkan beberapa prefektur berdasarkan metrik tertentu.
   */
  async comparePrefectures(input: ComparePrefecturesInput): Promise<ComparePrefecturesOutput> {
    const cacheKey = `compare:${input.industry}:${input.prefectures.slice().sort().join(",")}:${input.metric}`;
    const cached = await this.cache.get<ComparePrefecturesOutput>(cacheKey);
    if (cached) return cached;

    const [sswStats, laborStats, supportOrgResult] = await Promise.all([
      this.dataFetcher.fetchSswStats({ industry: input.industry }),
      this.dataFetcher.fetchLaborStats({ industry: input.industry }),
      this.fetchSupportOrgStats({ industry: input.industry }),
    ]);

    const regionMap = new Map(
      calculateGap(laborStats, sswStats, supportOrgResult.rows, {
        industry: input.industry,
      }).map((r) => [r.prefecture, r]),
    );
    const sswMap = new Map(sswStats.map((r) => [r.prefecture, r.count]));

    const rows = input.prefectures
      .filter((p) => regionMap.has(p) || sswMap.has(p))
      .map((p) => {
        const region = regionMap.get(p);
        const rawValue =
          input.metric === "gapScore"
            ? (region?.gapScore ?? 0)
            : input.metric === "sswCount"
              ? (sswMap.get(p) ?? 0)
              : input.metric === "laborGap"
                ? (region?.laborGap ?? 0)
                : (region?.supportOrgDensity ?? 0);
        return { prefecture: p, value: rawValue };
      })
      .sort((a, b) => b.value - a.value)
      .map((row, idx) => ({
        prefecture: row.prefecture,
        rank: idx + 1,
        value: row.value,
        label: `${row.value.toFixed(1)}`,
      }));

    const degradedReasons =
      supportOrgResult.confidence !== "actual"
        ? ["登録支援機関 registry 未接続のため推計値を使用"]
        : [];

    const result: ComparePrefecturesOutput = {
      industry: input.industry,
      metric: input.metric,
      rows,
      asOf: new Date().toISOString().slice(0, 10),
      confidence: {
        overall: degradedReasons.length === 0 ? "mixed" : "degraded",
        perField: {
          sswCount: sswStats.length > 0 ? "actual" : "missing",
          supportOrgs: supportOrgResult.confidence,
        },
        methodology: supportOrgResult.methodology,
      },
      degraded: degradedReasons.length > 0,
      degradedReasons,
    };

    await this.cache.set(cacheKey, result, this.cacheTtlMs);
    return result;
  }

  /**
   * 業界の年次成長トレンドを算出する。時系列 API が利用可能な場合は実データを使用する。
   * Calculate industry annual growth trend. Uses time series API when available.
   * Menghitung tren pertumbuhan tahunan industri. Menggunakan API deret waktu jika tersedia.
   */
  async getIndustryGrowth(input: GetIndustryGrowthInput): Promise<GetIndustryGrowthOutput> {
    const currentYear = new Date().getFullYear();
    const fromYear = input.fromYear ?? currentYear - 3;
    const toYear = input.toYear ?? currentYear;
    const cacheKey = `growth:${input.industry}:${input.prefecture ?? "all"}:${fromYear}-${toYear}`;
    const cached = await this.cache.get<GetIndustryGrowthOutput>(cacheKey);
    if (cached) return cached;

    // 時系列データを試行。失敗時は単一スナップショットにフォールバック。
    // Try time series data first. Fall back to single snapshot on failure.
    // Coba data deret waktu dulu. Fallback ke snapshot tunggal jika gagal.
    let timeSeriesRows: { year: number; count: number }[] = [];
    if (this.dataFetcher.fetchSswStatsTimeSeries) {
      try {
        const tsData = await this.dataFetcher.fetchSswStatsTimeSeries({
          industry: input.industry,
          prefecture: input.prefecture,
          fromYear,
          toYear,
        });
        if (tsData.length > 0) {
          // 年ごとに集約（都道府県合計）し、要求された年範囲に収める
          // Aggregate by year (sum across prefectures) and clip to the requested range
          // Agregasi per tahun (total seluruh prefektur) dan batasi ke rentang yang diminta
          const byYear = new Map<number, number>();
          for (const row of tsData) {
            const year = Number.parseInt(row.asOf.slice(0, 4), 10);
            if (Number.isNaN(year) || year < fromYear || year > toYear) continue;
            byYear.set(year, (byYear.get(year) ?? 0) + row.count);
          }
          timeSeriesRows = Array.from(byYear.entries())
            .map(([year, count]) => ({ year, count }))
            .sort((a, b) => a.year - b.year);
        }
      } catch {
        // フォールバック: 単一スナップショット
      }
    }

    let rows: GetIndustryGrowthOutput["rows"];
    let cagr: number | null = null;
    let availableYears: number[] = [];
    let insufficientHistory = false;

    if (timeSeriesRows.length >= 1) {
      // 実データから YoY 成長率と CAGR を算出（1 行のみの場合は CAGR null のまま）
      // Calculate real YoY growth rates and CAGR; CAGR remains null when only one year
      // Hitung tingkat pertumbuhan YoY nyata dan CAGR; CAGR tetap null jika hanya satu tahun
      availableYears = timeSeriesRows.map((entry) => entry.year);
      insufficientHistory = timeSeriesRows.length < 2;
      rows = timeSeriesRows.map((entry, idx) => {
        const prev = idx > 0 ? timeSeriesRows[idx - 1] : null;
        const yoyGrowthRate =
          prev && prev.count > 0 ? (entry.count - prev.count) / prev.count : null;
        return { year: entry.year, sswCount: entry.count, yoyGrowthRate };
      });

      const first = timeSeriesRows[0];
      const last = timeSeriesRows[timeSeriesRows.length - 1];
      if (first && last) {
        const yearSpan = last.year - first.year;
        if (yearSpan > 0 && first.count > 0) {
          cagr = (last.count / first.count) ** (1 / yearSpan) - 1;
        }
      }
    } else {
      // 単一スナップショットのフォールバック（偽のゼロ埋め行を生成しない）
      // Single snapshot fallback (do NOT zero-pad missing prior years)
      insufficientHistory = true;
      const sswStats = await this.dataFetcher.fetchSswStats({
        industry: input.industry,
        prefecture: input.prefecture,
      });
      const totalCount = sswStats.reduce((sum, r) => sum + r.count, 0);
      const snapshotYears = [
        ...new Set(
          sswStats
            .map((r) => Number.parseInt(r.asOf.slice(0, 4), 10))
            .filter((y) => !Number.isNaN(y)),
        ),
      ].sort((a, b) => a - b);
      availableYears = snapshotYears.length > 0 ? snapshotYears : [];

      rows = [
        {
          year: toYear,
          sswCount: totalCount,
          yoyGrowthRate: null,
        },
      ];
    }

    const degradedReasons = insufficientHistory
      ? [
          "時系列データが2年未満のため成長率・CAGRを算出不可（ゼロ埋めは行いません） / Insufficient multi-year history for YoY/CAGR",
        ]
      : [];

    const result: GetIndustryGrowthOutput = {
      industry: input.industry,
      prefecture: input.prefecture ?? null,
      rows,
      cagr: cagr !== null ? Number(cagr.toFixed(4)) : null,
      availableYears,
      insufficientHistory,
      confidence: {
        overall: insufficientHistory ? "degraded" : "actual",
        perField: {
          sswCount: rows.some((r) => r.sswCount > 0) ? "actual" : "missing",
          cagr: insufficientHistory ? "missing" : "actual",
        },
      },
      degraded: insufficientHistory,
      degradedReasons,
    };

    await this.cache.set(cacheKey, result, this.cacheTtlMs);
    return result;
  }

  /**
   * 在留資格×年次の賃金時系列を返す。前年比成長率と CAGR は資格別に算出する。
   * Returns wage time series by visa-status × year. YoY rates and CAGR per visa status.
   * Mengembalikan deret waktu upah per status visa × tahun. Tingkat YoY dan CAGR per status.
   */
  async getWageByVisaStatus(input: GetWageByVisaStatusInput): Promise<GetWageByVisaStatusOutput> {
    if (!this._wageInsightsFetcher) {
      throw new Error(
        "WageInsightsFetcher が未設定です。 / WageInsightsFetcher is not configured. / WageInsightsFetcher tidak dikonfigurasi.",
      );
    }
    const fromYear = input.fromYear ?? 2019;
    const toYear = input.toYear ?? this._wageInsightsFetcher.latestVisaStatusYear();
    const cacheKey = `wage-visa:${input.visaStatus ?? "all"}:${fromYear}-${toYear}`;
    const cached = await this.cache.get<GetWageByVisaStatusOutput>(cacheKey);
    if (cached) return cached;

    const raw = await this._wageInsightsFetcher.fetchWageByVisaStatus({
      visaStatus: input.visaStatus,
      fromYear,
      toYear,
    });

    // 在留資格ごとに年次でソートして yoyGrowthRate を計算
    // Sort per visa status by year and compute yoyGrowthRate
    // Urutkan per status visa berdasarkan tahun lalu hitung yoyGrowthRate
    const byStatus = new Map<VisaStatusCategory, WageByVisaStatusRow[]>();
    for (const row of raw) {
      const list = byStatus.get(row.visaStatus) ?? [];
      list.push(row);
      byStatus.set(row.visaStatus, list);
    }

    const rows: WageByVisaStatusRow[] = [];
    const cagrByVisaStatus: Record<string, number | null> = {};

    for (const [status, list] of byStatus) {
      list.sort((a, b) => a.year - b.year);
      for (let i = 0; i < list.length; i++) {
        const cur = list[i];
        const prev = i > 0 ? list[i - 1] : null;
        if (!cur) continue;
        const yoyGrowthRate =
          prev && prev.monthlyWageYen > 0
            ? Number(((cur.monthlyWageYen - prev.monthlyWageYen) / prev.monthlyWageYen).toFixed(4))
            : null;
        rows.push({ ...cur, yoyGrowthRate });
      }
      const first = list[0];
      const last = list[list.length - 1];
      if (first && last) {
        const span = last.year - first.year;
        if (span > 0 && first.monthlyWageYen > 0) {
          cagrByVisaStatus[status] = Number(
            ((last.monthlyWageYen / first.monthlyWageYen) ** (1 / span) - 1).toFixed(4),
          );
        } else {
          cagrByVisaStatus[status] = null;
        }
      } else {
        cagrByVisaStatus[status] = null;
      }
    }

    rows.sort((a, b) =>
      a.year !== b.year ? a.year - b.year : a.visaStatus.localeCompare(b.visaStatus),
    );

    const result: GetWageByVisaStatusOutput = { rows, cagrByVisaStatus };
    await this.cache.set(cacheKey, result, this.cacheTtlMs);
    return result;
  }

  /**
   * 外国人労働者の産業別賃金（最新年または指定年）。
   * Foreign workers' wage by industry (latest or specified year).
   * Upah pekerja asing per industri (tahun terbaru atau yang ditentukan).
   */
  async getWageByIndustry(input: GetWageByIndustryInput): Promise<GetWageByIndustryOutput> {
    if (!this._wageInsightsFetcher) {
      throw new Error(
        "WageInsightsFetcher が未設定です。 / WageInsightsFetcher is not configured. / WageInsightsFetcher tidak dikonfigurasi.",
      );
    }
    const targetYear = input.year ?? this._wageInsightsFetcher.latestIndustryYear();
    const cacheKey = `wage-industry:${input.industry ?? "all"}:${targetYear}`;
    const cached = await this.cache.get<GetWageByIndustryOutput>(cacheKey);
    if (cached) return cached;

    const rows = await this._wageInsightsFetcher.fetchWageByIndustry({
      industry: input.industry,
      year: targetYear,
    });

    const result: GetWageByIndustryOutput = { rows, year: targetYear };
    await this.cache.set(cacheKey, result, this.cacheTtlMs);
    return result;
  }

  /**
   * 一般労働者の業界×勤続年数別賃金。
   * General workers' wage by industry × tenure-band.
   * Upah pekerja umum per industri × kelas masa kerja.
   */
  async getWageByIndustryTenure(
    input: GetWageByIndustryTenureInput,
  ): Promise<GetWageByIndustryTenureOutput> {
    if (!this._wageInsightsFetcher) {
      throw new Error(
        "WageInsightsFetcher が未設定です。 / WageInsightsFetcher is not configured. / WageInsightsFetcher tidak dikonfigurasi.",
      );
    }
    const targetYear = input.year ?? this._wageInsightsFetcher.latestIndustryTenureYear();
    const cacheKey = `wage-industry-tenure:${input.industry ?? "all"}:${targetYear}`;
    const cached = await this.cache.get<GetWageByIndustryTenureOutput>(cacheKey);
    if (cached) return cached;

    const rows = await this._wageInsightsFetcher.fetchWageByIndustryTenure({
      industry: input.industry,
      year: targetYear,
    });

    const result: GetWageByIndustryTenureOutput = { rows, year: targetYear };
    await this.cache.set(cacheKey, result, this.cacheTtlMs);
    return result;
  }

  /**
   * ギャップスコアが高い地域を上位 N 件推奨する。
   * Recommend top N regions with the highest gap score.
   * Rekomendasikan N wilayah teratas dengan skor gap tertinggi.
   */
  async recommendTargetRegions(
    input: RecommendTargetRegionsInput,
  ): Promise<RecommendTargetRegionsOutput> {
    const cacheKey = `recommend:${input.industry}:top${input.topN}:min${input.minGapScore}`;
    const cached = await this.cache.get<RecommendTargetRegionsOutput>(cacheKey);
    if (cached) return cached;

    const underserved = await this.findUnderservedRegions({ industry: input.industry });

    const recommendations = underserved.regions
      .filter((r) => r.gapScore >= input.minGapScore)
      .sort((a, b) => b.gapScore - a.gapScore)
      .slice(0, input.topN)
      .map((r) => {
        const priority =
          r.gapScore >= 75
            ? ("high" as const)
            : r.gapScore >= 50
              ? ("medium" as const)
              : ("low" as const);
        const reasons: string[] = [];
        if (r.laborGap > 1000) reasons.push("労働力不足が深刻（1,000 人超）");
        if (r.foreignDependencyRate > 0.3) reasons.push("外国人労働依存度が高い（30%超）");
        if (r.supportOrgDensity < 5)
          reasons.push("支援機関が希少（人口 10 万人あたり 5 機関未満）");
        if (reasons.length === 0) reasons.push("総合ギャップスコアが高い");
        // r.laborGap は既に現 SSW 人数を控除済みのため二重控除しない（現状ギャップの 10% を短期需要推計）
        const estimatedDemand = Math.max(0, Math.round(r.laborGap * 0.1));
        return {
          prefecture: r.prefecture,
          gapScore: r.gapScore,
          priority,
          reasons,
          estimatedDemand,
        };
      });

    const result: RecommendTargetRegionsOutput = {
      industry: input.industry,
      recommendations,
      generatedAt: new Date().toISOString(),
      confidence: underserved.confidence,
      degraded: underserved.degraded ?? false,
      degradedReasons: underserved.degradedReasons ?? [],
    };

    await this.cache.set(cacheKey, result, this.cacheTtlMs);
    return result;
  }

  /**
   * 競合密度（派遣会社・支援機関の密度）を分析する。
   * Analyze competition density (density of dispatch companies and support organizations).
   * Menganalisis kepadatan persaingan (kepadatan perusahaan outsourcing dan organisasi pendukung).
   */
  async getCompetitionDensity(
    input: GetCompetitionDensityInput,
  ): Promise<GetCompetitionDensityOutput> {
    const industryLabel = input.industry ?? "全分野";
    const cacheKey = `competition:${input.industry ?? "all"}:${input.prefecture ?? "all"}`;
    const cached = await this.cache.get<GetCompetitionDensityOutput>(cacheKey);
    if (cached) return cached;

    const competitionParams: { industry?: string; prefecture?: string } = {};
    if (input.industry) competitionParams.industry = input.industry;
    if (input.prefecture) competitionParams.prefecture = input.prefecture;
    const [sswStats, supportOrgResult] = await Promise.all([
      this.dataFetcher.fetchSswStats(competitionParams),
      this.fetchSupportOrgStats(competitionParams),
    ]);

    const sswMap = new Map<string, number>();
    for (const r of sswStats) {
      sswMap.set(r.prefecture, (sswMap.get(r.prefecture) ?? 0) + r.count);
    }
    const orgMap = new Map(supportOrgResult.rows.map((r) => [r.prefecture, r]));

    const prefectures = input.prefecture
      ? [input.prefecture]
      : [...new Set([...sswMap.keys(), ...orgMap.keys()])];

    const rows = prefectures.map((pref) => {
      const sswCount = sswMap.get(pref) ?? 0;
      const orgStats = orgMap.get(pref);
      const supportOrgsCount = orgStats?.registeredOrgCount ?? 0;
      const sswCountPerOrg =
        supportOrgsCount > 0 ? Number((sswCount / supportOrgsCount).toFixed(2)) : null;

      // sswCountPerOrg が高い（または機関数が 0）ほど支援機関の供給不足（undersupplied）
      // Higher sswCountPerOrg (or 0 orgs) indicates undersupply of support organizations
      const densityLevel =
        sswCountPerOrg === null || sswCountPerOrg >= 50
          ? ("undersupplied" as const)
          : sswCountPerOrg >= 20
            ? ("low" as const)
            : sswCountPerOrg >= 5
              ? ("medium" as const)
              : sswCountPerOrg < 2 && supportOrgsCount >= 20
                ? ("saturated" as const)
                : ("high" as const);

      return {
        prefecture: pref,
        dispatchCompaniesActual: null as number | null,
        supportOrgsCount,
        sswCountPerOrg,
        densityLevel,
      };
    });

    const hasZeroOrgPrefs = rows.some((r) => r.supportOrgsCount === 0);
    const degradedReasons: string[] = [];
    if (supportOrgResult.confidence !== "actual") {
      degradedReasons.push("登録支援機関 registry 未接続のため推計値を使用");
    }
    if (hasZeroOrgPrefs) {
      degradedReasons.push("登録支援機関が 0 社の都道府県を含みます（データ未収録または供給不足）");
    }

    const result: GetCompetitionDensityOutput = {
      industry: industryLabel,
      rows,
      asOf: new Date().toISOString().slice(0, 10),
      attribution: {
        sourceId:
          supportOrgResult.confidence === "actual"
            ? "moj-support-org-registry"
            : "support-org-estimate",
        source:
          supportOrgResult.confidence === "actual"
            ? "出入国在留管理庁 登録支援機関登録簿（Curation JSON）"
            : "Workforce Intel legacy support-org estimate",
        license:
          supportOrgResult.confidence === "actual"
            ? "政府標準利用規約 第2.0版（CC BY 4.0 互換）"
            : "Proprietary",
        asOf: new Date().toISOString().slice(0, 10),
        note: "派遣会社実数は法人番号 API 接続後に取得予定。現時点では null を返す。",
      },
      confidence: {
        overall: supportOrgResult.confidence === "actual" && !hasZeroOrgPrefs ? "mixed" : "degraded",
        perField: {
          sswCount: sswStats.length > 0 ? "actual" : "missing",
          supportOrgsCount: supportOrgResult.confidence,
          dispatchCompaniesActual: "missing",
          sswCountPerOrg: supportOrgResult.confidence === "actual" ? "actual" : "estimated",
        },
        methodology:
          supportOrgResult.methodology +
          " SSW 数は在留外国人統計、SSW/機関は支援機関0社時 null（undersupplied）、高いほど支援供給不足。派遣会社数は未接続。",
      },
      degraded: degradedReasons.length > 0,
      degradedReasons,
    };

    await this.cache.set(cacheKey, result, this.cacheTtlMs);
    return result;
  }

  /**
   * 閣議決定の受け入れ見込み数と現在の在留者数を照合し、分野別の枠利用状況を返す。
   * Compare Cabinet Decision acceptance targets with current residents to return per-industry quota status.
   * Membandingkan target penerimaan Keputusan Kabinet dengan penduduk saat ini untuk mengembalikan status kuota per industri.
   */
  async getQuotaStatus(input: GetQuotaStatusInput): Promise<GetQuotaStatusOutput> {
    const cacheKey = `quota-status:${input.industry ?? "all"}:${input.includeNew2024}`;
    const cached = await this.cache.get<GetQuotaStatusOutput>(cacheKey);
    if (cached) return cached;

    const today = new Date().toISOString().slice(0, 10);

    // 対象分野を決定 / Determine target industries
    let industries = SSW_INDUSTRIES.filter((ind) =>
      input.includeNew2024 !== false ? true : !ind.isNew2024,
    );
    if (input.industry) {
      industries = industries.filter((ind) => ind.nameJa === input.industry);
    }

    const rows: QuotaStatusRow[] = await Promise.all(
      industries.map(async (ind) => {
        // 現在の在留者数を集計（全都道府県合計）
        // Aggregate current residents (sum across all prefectures)
        let currentCount = 0;
        try {
          const sswStats = await this.dataFetcher.fetchSswStats({ industry: ind.nameJa });
          currentCount = sswStats.reduce((sum, r) => sum + r.count, 0);
        } catch {
          currentCount = 0;
        }

        const quota = ind.fiveYearQuota;
        const utilizationRate = quota > 0 ? currentCount / quota : 0;
        const remaining = quota - currentCount;
        const remainingRate = quota > 0 ? Math.max(0, remaining / quota) : null;

        const urgencyLevel: QuotaStatusRow["urgencyLevel"] = ind.isNew2024
          ? "new"
          : !quota
            ? "low"
            : utilizationRate >= 0.95
              ? "critical"
              : utilizationRate >= 0.85
                ? "high"
                : utilizationRate >= 0.5
                  ? "medium"
                  : "low";

        return {
          industry: ind.nameJa,
          fiveYearQuota: quota,
          currentCount,
          utilizationRate: Number(utilizationRate.toFixed(4)),
          remaining,
          remainingRate: remainingRate !== null ? Number(remainingRate.toFixed(4)) : null,
          urgencyLevel,
          isNew2024: ind.isNew2024,
          periodLabel: SSW_QUOTA_PERIOD.labelJa,
        };
      }),
    );

    const totalQuota = rows.reduce((s, r) => s + (r.fiveYearQuota ?? 0), 0);
    const totalCurrent = rows.reduce((s, r) => s + r.currentCount, 0);
    const missingData = rows.length > 0 && totalCurrent === 0;

    const result: GetQuotaStatusOutput = {
      rows,
      totalQuota,
      totalCurrent,
      totalUtilizationRate: Number((totalCurrent / (totalQuota || 1)).toFixed(4)),
      quotaPeriod: {
        start: SSW_QUOTA_PERIOD.start,
        end: SSW_QUOTA_PERIOD.end,
        labelJa: SSW_QUOTA_PERIOD.labelJa,
      },
      asOf: today,
      confidence: {
        overall: missingData ? "degraded" : "actual",
        perField: {
          fiveYearQuota: "actual",
          currentCount: missingData ? "missing" : "actual",
        },
      },
      degraded: missingData,
      degradedReasons: missingData ? ["対象分野の SSW 在留者数が 0 件のため縮退状態"] : [],
    };

    await this.cache.set(cacheKey, result, this.cacheTtlMs);
    return result;
  }

  /**
   * 登録支援機関数が生産高に対して不足している地域（支部候補）を特定する。
   * Identify regions where registered support org count is insufficient relative to production output (branch candidates).
   * Identifikasi wilayah di mana jumlah org pendukung tidak mencukupi relatif terhadap output produksi (kandidat cabang).
   *
   * ブランチスコア計算式 / Branch score formula / Formula skor cabang:
   *   branchScore = supportOrgGapScore × 0.35
   *              + laborGapScore × 0.25
   *              + jobOpeningScore × 0.25
   *              + quotaHeadroomScore × 0.15
   */
  async findBranchCandidates(
    input: FindBranchCandidatesInput,
  ): Promise<FindBranchCandidatesOutput> {
    const cacheKey = `branch-candidates:${input.industry}:top${input.topN}:min${input.minBranchScore}`;
    const cached = await this.cache.get<FindBranchCandidatesOutput>(cacheKey);
    if (cached) return cached;

    const [sswStats, laborStats, supportOrgResult] = await Promise.all([
      this.dataFetcher.fetchSswStats({ industry: input.industry }),
      this.dataFetcher.fetchLaborStats({ industry: input.industry }),
      this.fetchSupportOrgStats({ industry: input.industry }),
    ]);

    const sswByPref = new Map(sswStats.map((r) => [r.prefecture, r.count]));
    const laborByPref = new Map(laborStats.map((r) => [r.prefecture, r]));
    const orgByPref = new Map(supportOrgResult.rows.map((r) => [r.prefecture, r]));

    // 全都道府県 / All prefectures
    const allPrefs = [
      ...new Set([...sswByPref.keys(), ...laborByPref.keys(), ...orgByPref.keys()]),
    ];

    // 全国 SSW 合計（受入枠余裕スコア算出用 — 単一県の 47 倍は使わない）
    const totalNationalSsw = sswStats.reduce((sum, r) => sum + r.count, 0);
    const industryMeta = SSW_INDUSTRIES.find((i) => i.nameJa === input.industry);
    const quotaHeadroomScore = industryMeta?.fiveYearQuota
      ? Math.max(
          0,
          Math.min(
            100,
            Math.round(
              ((industryMeta.fiveYearQuota - totalNationalSsw) / industryMeta.fiveYearQuota) * 100,
            ),
          ),
        )
      : 50;

    // 各スコアの最大値を正規化に使用 / Use max values for normalization
    const maxSswPerOrg = Math.max(
      ...allPrefs.map((p) => {
        const orgs = orgByPref.get(p)?.registeredOrgCount ?? 1;
        return (sswByPref.get(p) ?? 0) / Math.max(orgs, 1);
      }),
      1,
    );
    const resolveIndustryLabor = (p: string): number => {
      const l = laborByPref.get(p);
      if (!l) return 0;
      if (l.industryWorkers !== undefined) return l.industryWorkers;
      return input.industry === "農業" ? l.agriculturalWorkers : Math.round(l.totalWorkers * 0.05);
    };
    const maxLaborGap = Math.max(...allPrefs.map((p) => resolveIndustryLabor(p)), 1);

    const candidates: BranchCandidateRow[] = [];

    for (const pref of allPrefs) {
      const sswCount = sswByPref.get(pref) ?? 0;
      const orgStats = orgByPref.get(pref);
      const orgCount = orgStats?.registeredOrgCount ?? 0;
      const populationPerOrg =
        orgStats?.populationPerOrg ?? getPrefecturePopulation(pref);

      // 支援機関不足スコア: 支援機関ゼロは最高不足 (100)、それ以外は SSW/機関数で正規化
      const rawSswPerOrg = orgCount > 0 ? sswCount / orgCount : sswCount;
      const supportOrgGapScore =
        orgCount === 0
          ? 100
          : maxSswPerOrg > 0
            ? Math.round((rawSswPerOrg / maxSswPerOrg) * 100)
            : 0;

      // 労働力ギャップスコア: 対象分野従事者数が多いほど需要大
      const laborGap = resolveIndustryLabor(pref);
      const laborGapScore = maxLaborGap > 0 ? Math.round((laborGap / maxLaborGap) * 100) : 0;

      // 有効求人スコア: 人口あたりの支援機関が希少かつ外国人が少ない地域を高評価
      const populationRatioScore = Math.min(100, Math.round((populationPerOrg / 100_000) * 100));
      const foreignerDilution = sswCount > 0 ? Math.max(0, 100 - sswCount / 10) : 100;
      const jobOpeningScore = Math.round(populationRatioScore * 0.5 + foreignerDilution * 0.5);

      const branchScore = Math.round(
        supportOrgGapScore * 0.35 +
          laborGapScore * 0.25 +
          jobOpeningScore * 0.25 +
          quotaHeadroomScore * 0.15,
      );

      if (branchScore < input.minBranchScore) continue;

      const priority: BranchCandidateRow["priority"] =
        branchScore >= 70 ? "immediate" : branchScore >= 50 ? "watch" : "potential";

      const reasons: string[] = [];
      if (supportOrgGapScore >= 70)
        reasons.push(`支援機関が不足（SSW ${sswCount} 名 / 機関 ${orgCount} 社）`);
      if (laborGapScore >= 70)
        reasons.push(`労働力需要が高い（対象従事者推計 ${laborGap.toLocaleString()} 人）`);
      if (jobOpeningScore >= 70) reasons.push("有効求人に対する外国人カバー率が低い");
      if (orgCount === 0) reasons.push("登録支援機関がゼロ — 最優先参入候補");
      if (reasons.length === 0) reasons.push("総合スコアが閾値を超えた");

      candidates.push({
        prefecture: pref,
        branchScore,
        priority,
        breakdown: {
          supportOrgGapScore,
          laborGapScore,
          jobOpeningScore,
          quotaHeadroomScore,
        },
        supportOrgCount: orgCount,
        foreignWorkerCount: sswCount,
        estimatedJobOpenings: Math.round(laborGap * 0.05),
        laborGap,
        reasons,
      });
    }

    const sorted = candidates.sort((a, b) => b.branchScore - a.branchScore).slice(0, input.topN);
    const degradedReasons =
      supportOrgResult.confidence !== "actual"
        ? ["登録支援機関 registry 未接続のため推計値を使用"]
        : [];

    const result: FindBranchCandidatesOutput = {
      industry: input.industry,
      candidates: sorted,
      generatedAt: new Date().toISOString(),
      methodology:
        "支部候補スコア = 支援機関不足スコア×0.35 + 労働ギャップスコア×0.25 + 有効求人スコア×0.25 + 受入枠余裕スコア×0.15" +
        " / Branch score = support org gap×0.35 + labor gap×0.25 + job opening×0.25 + quota headroom×0.15" +
        " / Skor cabang = gap org pendukung×0.35 + gap tenaga kerja×0.25 + lowongan kerja×0.25 + kelonggaran kuota×0.15",
      attribution: {
        sourceId:
          supportOrgResult.confidence === "actual"
            ? "moj-support-org-registry"
            : "support-org-estimate",
        source:
          supportOrgResult.confidence === "actual"
            ? "出入国在留管理庁 登録支援機関登録簿（Curation JSON）"
            : "Workforce Intel legacy support-org estimate",
        license:
          supportOrgResult.confidence === "actual"
            ? "政府標準利用規約 第2.0版（CC BY 4.0 互換）"
            : "Proprietary",
        note: "支部候補スコアは独自指標。投資判断の参考にとどめてください。",
      },
      confidence: {
        overall: supportOrgResult.confidence === "actual" ? "mixed" : "degraded",
        perField: {
          sswCount: sswStats.length > 0 ? "actual" : "missing",
          laborGap: "estimated",
          supportOrgCount: supportOrgResult.confidence,
          branchScore: "estimated",
          estimatedJobOpenings: "estimated",
        },
        methodology:
          supportOrgResult.methodology +
          " 労働統計と求人推定は現行 DataFetcher の推計値、スコアは独自の重み付き複合指標。",
      },
      degraded: degradedReasons.length > 0,
      degradedReasons,
    };

    await this.cache.set(cacheKey, result, this.cacheTtlMs);
    return result;
  }
}
