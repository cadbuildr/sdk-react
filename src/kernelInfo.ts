/**
 * `GET /v1/kernel` on kernel-api: which kernel build tessellates (needed for
 * the shared cache key). Anonymous and CDN-cacheable. Memoized per base URL
 * for the life of the page. The browser kernel for that build is served at
 * `/v1/browser-kernel/<kernelVersion>/` (derived here, not returned).
 */
export interface KernelInfo {
  kernel: "replicad";
  kernelVersion: string;
  cacheKeyVersion: string;
  /** Browser kernel built from the same kernel-replicad (absolute URLs). */
  browserKernel: {
    workerUrl: string;
    wasmUrl: string;
  };
}

interface KernelInfoResponse {
  kernel?: string;
  kernelVersion?: string;
  cacheKeyVersion?: string;
}

const cache = new Map<string, Promise<KernelInfo | null>>();

/** Clears the memo (tests). */
export function resetKernelInfoCache(): void {
  cache.clear();
}

/**
 * Resolves the kernel descriptor, or `null` when this kernel-api predates the
 * route (the SDK then skips the cache tier and the browser build).
 */
export function fetchKernelInfo(baseUrl: string, fetchImpl: typeof fetch): Promise<KernelInfo | null> {
  const base = baseUrl.replace(/\/$/, "");
  let hit = cache.get(base);
  if (!hit) {
    hit = (async () => {
      try {
        const res = await fetchImpl(`${base}/v1/kernel`, { method: "GET", credentials: "omit" });
        if (!res.ok) return null;
        const body = (await res.json()) as KernelInfoResponse;
        if (body.kernel !== "replicad" || !body.kernelVersion) return null;
        const dir = `${base}/v1/browser-kernel/${encodeURIComponent(body.kernelVersion)}`;
        return {
          kernel: "replicad",
          kernelVersion: body.kernelVersion,
          cacheKeyVersion: body.cacheKeyVersion ?? "v2",
          browserKernel: { workerUrl: `${dir}/worker.js`, wasmUrl: `${dir}/replicad_single.wasm` },
        };
      } catch {
        return null;
      }
    })();
    // Don't memoize failures forever: a cold-start blip shouldn't disable
    // tiers for the whole session.
    hit.then((v) => {
      if (v === null) cache.delete(base);
    });
    cache.set(base, hit);
  }
  return hit;
}
