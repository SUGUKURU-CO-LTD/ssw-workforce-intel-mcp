import type { CacheStore } from "../core/index.js";

/**
 * GCS バケットを使ったキャッシュストア実装。
 * CacheStore implementation backed by a GCS bucket.
 * Implementasi CacheStore yang menggunakan bucket GCS.
 *
 * キャッシュファイルは JSON として保存し、TTL を metadata で管理する。
 * Cache files are stored as JSON with TTL managed via metadata.
 * File cache disimpan sebagai JSON dengan TTL dikelola melalui metadata.
 */
export class GcsCacheStore implements CacheStore {
  private readonly prefix: string;
  private readonly storage: GcsStorageClient;

  constructor(config: {
    bucketName: string;
    prefix?: string;
    storage?: GcsStorageClient;
  }) {
    this.prefix = config.prefix ?? "intel-cache/";
    this.storage = config.storage ?? new DefaultGcsStorageClient(config.bucketName);
  }

  async get<T>(key: string): Promise<T | undefined> {
    const path = this.keyToPath(key);
    try {
      const data = await this.storage.readJson<CacheEnvelope<T>>(path);
      if (!data) return undefined;
      if (Date.now() > data.expiresAt) {
        // TTL 切れ — 非同期削除（エラーは無視）
        // TTL expired — async deletion (ignore errors)
        // TTL kedaluwarsa — penghapusan async (abaikan error)
        this.storage.delete(path).catch(() => {});
        return undefined;
      }
      return data.value;
    } catch {
      return undefined;
    }
  }

  async set<T>(key: string, value: T, ttlMs: number): Promise<void> {
    const path = this.keyToPath(key);
    const envelope: CacheEnvelope<T> = {
      value,
      expiresAt: Date.now() + ttlMs,
      createdAt: Date.now(),
    };
    await this.storage.writeJson(path, envelope);
  }

  async delete(key: string): Promise<void> {
    const path = this.keyToPath(key);
    await this.storage.delete(path).catch(() => {});
  }

  private keyToPath(key: string): string {
    const safe = key.replace(/[^a-zA-Z0-9_:.-]/g, "_");
    return `${this.prefix}${safe}.json`;
  }
}

interface CacheEnvelope<T> {
  value: T;
  expiresAt: number;
  createdAt: number;
}

/**
 * GCS ストレージクライアントのインターフェース（テスト可換）。
 * Interface for GCS storage client (swappable for testing).
 * Antarmuka untuk klien penyimpanan GCS (dapat diganti untuk pengujian).
 */
export interface GcsStorageClient {
  readJson<T>(path: string): Promise<T | null>;
  writeJson<T>(path: string, data: T): Promise<void>;
  delete(path: string): Promise<void>;
}

/**
 * @google-cloud/storage を使ったデフォルト GCS クライアント実装。
 * Default GCS client implementation using @google-cloud/storage.
 * Implementasi klien GCS default menggunakan @google-cloud/storage.
 */
export class DefaultGcsStorageClient implements GcsStorageClient {
  private readonly bucketName: string;
  // Storage はオンデマンドでインポートして Cloud Run 外でのビルドを壊さない
  // Import Storage on-demand to avoid breaking builds outside Cloud Run
  // Import Storage sesuai kebutuhan agar tidak merusak build di luar Cloud Run
  private storagePromise: Promise<unknown> | null = null;

  constructor(bucketName: string) {
    this.bucketName = bucketName;
  }

  private async getStorage(): Promise<{
    bucket: (name: string) => { file: (path: string) => unknown };
  }> {
    if (!this.storagePromise) {
      this.storagePromise = import("@google-cloud/storage").then(
        (m) => new (m.Storage as new () => unknown)() as unknown,
      );
    }
    return this.storagePromise as Promise<{
      bucket: (name: string) => { file: (path: string) => unknown };
    }>;
  }

  async readJson<T>(path: string): Promise<T | null> {
    try {
      const storage = await this.getStorage();
      const file = (
        storage.bucket(this.bucketName) as {
          file: (p: string) => { download: () => Promise<[Buffer]> };
        }
      ).file(path);
      const [content] = await file.download();
      return JSON.parse(content.toString("utf-8")) as T;
    } catch {
      return null;
    }
  }

  async writeJson<T>(path: string, data: T): Promise<void> {
    const storage = await this.getStorage();
    const file = (
      storage.bucket(this.bucketName) as {
        file: (p: string) => { save: (d: string, opts: unknown) => Promise<void> };
      }
    ).file(path);
    await file.save(JSON.stringify(data), {
      contentType: "application/json",
      metadata: { cacheControl: "no-cache" },
    });
  }

  async delete(path: string): Promise<void> {
    const storage = await this.getStorage();
    const file = (
      storage.bucket(this.bucketName) as {
        file: (p: string) => { delete: (opts: unknown) => Promise<void> };
      }
    ).file(path);
    await file.delete({ ignoreNotFound: true });
  }
}
