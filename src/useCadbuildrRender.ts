"use client";

import React from "react";

import type { KernelDag } from "@cadbuildr/cad-kernel-r3f";

import { loadArtifactManifest, pickArtifactEntry, type ArtifactManifest } from "./artifactManifest";
import { useCadbuildrContext } from "./context";
import {
  resolveMesh,
  type RenderOutcome,
  type RenderPhase,
  type RenderStrategy,
  type RenderTier,
} from "./renderPipeline";

export type RenderStatus = "idle" | "loading" | "ready" | "error";

export interface ViewerMeshEntry {
  type: "mesh";
  data: {
    faces: unknown;
    color?: [number, number, number];
  };
}

export interface PartInstancePayload {
  hash: string;
  tf: number[];
  color?: [number, number, number];
  /** Stable instance id (kernel-assigned). */
  id?: string;
  /** Assembly path, e.g. `"pcb/components__689a/led__d4c0"`. Drives the tree. */
  path?: string;
  /** Display name of the leaf part, e.g. `"led"`. */
  name?: string;
}

export interface SerializedMeshPayload {
  store: Record<string, ViewerMeshEntry>;
  partInstances?: PartInstancePayload[];
}

export interface UseCadbuildrRenderResult {
  meshPayload: SerializedMeshPayload | null;
  status: RenderStatus;
  error: Error | null;
  /** kernel-api request id, set when the mesh came from server compute. */
  requestId: string | undefined;
  /** Which tier produced `meshPayload`: artifact, cache, browser or server. */
  tier: RenderTier | undefined;
  /** What the in-flight render is doing (for progress UI); undefined when idle. */
  phase: RenderPhase | undefined;
  /** Shared mesh cache key of the current DAG, when known. */
  cacheKey: string | undefined;
  /** Increments on every new mesh (use it to re-frame the camera). */
  renderId: number;
  /** Timings of the last render; `fallbackReason` says why a lower tier ran. */
  timings: RenderOutcome["timings"] | undefined;
  fallbackReason: string | undefined;
}

export interface UseCadbuildrRenderArgs {
  dag: KernelDag | null;
  /**
   * Tier 1: the project's pre-built artifact manifest (URL or object), e.g.
   * `https://<owner>--<name>.cadbuildr.io/cadbuildr/manifest.json`. Its mesh
   * shows before any DAG exists, and whenever the DAG matches the entry.
   */
  artifactManifest?: string | ArtifactManifest | null;
  /** Manifest entry id (default: the manifest's `default`, else its first entry). */
  artifactEntry?: string;
  /** Current parameter values: matched against the entry's build params when it carries no cache key. */
  params?: Record<string, unknown>;
  /** Overrides the provider's `renderStrategy`. */
  strategy?: RenderStrategy;
}

/**
 * Headless mesh resolver behind `<CadbuildrViewer>`, also exported for
 * partners who drive their own three.js scene. Tries, fastest first: the
 * pre-built artifact, the shared kernel-api cache, a build in the browser,
 * then kernel-api compute (cadbuildr/monorepo#2178).
 */
export function useCadbuildrRender({
  dag,
  artifactManifest,
  artifactEntry,
  params,
  strategy,
}: UseCadbuildrRenderArgs): UseCadbuildrRenderResult {
  const ctx = useCadbuildrContext();
  const { fetchImpl, runKernelExclusive, renderDeps, renderStrategy, heavyNodeThreshold, browserTimeoutMs } = ctx;
  const [state, setState] = React.useState<Omit<UseCadbuildrRenderResult, "phase">>({
    meshPayload: null,
    status: "idle",
    error: null,
    requestId: undefined,
    tier: undefined,
    cacheKey: undefined,
    renderId: 0,
    timings: undefined,
    fallbackReason: undefined,
  });
  const [phase, setPhase] = React.useState<RenderPhase | undefined>(undefined);

  // Tier 1 manifest, loaded once per source.
  const [manifest, setManifest] = React.useState<ArtifactManifest | null>(
    artifactManifest && typeof artifactManifest === "object" ? artifactManifest : null,
  );
  const [manifestSettled, setManifestSettled] = React.useState<boolean>(typeof artifactManifest !== "string");
  React.useEffect(() => {
    if (!artifactManifest) {
      setManifest(null);
      setManifestSettled(true);
      return;
    }
    if (typeof artifactManifest === "object") {
      setManifest(artifactManifest);
      setManifestSettled(true);
      return;
    }
    const controller = new AbortController();
    setManifestSettled(false);
    loadArtifactManifest(artifactManifest, fetchImpl, controller.signal).then(
      (m) => {
        setManifest(m);
        setManifestSettled(true);
      },
      () => {
        // No artifact: the other tiers still render.
        if (controller.signal.aborted) return;
        setManifest(null);
        setManifestSettled(true);
      },
    );
    return () => controller.abort();
  }, [artifactManifest, fetchImpl]);

  const effectiveStrategy = strategy ?? renderStrategy;
  const entry = React.useMemo(
    () => (manifest ? pickArtifactEntry(manifest, artifactEntry) : null),
    [manifest, artifactEntry],
  );
  // Params by value, so a fresh-but-equal object doesn't re-render.
  const paramsKey = params ? JSON.stringify(params) : "";
  const stableParams = React.useMemo(() => params, [paramsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  React.useEffect(() => {
    if (!manifestSettled) return;
    if (!dag && !entry) {
      setState((s) => ({ ...s, meshPayload: null, status: "idle", error: null, requestId: undefined, tier: undefined }));
      setPhase(undefined);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    setState((s) => ({ ...s, status: "loading", error: null }));
    const run = () =>
      resolveMesh(
        {
          dag,
          artifact: entry,
          params: stableParams,
          strategy: effectiveStrategy,
          heavyNodeThreshold,
          browserTimeoutMs,
          signal: controller.signal,
          onPhase: (p) => {
            if (!cancelled) setPhase(p);
          },
        },
        renderDeps,
      );
    // Server compute keeps the provider-wide queue (single-worker kernel-api);
    // the other tiers don't need it.
    const exec = effectiveStrategy === "server" ? runKernelExclusive(run) : run();
    exec.then(
      (outcome) => {
        if (cancelled) return;
        setPhase(undefined);
        if (!outcome) {
          setState((s) => ({ ...s, meshPayload: null, status: "idle" }));
          return;
        }
        setState((s) => ({
          meshPayload: outcome.mesh,
          status: "ready",
          error: null,
          requestId: outcome.requestId,
          tier: outcome.tier,
          cacheKey: outcome.cacheKey,
          renderId: s.renderId + 1,
          timings: outcome.timings,
          fallbackReason: outcome.fallbackReason,
        }));
      },
      (cause: unknown) => {
        if (cancelled || (cause instanceof Error && cause.name === "AbortError")) return;
        setPhase(undefined);
        const err = cause instanceof Error ? cause : new Error(String(cause));
        setState((s) => ({ ...s, meshPayload: null, status: "error", error: err }));
      },
    );
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    dag,
    entry,
    stableParams,
    manifestSettled,
    effectiveStrategy,
    heavyNodeThreshold,
    browserTimeoutMs,
    renderDeps,
    runKernelExclusive,
  ]);

  return { ...state, phase };
}
