/**
 * The two large downloads, the model and the runtime, kept in the browser's Cache
 * Storage under their checksums so a returning visitor downloads nothing.
 * Storage is only a convenience: if it is missing or full, download as usual.
 */

export interface Asset {
  /** A full address. */
  url: string;
  bytes: number;
  /** Without a checksum the file is never stored. */
  sha256?: string;
}

/** Other projects share this web origin, so only this cache is ever touched. */
export const CACHE_NAME = "inside-a-gpt:downloads";

export const cacheKey = (asset: Asset) => `${asset.url}?sha256=${asset.sha256}`;

async function openCache(storage?: CacheStorage): Promise<Cache | undefined> {
  try {
    // Reading `caches` itself throws in some private and sandboxed windows.
    return await (storage ?? globalThis.caches)?.open(CACHE_NAME);
  } catch {
    return undefined;
  }
}

async function checksum(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Delete every stored file except the current ones. */
export async function removeOld(current: Asset[], storage?: CacheStorage): Promise<void> {
  const cache = await openCache(storage);
  if (!cache) return;
  const keep = new Set(current.map(cacheKey));
  try {
    for (const request of await cache.keys()) if (!keep.has(request.url)) await cache.delete(request);
  } catch {
    // Old files left behind cost space, nothing else.
  }
}

export async function isStored(asset: Asset, storage?: CacheStorage): Promise<boolean> {
  try {
    return !!(await (await openCache(storage))?.match(cacheKey(asset)));
  } catch {
    return false;
  }
}

/** The stored copy if it is intact, otherwise a download. `onReceived` is the bytes so far. */
export async function fetchStored(
  asset: Asset,
  onReceived: (received: number) => void,
  storage?: CacheStorage,
): Promise<Uint8Array<ArrayBuffer>> {
  const cache = asset.sha256 ? await openCache(storage) : undefined;
  try {
    const stored = await cache?.match(cacheKey(asset));
    if (stored) {
      const bytes = new Uint8Array(await stored.arrayBuffer());
      if ((await checksum(bytes)) === asset.sha256) {
        onReceived(bytes.length);
        return bytes;
      }
      await cache!.delete(cacheKey(asset));
    }
  } catch {
    // An unreadable copy is the same as none.
  }

  const bytes = await download(asset.url, onReceived);
  if (asset.sha256 && (await checksum(bytes)) !== asset.sha256) {
    throw new Error("A downloaded file is damaged or out of date. Reload the page.");
  }
  try {
    await cache?.put(cacheKey(asset), new Response(bytes));
  } catch {
    // Storage is full or refused: the download still works.
  }
  return bytes;
}

async function download(url: string, onReceived: (received: number) => void): Promise<Uint8Array<ArrayBuffer>> {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`Download failed (${response.status})`);
  const chunks: Uint8Array[] = [];
  let received = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    onReceived(received);
  }
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}
