import {
  BIREFNET_CACHE_NAME,
  BIREFNET_CACHE_PATH_PREFIX,
  BIREFNET_CACHE_PREFIX,
} from "./birefnet.config";

export function assetCacheKey(relativePath: string, origin: string): string {
  return `${origin}${BIREFNET_CACHE_PATH_PREFIX}${relativePath}`;
}

export async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error("当前环境不支持完整性校验");
  }
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function openAssetCache(): Promise<Cache | null> {
  if (typeof caches === "undefined") return null;
  try {
    return await caches.open(BIREFNET_CACHE_NAME);
  } catch {
    return null;
  }
}

export async function pruneAssetCache(
  cache: Cache,
  keepKeys: string[],
): Promise<void> {
  try {
    const keep = new Set(keepKeys);
    const entries = await cache.keys();
    await Promise.all(
      entries
        .filter((request) => !keep.has(request.url))
        .map((request) => cache.delete(request)),
    );
  } catch {
    // Pruning is best-effort; the current entries were already verified.
  }
}

export async function deleteStaleAssetCaches(): Promise<void> {
  if (typeof caches === "undefined") return;
  try {
    const names = await caches.keys();
    await Promise.all(
      names
        .filter(
          (name) =>
            name.startsWith(BIREFNET_CACHE_PREFIX) &&
            name !== BIREFNET_CACHE_NAME,
        )
        .map((name) => caches.delete(name)),
    );
  } catch {
    // Cache cleanup never blocks processing.
  }
}

export async function clearBiRefNetCache(): Promise<void> {
  if (typeof caches === "undefined") return;
  const names = await caches.keys();
  await Promise.all(
    names
      .filter((name) => name.startsWith(BIREFNET_CACHE_PREFIX))
      .map((name) => caches.delete(name)),
  );
}
