# @cadbuildr/sdk-react

React SDK for embedding CADbuildr-authored configurators on partner storefronts.

The SDK ships:

- `CadbuildrProvider` — context provider that wires a kernel-api session token,
  project id, and `KernelApiClient`.
- `CadbuildrViewer` — a `<Canvas>` component (React Three Fiber) that consumes a
  DAG and renders the resulting STL mesh. Pass `showTree` to overlay an assembly
  tree with per-node show/hide toggles, and `defaultHiddenNodeNames` to start
  with whole sub-assemblies hidden (e.g. `["components"]` to show a bare PCB).
  Shows a loading wheel while a render is in flight (`showLoadingOverlay`, on by
  default; pass `loading` to extend it over your own bootstrap). Cold-start 5xx /
  network errors are retried once automatically.
- `CadbuildrLoadingOverlay` — the standalone loading wheel (self-contained SVG,
  no CSS/deps), if you want it outside the viewer.
- `CadbuildrPartsTree` — the standalone assembly tree (show/hide per node), if
  you want to place it outside the viewer. Helpers `buildPartsTree`,
  `isInstanceVisible`, etc. are exported for custom scenes.
- `CadbuildrParameterForm` — a generic parameter UI driven by the project's
  `parameter_ui` schema.
- `useCadbuildrRender(dag)` hook — manual control for partners that want to
  drive their own rendering.

It builds on top of [`@cadbuildr/cad-kernel-r3f`](https://github.com/cadbuildr/cad-kernel-r3f)
(STL rendering) and the hosted CADbuildr kernel-api at
`https://kernel-api.cadbuildr.com` (or your own deployment).

## Where meshes come from

Since 0.6, `CadbuildrViewer` gets each mesh from the fastest source that has it:

1. **Pre-built artifact.** Pass `artifactManifest` (the project's published
   `cadbuildr/manifest.json`, absolute or page-relative) and the default
   configuration shows from a static file before any DAG or kernel loads.
2. **Shared cache.** The SDK hashes the DAG and asks kernel-api for that key
   with a plain `GET /v1/meshes/<key>`.
3. **The visitor's browser.** On a miss, the mesh is built in a Web Worker
   with the same kernel build kernel-api runs (about 5 MB, downloaded once and
   cached by the browser). Parameter changes rebuild only the parts that changed.
4. **kernel-api compute.** Only for very large assemblies, when the browser
   cannot build, or with `renderStrategy="server"`.

Public projects need no key. `onRender` reports which source served the mesh
(`tier`), the `cacheKey`, `timings` and any `fallbackReason`. Provider options:
`renderStrategy`, `browserKernel` (`false` disables browser builds),
`heavyNodeThreshold`, `browserTimeoutMs`.

## Install

```sh
npm install @cadbuildr/sdk-react @cadbuildr/cad-kernel-r3f @react-three/fiber @react-three/drei three react react-dom
```

## Quick start

```tsx
import { CadbuildrProvider, CadbuildrViewer } from "@cadbuildr/sdk-react";

export function App() {
  return (
    <CadbuildrProvider>
      <CadbuildrViewer
        artifactManifest="./cadbuildr/manifest.json"
        dag={myDag}
      />
    </CadbuildrProvider>
  );
}
```

For a higher render quota, pass `sessionToken` (or `keyId`). Session tokens are short-lived `cbv1.*` JWTs minted by the CADbuildr hub from
a partner SDK key (`cbsdk_*`). See the hub's `/api/v1/sdk/session-tokens`
endpoint and the `Settings → SDK partner keys` admin UI.

## License

MIT
