import {
  LEGACY_CACHE_PREFIX,
  LOCAL_CACHE_NAME,
  LOCAL_CACHE_PATH_PREFIX,
  LOCAL_CACHE_PREFIX,
} from "./local-models";

export function assetCacheKey(relativePath: string, origin: string): string {
  return `${origin}${LOCAL_CACHE_PATH_PREFIX}${relativePath}`;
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
    return await caches.open(LOCAL_CACHE_NAME);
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

function isOurCache(name: string): boolean {
  return (
    name.startsWith(LOCAL_CACHE_PREFIX) || name.startsWith(LEGACY_CACHE_PREFIX)
  );
}

export async function deleteStaleAssetCaches(): Promise<void> {
  if (typeof caches === "undefined") return;
  try {
    const names = await caches.keys();
    await Promise.all(
      names
        .filter((name) => isOurCache(name) && name !== LOCAL_CACHE_NAME)
        .map((name) => caches.delete(name)),
    );
  } catch {
    // Cache cleanup never blocks processing.
  }
}

export async function clearLocalModelCache(): Promise<void> {
  if (typeof caches === "undefined") return;
  const names = await caches.keys();
  await Promise.all(
    names.filter((name) => isOurCache(name)).map((name) => caches.delete(name)),
  );
}
