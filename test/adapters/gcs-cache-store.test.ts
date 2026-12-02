/**
 * GcsCacheStore の SHA-256 キーハッシュ・TTL 検証テスト。
 * Tests for GcsCacheStore SHA-256 key hashing and TTL expiration.
 */

import { describe, expect, it } from "vitest";
import { GcsCacheStore, type GcsStorageClient } from "../../src/adapters/gcs-cache-store.js";

function createInMemoryGcsClient(): GcsStorageClient & { files: Map<string, unknown> } {
  const files = new Map<string, unknown>();
  return {
    files,
    async readJson<T>(path: string): Promise<T | null> {
      return (files.get(path) as T | undefined) ?? null;
    },
    async writeJson<T>(path: string, data: T): Promise<void> {
      files.set(path, data);
    },
    async delete(path: string): Promise<void> {
      files.delete(path);
    },
  };
}

describe("GcsCacheStore", () => {
  it("日本語の都道府県（熊本県・宮崎県・茨城県）と分野（農業・介護・建設）が SHA-256 で衝突しない", async () => {
    const storage = createInMemoryGcsClient();
    const store = new GcsCacheStore({ bucketName: "test-bucket", storage });

    const pairs: Array<[string, string]> = [
      ["ssw-stats:農業:熊本県:latest", "kumamoto-agri"],
      ["ssw-stats:農業:宮崎県:latest", "miyazaki-agri"],
      ["ssw-stats:農業:茨城県:latest", "ibaraki-agri"],
      ["ssw-stats:介護:熊本県:latest", "kumamoto-care"],
      ["ssw-stats:建設:熊本県:latest", "kumamoto-const"],
    ];

    for (const [key, val] of pairs) {
      await store.set(key, val, 60_000);
    }

    // 5 distinct files stored (no collision even though non-ASCII chars are stripped in prefix)
    expect(storage.files.size).toBe(5);
    for (const path of storage.files.keys()) {
      expect(path).toMatch(/^intel-cache\/.*-[0-9a-f]{64}\.json$/);
    }

    for (const [key, expected] of pairs) {
      expect(await store.get<string>(key)).toBe(expected);
    }
  });

  it("TTL 切れのキャッシュは undefined を返し削除する", async () => {
    const storage = createInMemoryGcsClient();
    const store = new GcsCacheStore({ bucketName: "test-bucket", prefix: "custom/", storage });

    await store.set("expired:農業:熊本県", { count: 10 }, -1000);
    expect(storage.files.size).toBe(1);

    const val = await store.get("expired:農業:熊本県");
    expect(val).toBeUndefined();
    await new Promise((r) => setTimeout(r, 10));
    expect(storage.files.size).toBe(0);
  });

  it("delete でキャッシュを削除できる", async () => {
    const storage = createInMemoryGcsClient();
    const store = new GcsCacheStore({ bucketName: "test-bucket", storage });

    await store.set("del:建設:茨城県", 99, 60_000);
    expect(await store.get<number>("del:建設:茨城県")).toBe(99);

    await store.delete("del:建設:茨城県");
    expect(await store.get<number>("del:建設:茨城県")).toBeUndefined();
  });
});
