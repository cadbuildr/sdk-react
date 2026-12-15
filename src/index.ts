export { CadbuildrProvider, useCadbuildrContext } from "./context";
export type { CadbuildrContextValue, CadbuildrProviderProps } from "./context";

export { CadbuildrViewer } from "./CadbuildrViewer";
export type { CadbuildrViewerProps } from "./CadbuildrViewer";

export { CadbuildrPartsTree } from "./CadbuildrPartsTree";
export type { CadbuildrPartsTreeProps } from "./CadbuildrPartsTree";

export { CadbuildrLoadingOverlay } from "./CadbuildrLoadingOverlay";
export type { CadbuildrLoadingOverlayProps } from "./CadbuildrLoadingOverlay";

export {
  buildPartsTree,
  collectNodeIdsByName,
  isInstanceVisible,
  isNodeVisible,
  walkPartsTree,
} from "./partsTree";
export type { PartsTreeNode, PartsTreeNodeKind } from "./partsTree";

export { MeshGroup } from "./MeshGroup";
export type { MeshGroupProps } from "./MeshGroup";

export { useCadbuildrRender } from "./useCadbuildrRender";

// Tiered rendering (cadbuildr/monorepo#2178).
export {
  countDagNodes,
  DEFAULT_BROWSER_TIMEOUT_MS,
  DEFAULT_HEAVY_NODE_THRESHOLD,
  resolveMesh,
} from "./renderPipeline";
export type { RenderDeps, RenderOutcome, RenderPhase, RenderRequest, RenderStrategy, RenderTier } from "./renderPipeline";
export { fetchArtifactMesh, loadArtifactManifest, paramsMatch, pickArtifactEntry } from "./artifactManifest";
export type { ArtifactEntry, ArtifactFile, ArtifactManifest } from "./artifactManifest";
export { createBrowserKernel } from "./browserKernel";
export type { BrowserBuildResult, BrowserKernel, BrowserKernelUrls } from "./browserKernel";
export { fetchKernelInfo } from "./kernelInfo";
export type { KernelInfo } from "./kernelInfo";
export { meshCacheKey } from "./meshCacheKey";
export type {
  PartInstancePayload,
  RenderStatus,
  SerializedMeshPayload,
  UseCadbuildrRenderArgs,
  UseCadbuildrRenderResult,
  ViewerMeshEntry,
} from "./useCadbuildrRender";

export {
  CadbuildrParameterForm,
  defaultValuesForSchema,
} from "./CadbuildrParameterForm";
export type {
  BoolParameterSchema,
  CadbuildrParameterFormProps,
  ColorParameterSchema,
  EnumParameterSchema,
  FloatParameterSchema,
  IntParameterSchema,
  ParameterSchemaEntry,
  ParameterValue,
  ParameterValueMap,
  ProjectParameterSchema,
} from "./CadbuildrParameterForm";

export { createKernelExclusiveQueue } from "./kernelExclusiveQueue";

export {
  MissingParameterValueError,
  PARAM_MARKER_KEY,
  collectReferencedParameterIds,
  isParameterMarker,
  substituteParameterInputs,
} from "./parameterSubstitution";
export type { ParameterMarker } from "./parameterSubstitution";
