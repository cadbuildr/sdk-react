"use client";

import React from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { Bounds, OrbitControls, useBounds } from "@react-three/drei";
import * as THREE from "three";

import type { KernelDag } from "@cadbuildr/cad-kernel-r3f";

import { CadbuildrLoadingOverlay } from "./CadbuildrLoadingOverlay";
import { CadbuildrPartsTree } from "./CadbuildrPartsTree";
import type { ParameterValueMap } from "./CadbuildrParameterForm";
import { MeshGroup } from "./MeshGroup";
import { buildPartsTree, collectNodeIdsByName } from "./partsTree";
import { substituteParameterInputs } from "./parameterSubstitution";
import type { ArtifactManifest } from "./artifactManifest";
import type { RenderPhase, RenderStrategy, RenderTier } from "./renderPipeline";
import { useCadbuildrRender, type RenderStatus } from "./useCadbuildrRender";

const PHASE_LABELS: Record<RenderPhase, string> = {
  artifact: "Loading model…",
  "cache-lookup": "Loading model…",
  "kernel-download": "Loading the CAD kernel…",
  "browser-build": "Building in your browser…",
  server: "Building on the server…",
};

const DEFAULT_BG = "#0e131c";
const DEFAULT_HEMI_GROUND = "#2a2110";
const DEFAULT_GRID_MAJOR = "#3a4252";
const DEFAULT_GRID_MINOR = "#272d39";
const DEFAULT_SCENE_POSITION: [number, number, number] = [0, 0, 0];
const DEFAULT_CAD_Z_UP_TO_Y_UP: [number, number, number] = [-Math.PI / 2, 0, 0];

/**
 * Inside `<Bounds>`: frame the model from `direction` (the configured camera
 * position, read as a view direction) around the model's own centre. Bounds
 * fits along the camera's current direction to the centre, so without this a
 * model taller than the default camera height is framed from under the floor.
 * A passive effect: Bounds' group ref is attached by then (it is not yet in a
 * child's layout effect). The camera is placed directly, so every later
 * `observe` refit keeps this direction.
 */
function FitFromDirection({ direction }: { direction: [number, number, number] }): null {
  const bounds = useBounds();
  const camera = useThree((state) => state.camera);
  const controls = useThree((state) => state.controls) as unknown as {
    target: THREE.Vector3;
    update: () => void;
  } | null;
  React.useEffect(() => {
    const { box, center, distance } = bounds.refresh().getSize();
    if (box.isEmpty() || !(distance > 0)) return;
    const dir = new THREE.Vector3(...direction);
    if (dir.lengthSq() === 0) dir.set(1, 1, 1);
    camera.position.copy(center).addScaledVector(dir.normalize(), distance);
    camera.lookAt(center);
    if (controls?.target) {
      controls.target.copy(center);
      controls.update();
    }
    bounds.refresh().reset();
    // Once per mount: the parent remounts <Bounds> on every new mesh.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/**
 * Imperatively re-aim the camera whenever the `position`/`target` *values*
 * change — e.g. when the parent switches to a part of a different scale. This
 * lets a single persistent `<Canvas>` reframe per selection without remounting
 * (remounting drops the WebGL context). User orbiting between changes is left
 * untouched because the values are stable while a model is selected.
 */
function CameraSync({
  position,
  target,
}: {
  position: [number, number, number];
  target: [number, number, number];
}): null {
  const camera = useThree((state) => state.camera);
  const controls = useThree((state) => state.controls) as
    | { target: { set: (x: number, y: number, z: number) => void }; update: () => void }
    | null;
  React.useEffect(() => {
    camera.position.set(position[0], position[1], position[2]);
    if (controls) {
      controls.target.set(target[0], target[1], target[2]);
      controls.update();
    } else {
      camera.lookAt(target[0], target[1], target[2]);
    }
    // Re-run on value changes (not array identity) so callers can pass fresh tuples.
  }, [camera, controls, position[0], position[1], position[2], target[0], target[1], target[2]]);
  return null;
}

export interface CadbuildrViewerProps {
  /** Pre-built DAG to render. Mutually exclusive with `dagTemplate`. */
  dag?: KernelDag | null;
  /**
   * Frozen DAG template with `{ __cadbuildr_param__: "<id>" }` markers in
   * place of partner-tunable primitive values. Substituted at render time
   * using `parameters` so the browser never has to load Pyodide.
   */
  dagTemplate?: KernelDag | null;
  /** Parameter values applied to `dagTemplate`. Ignored when `dag` is set. */
  parameters?: ParameterValueMap;
  /**
   * The project's pre-built artifact manifest (URL or object), Tier 1 of
   * cadbuildr/monorepo#2178. Shown immediately, before any DAG exists, and
   * reused whenever the parameters match the published defaults.
   */
  artifactManifest?: string | ArtifactManifest | null;
  /** Manifest entry to show (default: the manifest's `default` entry). */
  artifactEntry?: string;
  /** Overrides the provider's `renderStrategy` for this viewer. */
  renderStrategy?: RenderStrategy;
  /** Three.js camera position (default `[220, 140, 220]`). */
  cameraPosition?: [number, number, number];
  /** Field of view in degrees (default `42`). */
  fov?: number;
  /** Scene background color (default dark blue-grey). */
  background?: string;
  /** Show grid + axes helpers (default `true`). */
  showHelpers?: boolean;
  /**
   * Render the assembly tree (show/hide per node) as an overlay inside the
   * viewer. Defaults to `false`.
   */
  showTree?: boolean;
  /** Which side to dock the tree overlay on (default `"right"`). */
  treeSide?: "left" | "right";
  /** Heading shown above the tree (default `"Assembly"`). */
  treeTitle?: string;
  /**
   * Display-names of tree nodes that start hidden on every new model. Use
   * `["components"]` so boards render bare and the population is revealed via
   * the tree — the default behavior for PCB boards. Default `[]`.
   */
  defaultHiddenNodeNames?: string[];
  /** Notified when the hidden-node set changes (node ids). */
  onVisibilityChange?: (hiddenNodeIds: string[]) => void;
  /** Render every part semi-transparent so interior geometry stays visible. Default `false`. */
  xray?: boolean;
  /**
   * Frame the camera on the visible geometry whenever the model or the
   * hidden-node set changes. Default `false` (the camera stays at
   * `cameraPosition`).
   */
  autoFit?: boolean;
  /**
   * Show a loading wheel over the canvas while a render is in flight. Default
   * `true` — so SDK consumers get a sensible loading state for free.
   */
  showLoadingOverlay?: boolean;
  /**
   * Force the loading wheel on even when no render is running — e.g. while the
   * host is still bootstrapping Pyodide and hasn't produced a DAG yet. OR-ed
   * with the internal render-in-flight state.
   */
  loading?: boolean;
  /** Caption under the loading wheel. Default: what the render is doing ("Building in your browser…"). */
  loadingLabel?: string;
  /** Notified when a render finishes successfully. `tier` says where the mesh came from. */
  onRender?: (meta: {
    status: RenderStatus;
    requestId: string | undefined;
    tier?: RenderTier;
    cacheKey?: string;
    timings?: { totalMs: number; kernelInitMs?: number; compileMs?: number };
    fallbackReason?: string;
  }) => void;
  /** Notified on render errors. */
  onError?: (error: Error) => void;
  /** Override the inner mesh group's position. */
  meshPosition?: [number, number, number];
  /** Override the inner mesh group's rotation (default rotates CAD Z-up to scene Y-up). */
  meshRotation?: [number, number, number];
}

export function CadbuildrViewer({
  dag,
  dagTemplate,
  parameters,
  artifactManifest,
  artifactEntry,
  renderStrategy,
  cameraPosition = [220, 140, 220],
  fov = 42,
  background = DEFAULT_BG,
  showHelpers = true,
  showTree = false,
  treeSide = "right",
  treeTitle = "Assembly",
  defaultHiddenNodeNames,
  showLoadingOverlay = true,
  loading = false,
  loadingLabel,
  onVisibilityChange,
  xray = false,
  autoFit = false,
  onRender,
  onError,
  meshPosition = DEFAULT_SCENE_POSITION,
  meshRotation = DEFAULT_CAD_Z_UP_TO_Y_UP,
}: CadbuildrViewerProps): React.ReactElement {
  const resolvedDag = React.useMemo<KernelDag | null>(() => {
    if (dag) return dag;
    if (dagTemplate && parameters) {
      return substituteParameterInputs(dagTemplate, parameters);
    }
    return null;
  }, [dag, dagTemplate, parameters]);

  const render = useCadbuildrRender({
    dag: resolvedDag,
    artifactManifest,
    artifactEntry,
    params: dag ? undefined : parameters,
    strategy: renderStrategy,
  });
  const { meshPayload, status, error, requestId, renderId, phase } = render;
  const renderRef = React.useRef(render);
  renderRef.current = render;

  const onRenderRef = React.useRef(onRender);
  const onErrorRef = React.useRef(onError);
  const onVisibilityChangeRef = React.useRef(onVisibilityChange);
  onRenderRef.current = onRender;
  onErrorRef.current = onError;
  onVisibilityChangeRef.current = onVisibilityChange;

  // --- visibility state (per-node hidden set) -------------------------------
  const [hidden, setHidden] = React.useState<ReadonlySet<string>>(() => new Set());
  const defaultHiddenKey = (defaultHiddenNodeNames ?? []).join("\u0000");

  // On every new model, reset hidden to the default-hidden node ids (matched by
  // display name). Toggling visibility doesn't refetch, so user choices stick
  // until the next model arrives.
  React.useEffect(() => {
    const names = defaultHiddenKey ? defaultHiddenKey.split("\u0000") : [];
    if (!meshPayload || names.length === 0) {
      setHidden(new Set());
      return;
    }
    const roots = buildPartsTree(meshPayload.partInstances);
    setHidden(new Set(collectNodeIdsByName(roots, names)));
  }, [meshPayload, defaultHiddenKey]);

  const onToggleNode = React.useCallback((nodeId: string) => {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  }, []);

  React.useEffect(() => {
    onVisibilityChangeRef.current?.([...hidden]);
  }, [hidden]);

  // Identity of the geometry on screen: a new render or a change in what is
  // hidden means the previous framing no longer applies.
  const fitKey = `${renderId}|${[...hidden].sort().join(",")}`;

  React.useEffect(() => {
    if (status !== "ready") return;
    const r = renderRef.current;
    onRenderRef.current?.({
      status,
      requestId,
      tier: r.tier,
      cacheKey: r.cacheKey,
      timings: r.timings,
      fallbackReason: r.fallbackReason,
    });
  }, [status, requestId, renderId]);

  React.useEffect(() => {
    if (status === "error" && error) onErrorRef.current?.(error);
  }, [status, error]);

  // A single persistent <Canvas> kept in a stable DOM position regardless of
  // `showTree`, so toggling the tree (or the parent switching modes) never
  // remounts it — remounting would drop the WebGL context.
  return (
    <div style={{ position: "relative", width: "100%", height: "100%" }}>
      <Canvas camera={{ position: cameraPosition, fov, near: 1, far: 50_000 }}>
        <color attach="background" args={[background]} />
        <ambientLight intensity={0.85} />
        <hemisphereLight intensity={0.32} color="#f4e8dc" groundColor={DEFAULT_HEMI_GROUND} />
        <directionalLight intensity={1.05} position={[20, 40, 25]} color="#fff5eb" />
        {showHelpers && (
          <>
            <gridHelper args={[320, 32, DEFAULT_GRID_MAJOR, DEFAULT_GRID_MINOR]} position={meshPosition} />
            <axesHelper args={[25]} position={meshPosition} />
          </>
        )}
        {meshPayload &&
          (autoFit ? (
            // Remounting on `fitKey` re-runs the fit: <Bounds> frames its
            // children once on mount, and `observe` only refits on resize.
            <Bounds key={fitKey} fit observe margin={1.2}>
              <MeshGroup
                meshPayload={meshPayload}
                position={meshPosition}
                rotation={meshRotation}
                hidden={hidden}
                xray={xray}
              />
              <FitFromDirection direction={cameraPosition} />
            </Bounds>
          ) : (
            <MeshGroup
              meshPayload={meshPayload}
              position={meshPosition}
              rotation={meshRotation}
              hidden={hidden}
              xray={xray}
            />
          ))}
        <OrbitControls makeDefault target={meshPosition} />
        {/* With autoFit, <Bounds> frames the model (FitFromDirection reads
            cameraPosition as the view direction); an absolute re-aim here
            would run after it and undo the fit. */}
        {!autoFit && <CameraSync position={cameraPosition} target={meshPosition} />}
      </Canvas>
      {showTree && meshPayload?.partInstances?.length ? (
        <div
          style={{
            position: "absolute",
            top: 12,
            bottom: 12,
            [treeSide]: 12,
            maxWidth: 260,
            display: "flex",
            flexDirection: "column",
            pointerEvents: "auto",
          }}
        >
          <CadbuildrPartsTree
            partInstances={meshPayload.partInstances}
            hidden={hidden}
            onToggle={onToggleNode}
            title={treeTitle}
          />
        </div>
      ) : null}
      {showLoadingOverlay && (loading || status === "loading") ? (
        <CadbuildrLoadingOverlay label={loadingLabel ?? (phase ? PHASE_LABELS[phase] : undefined)} />
      ) : null}
    </div>
  );
}
