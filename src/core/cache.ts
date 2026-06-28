/**
 * Intel エンジンのキャッシュストアポート。
 * Cache store port for the Intel engine.
 * Port cache store untuk mesin Intel.
 */
export interface CacheStore {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T, ttlMs: number): Promise<void>;
}

/**
 * インメモリキャッシュ実装（テスト・開発用）。
 * In-memory cache implementation for testing and development.
 * Implementasi cache in-memory untuk pengujian dan pengembangan.
 */
export class InMemoryCache implements CacheStore {
  private readonly store = new Map<string, { value: unknown; expiresAt: number }>();

  async get<T>(key: string): Promise<T | undefined> {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value as T;
  }

  async set<T>(key: string, value: T, ttlMs: number): Promise<void> {
    this.store.set(key, { value, expiresAt: Date.now() + ttlMs });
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
