import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cacheKey, fetchStored, isStored, removeOld, type Asset } from "../src/assets";

const data = new TextEncoder().encode("the model");
const asset: Asset = { url: "https://x.test/model.onnx", bytes: data.length, sha256: createHash("sha256").update(data).digest("hex") };

/** Just enough of Cache Storage, in memory. `full` makes every write fail. */
function storage(full = false) {
  const files = new Map<string, Uint8Array>();
  const cache = {
    match: async (key: string) => (files.has(key) ? new Response(files.get(key)!.slice()) : undefined),
    put: async (key: string, response: Response) => {
      if (full) throw new DOMException("full", "QuotaExceededError");
      files.set(key, new Uint8Array(await response.arrayBuffer()));
    },
    delete: async (key: string | { url: string }) => files.delete(typeof key === "string" ? key : key.url),
    keys: async () => [...files.keys()].map((url) => ({ url })),
  };
  return { files, caches: { open: async () => cache } as unknown as CacheStorage };
}

const network = () => {
  const fetch = vi.fn(async () => new Response(data.slice()));
  vi.stubGlobal("fetch", fetch);
  return fetch;
};
const get = (s?: CacheStorage, a = asset) => fetchStored(a, () => {}, s);

afterEach(() => vi.unstubAllGlobals());

describe("stored downloads", () => {
  it("downloads once, then reads the stored copy", async () => {
    const fetch = network();
    const s = storage();
    expect(await get(s.caches)).toEqual(data);
    expect(await isStored(asset, s.caches)).toBe(true);
    expect(await get(s.caches)).toEqual(data);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("downloads as usual when storage is full", async () => {
    const fetch = network();
    const s = storage(true);
    expect(await get(s.caches)).toEqual(data);
    expect(await get(s.caches)).toEqual(data);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("downloads as usual when storage is unavailable", async () => {
    network();
    const broken = { open: async () => Promise.reject(new DOMException("no", "SecurityError")) } as unknown as CacheStorage;
    expect(await get(broken)).toEqual(data);
    expect(await get(undefined)).toEqual(data); // no `caches` at all, as here in Node
    expect(await isStored(asset, broken)).toBe(false);
    await removeOld([asset], broken);
  });

  it("replaces a damaged stored copy", async () => {
    const fetch = network();
    const s = storage();
    s.files.set(cacheKey(asset), new TextEncoder().encode("damaged"));
    expect(await get(s.caches)).toEqual(data);
    expect(s.files.get(cacheKey(asset))).toEqual(data);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("removes versions with another checksum", async () => {
    const s = storage();
    const old = cacheKey({ ...asset, sha256: "0".repeat(64) });
    s.files.set(old, data).set(cacheKey(asset), data);
    await removeOld([asset], s.caches);
    expect([...s.files.keys()]).toEqual([cacheKey(asset)]);
  });

  it("refuses a download that does not match, and does not store it", async () => {
    network();
    const s = storage();
    await expect(get(s.caches, { ...asset, sha256: "0".repeat(64) })).rejects.toThrow("damaged");
    expect(s.files.size).toBe(0);
  });
});
