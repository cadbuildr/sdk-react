// The shared Tier 2/Tier 3 mesh cache key (cadbuildr/monorepo#2178). One
// implementation, in @buildr/dag-utils, used by kernel-api and by this SDK.
// The public mirror sync copies dag-utils' meshCacheKey.ts + canonicalJson.ts
// (+ kernelDag.ts) into src/vendor/ and rewrites these imports.
export { meshCacheKey, MESH_CACHE_KEY_VERSION } from "./vendor/meshCacheKey";
export type { MeshCacheKeyInput } from "./vendor/meshCacheKey";
export { serialize as canonicalJsonSerialize } from "./vendor/canonicalJson";
export { stripLibraryRefs } from "./vendor/kernelDag";
