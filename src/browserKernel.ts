/**
 * Tier 2 browser build (cadbuildr/monorepo#2178): runs kernel-api's own
 * replicad compile path inside a Web Worker. kernel-api serves the worker
 * bundle and the OpenCascade wasm at a URL pinned to its kernel version, so
 * a browser build produces the same `{store, partInstances}` payload the
 * server would, under the same cache key.
 *
 * Protocol (keep in sync with tsjs/apps/kernel-api/src/browserKernel/protocol.ts):
 *   → { type: "build", id, dag, meshConfig?, wasmUrl, fontUrl? }
 *   ← { type: "progress", id, phase: "kernel-init" | "compile" }
 *   ← { type: "result", id, mesh, kernelVersion, timings: { initMs, compileMs } }
 *   ← { type: "error", id, message }
 */
import type { SerializedMeshPayload } from "./useCadbuildrRender";

export type BrowserKernelPhase = "kernel-init" | "compile";

export interface BrowserBuildResult {
  mesh: SerializedMeshPayload;
  kernelVersion: string;
  timings: { initMs: number; compileMs: number };
}

export interface BrowserKernel {
  build(
    dag: unknown,
    opts?: { onPhase?: (phase: BrowserKernelPhase) => void; signal?: AbortSignal; timeoutMs?: number },
  ): Promise<BrowserBuildResult>;
  terminate(): void;
}

export interface BrowserKernelUrls {
  workerUrl: string;
  wasmUrl: string;
  fontUrl?: string;
}

type WorkerLike = Pick<Worker, "postMessage" | "terminate" | "addEventListener">;
export type WorkerFactory = (workerUrl: string) => WorkerLike;

type Pending = {
  resolve: (r: BrowserBuildResult) => void;
  reject: (e: Error) => void;
  onPhase?: (phase: BrowserKernelPhase) => void;
};

/**
 * Default factory. A cross-origin script can't be a Worker directly, so the
 * worker is a tiny same-origin blob module that imports the real bundle
 * (kernel-api answers it with `Access-Control-Allow-Origin: *`).
 */
export const defaultWorkerFactory: WorkerFactory = (workerUrl) => {
  const sameOrigin =
    typeof location !== "undefined" && new URL(workerUrl, location.href).origin === location.origin;
  if (sameOrigin) return new Worker(workerUrl, { type: "module" });
  const blob = new Blob([`import ${JSON.stringify(workerUrl)};`], { type: "text/javascript" });
  const blobUrl = URL.createObjectURL(blob);
  const worker = new Worker(blobUrl, { type: "module" });
  // The module graph is fetched on start; the blob URL can go right away.
  setTimeout(() => URL.revokeObjectURL(blobUrl), 30_000);
  return worker;
};

export function createBrowserKernel(
  urls: BrowserKernelUrls,
  workerFactory: WorkerFactory = defaultWorkerFactory,
): BrowserKernel {
  let worker: WorkerLike | null = null;
  let nextId = 1;
  const pending = new Map<number, Pending>();

  const failAll = (err: Error) => {
    for (const p of pending.values()) p.reject(err);
    pending.clear();
  };

  const ensureWorker = (): WorkerLike => {
    if (worker) return worker;
    const w = workerFactory(urls.workerUrl);
    w.addEventListener("message", (event: MessageEvent) => {
      const msg = event.data as
        | { type: "progress"; id: number; phase: BrowserKernelPhase }
        | { type: "result"; id: number; mesh: SerializedMeshPayload; kernelVersion: string; timings: BrowserBuildResult["timings"] }
        | { type: "error"; id: number; message: string };
      const p = msg && pending.get(msg.id);
      if (!p) return;
      if (msg.type === "progress") {
        p.onPhase?.(msg.phase);
      } else if (msg.type === "result") {
        pending.delete(msg.id);
        p.resolve({ mesh: msg.mesh, kernelVersion: msg.kernelVersion, timings: msg.timings });
      } else if (msg.type === "error") {
        pending.delete(msg.id);
        p.reject(new Error(`browser kernel: ${msg.message}`));
      }
    });
    w.addEventListener("error", (event: Event) => {
      const message = (event as ErrorEvent).message || "worker failed to load";
      failAll(new Error(`browser kernel: ${message}`));
      // A broken worker is dropped; the next build makes a fresh one.
      worker?.terminate();
      worker = null;
    });
    worker = w;
    return w;
  };

  return {
    build(dag, opts = {}) {
      return new Promise<BrowserBuildResult>((resolve, reject) => {
        if (opts.signal?.aborted) {
          reject(new DOMException("Aborted", "AbortError"));
          return;
        }
        let w: WorkerLike;
        try {
          w = ensureWorker();
        } catch (err) {
          reject(err instanceof Error ? err : new Error(String(err)));
          return;
        }
        const id = nextId++;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const done = () => {
          if (timer) clearTimeout(timer);
        };
        pending.set(id, {
          resolve: (r) => {
            done();
            resolve(r);
          },
          reject: (e) => {
            done();
            reject(e);
          },
          onPhase: opts.onPhase,
        });
        if (opts.timeoutMs) {
          timer = setTimeout(() => {
            if (!pending.has(id)) return;
            pending.delete(id);
            // OCCT can't be interrupted: drop the worker so the next build
            // doesn't queue behind a runaway compile.
            w.terminate();
            if (worker === w) worker = null;
            failAll(new Error("browser kernel: superseded by a timed-out build"));
            reject(new Error(`browser kernel: build exceeded ${opts.timeoutMs} ms`));
          }, opts.timeoutMs);
        }
        // Aborts only detach the caller; the worker finishes (its result warms
        // the part cache for the next parameter change).
        opts.signal?.addEventListener(
          "abort",
          () => {
            if (!pending.has(id)) return;
            pending.delete(id);
            done();
            reject(new DOMException("Aborted", "AbortError"));
          },
          { once: true },
        );
        w.postMessage({ type: "build", id, dag, wasmUrl: urls.wasmUrl, fontUrl: urls.fontUrl });
      });
    },
    terminate() {
      failAll(new Error("browser kernel terminated"));
      worker?.terminate();
      worker = null;
    },
  };
}
