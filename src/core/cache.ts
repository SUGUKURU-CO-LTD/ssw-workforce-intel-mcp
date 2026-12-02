/**
 * Intel エンジンのキャッシュストアポート。
 * Cache store port for the Intel engine.
 * Port cache store untuk mesin Intel.
 */
export interface CacheStore {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T, ttlMs: number): Promise<void>;
}

export interface InMemoryCacheOptions {
  /** 最大エントリ数（LRU 上限、デフォルト 500） / Max entries (LRU cap, default 500) */
  maxEntries?: number;
}

const DEFAULT_MAX_ENTRIES = 500;

/**
 * インメモリキャッシュ実装（LRU 上限付き）。
 * In-memory cache implementation with LRU eviction cap.
 * Implementasi cache in-memory dengan batas eviksi LRU.
 */
export class InMemoryCache implements CacheStore {
  private readonly store = new Map<string, { value: unknown; expiresAt: number }>();
  private readonly maxEntries: number;

  constructor(options?: InMemoryCacheOptions) {
    this.maxEntries = options?.maxEntries ?? DEFAULT_MAX_ENTRIES;
  }

  async get<T>(key: string): Promise<T | undefined> {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    // LRU 順序更新のため末尾へ移動 / Refresh recency order for LRU
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value as T;
  }

  async set<T>(key: string, value: T, ttlMs: number): Promise<void> {
    if (this.maxEntries <= 0) return;
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  get size(): number {
    return this.store.size;
  }
}

/**
 * 多層キャッシュストア（L1: 高速、L2: 永続）。
 * L2 ヒット時に L1 へバックフィルする。
 *
 * Tiered cache store (L1: fast, L2: persistent).
 * Backfills L1 on an L2 hit.
 *
 * Cache store bertingkat (L1: cepat, L2: persisten).
 * Mengisi ulang L1 saat terjadi hit di L2.
 */
export class TieredCacheStore implements CacheStore {
  constructor(
    private readonly l1: CacheStore,
    private readonly l2: CacheStore,
  ) {}

  async get<T>(key: string): Promise<T | undefined> {
    const l1Hit = await this.l1.get<T>(key);
    if (l1Hit !== undefined) return l1Hit;

    const l2Hit = await this.l2.get<T>(key);
    if (l2Hit !== undefined) {
      // L1 にバックフィル（残 TTL の推計は不可のため固定 TTL で再設定）
      // Backfill L1 (fixed TTL since remaining TTL cannot be derived)
      // Isi ulang L1 (TTL tetap karena sisa TTL tidak dapat dihitung)
      await this.l1.set(key, l2Hit, 60 * 60 * 1000).catch(() => {});
    }
    return l2Hit;
  }

  async set<T>(key: string, value: T, ttlMs: number): Promise<void> {
    await Promise.all([this.l1.set(key, value, ttlMs), this.l2.set(key, value, ttlMs)]);
  }
}
