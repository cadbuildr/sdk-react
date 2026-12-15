/**
 * The render order of cadbuildr/monorepo#2178, fastest first:
 *
 *   T1 artifact  — the project's pre-built default configuration (static file)
 *   T3 cache     — `GET /v1/meshes/<key>` on kernel-api: a cheap, CDN-able lookup
 *   T2 browser   — build in a Web Worker with the same kernel as the server
 *   T3 compute   — `POST /v1/kernels/replicad/render`, only for heavy DAGs or
 *                  when the browser kernel is unavailable or fails
 *
 * Pure orchestration with injected I/O, so every branch is unit-tested.
 */
import { fetchArtifactMesh, paramsMatch, unwrapMesh, type ArtifactEntry } from "./artifactManifest";
import type { BrowserKernel, BrowserKernelPhase } from "./browserKernel";
import type { KernelInfo } from "./kernelInfo";
import { meshCacheKey, stripLibraryRefs } from "./meshCacheKey";
import type { SerializedMeshPayload } from "./useCadbuildrRender";

export type RenderTier = "artifact" | "cache" | "browser" | "server";

/** `"auto"` = the tier order above. `"server"` = always POST (pre-#2178 behavior). `"browser"` = never POST unless the browser fails. */
export type RenderStrategy = "auto" | "server" | "browser";

export type RenderPhase =
  | "artifact"
  | "cache-lookup"
  | "kernel-download"
  | "browser-build"
  | "server";

export interface RenderOutcome {
  mesh: SerializedMeshPayload;
  tier: RenderTier;
  cacheKey?: string;
  requestId?: string;
  /** Why a lower tier was used (e.g. `"heavy"`, `"browser-error: …"`). */
  fallbackReason?: string;
  timings: { totalMs: number; kernelInitMs?: number; compileMs?: number };
}

export interface RenderDeps {
  fetchImpl: typeof fetch;
  /** kernel-api origin. */
  baseUrl: string;
  getKernelInfo: () => Promise<KernelInfo | null>;
  /** Returns the browser kernel for this kernel build, or null if unavailable. */
  getBrowserKernel: (info: KernelInfo) => BrowserKernel | null;
  renderOnServer: (dag: unknown, signal: AbortSignal) => Promise<{ mesh: SerializedMeshPayload; requestId?: string }>;
  now?: () => number;
}

export interface RenderRequest {
  dag: unknown | null;
  /** Tier 1 entry (from the project's artifact manifest). */
  artifact?: ArtifactEntry | null;
  /** Current parameter values; matched against the artifact's build params when it has no cache key. */
  params?: Record<string, unknown>;
  strategy?: RenderStrategy;
  /** DAG node count above which the browser is skipped. */
  heavyNodeThreshold?: number;
  /** Browser builds longer than this fall back to the server. */
  browserTimeoutMs?: number;
  signal: AbortSignal;
  onPhase?: (phase: RenderPhase) => void;
}

export const DEFAULT_HEAVY_NODE_THRESHOLD = 25_000;
export const DEFAULT_BROWSER_TIMEOUT_MS = 60_000;

// Meshes this page already resolved, by cache key: flipping a parameter back
// is instant. Small: a mesh can be several MB.
const MEMO_MAX = 12;
const memo = new Map<string, SerializedMeshPayload>();
function memoGet(key: string): SerializedMeshPayload | undefined {
  const v = memo.get(key);
  if (v) {
    memo.delete(key);
    memo.set(key, v);
  }
  return v;
}
function memoSet(key: string, mesh: SerializedMeshPayload): void {
  memo.delete(key);
  memo.set(key, mesh);
  while (memo.size > MEMO_MAX) memo.delete(memo.keys().next().value as string);
}
export function resetRenderMemo(): void {
  memo.clear();
}

export function countDagNodes(dag: unknown): number {
  const nodes = (dag as { DAG?: Record<string, unknown> } | null)?.DAG;
  return nodes && typeof nodes === "object" ? Object.keys(nodes).length : 0;
}

function isAbort(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Resolves the mesh for `req`, or `null` when there is nothing to show yet. */
export async function resolveMesh(req: RenderRequest, deps: RenderDeps): Promise<RenderOutcome | null> {
  const now = deps.now ?? (() => performance.now());
  const t0 = now();
  // Every tier sees the kernel's DAG (library provenance stamps removed), so
  // the browser, the server and the cache key all agree.
  if (req.dag != null && typeof req.dag === "object" && "DAG" in (req.dag as object)) {
    req = { ...req, dag: stripLibraryRefs(req.dag as Parameters<typeof stripLibraryRefs>[0]) };
  }
  const strategy = req.strategy ?? "auto";
  const { signal } = req;
  const done = (o: Omit<RenderOutcome, "timings"> & { timings?: Partial<RenderOutcome["timings"]> }): RenderOutcome => {
    if (o.cacheKey) memoSet(o.cacheKey, o.mesh);
    return { ...o, timings: { ...o.timings, totalMs: now() - t0 } };
  };
  const entry = req.artifact ?? null;
  const artifact = async (cacheKey?: string): Promise<RenderOutcome> => {
    req.onPhase?.("artifact");
    const mesh = await fetchArtifactMesh(entry as ArtifactEntry, deps.fetchImpl, signal);
    return done({ mesh, tier: "artifact", cacheKey });
  };

  // T1 before the DAG exists (e.g. the host still bootstrapping Pyodide):
  // show the published default configuration right away.
  if (req.dag == null) {
    if (entry && strategy !== "server") return artifact(entry.meshCacheKey ?? undefined);
    return null;
  }

  const server = async (fallbackReason?: string, cacheKey?: string): Promise<RenderOutcome> => {
    req.onPhase?.("server");
    const { mesh, requestId } = await deps.renderOnServer(req.dag, signal);
    return done({ mesh, tier: "server", requestId, fallbackReason, cacheKey });
  };
  if (strategy === "server") return server();

  // T1 with a DAG: the artifact applies when the DAG hashes to its key (the
  // entry names its kernel version, so no network round trip), or, for
  // entries built before keys existed, when the parameters equal its params.
  if (entry) {
    let matches = false;
    let key: string | undefined;
    if (entry.meshCacheKey && entry.kernelVersion) {
      // The entry's own kernel: an artifact meshed by another kernel (e.g.
      // IronStream) has its own key, never kernel-api's.
      key = await meshCacheKey({ kernel: entry.kernel ?? "replicad", kernelVersion: entry.kernelVersion, dag: req.dag });
      matches = key === entry.meshCacheKey;
    } else {
      matches = paramsMatch(entry, req.params);
    }
    if (matches) {
      const hit = key ? memoGet(key) : undefined;
      if (hit) return done({ mesh: hit, tier: "artifact", cacheKey: key });
      try {
        return await artifact(key);
      } catch (err) {
        if (isAbort(err)) throw err;
        // Fall through: the lower tiers still produce the same mesh.
      }
    }
  }

  const info = await deps.getKernelInfo();
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");
  if (!info) return server("no-kernel-info");

  const cacheKey = await meshCacheKey({ kernel: info.kernel, kernelVersion: info.kernelVersion, dag: req.dag });
  const remembered = memoGet(cacheKey);
  if (remembered) return done({ mesh: remembered, tier: "cache", cacheKey });

  // T3 cache lookup: compute-free GET, CDN-cached on hits.
  req.onPhase?.("cache-lookup");
  try {
    const base = deps.baseUrl.replace(/\/$/, "");
    const fetchImpl = deps.fetchImpl; // plain call: see serverRender.ts
    const res = await fetchImpl(`${base}/v1/meshes/${encodeURIComponent(cacheKey)}`, {
      method: "GET",
      credentials: "omit",
      signal,
    });
    if (res.ok) return done({ mesh: unwrapMesh(await res.json()), tier: "cache", cacheKey });
  } catch (err) {
    if (isAbort(err)) throw err;
  }

  if (countDagNodes(req.dag) > (req.heavyNodeThreshold ?? DEFAULT_HEAVY_NODE_THRESHOLD) && strategy !== "browser") {
    return server("heavy", cacheKey);
  }

  const kernel = deps.getBrowserKernel(info);
  if (!kernel) {
    return server("no-browser-kernel", cacheKey);
  }
  try {
    req.onPhase?.("browser-build");
    const built = await kernel.build(req.dag, {
      signal,
      timeoutMs: req.browserTimeoutMs ?? DEFAULT_BROWSER_TIMEOUT_MS,
      onPhase: (phase: BrowserKernelPhase) => req.onPhase?.(phase === "kernel-init" ? "kernel-download" : "browser-build"),
    });
    return done({
      mesh: built.mesh,
      tier: "browser",
      cacheKey,
      timings: { kernelInitMs: built.timings.initMs, compileMs: built.timings.compileMs },
    });
  } catch (err) {
    if (isAbort(err)) throw err;
    return server(`browser-error: ${errMessage(err)}`, cacheKey);
  }
}
