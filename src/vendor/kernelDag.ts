/**
 * The DAG a kernel compiles, and the one every mesh cache key is computed on
 * (cadbuildr/monorepo#2178): `library` stamps removed. They are provenance
 * metadata (a `LibraryRef` per library component), carry no geometry, and
 * older kernels don't know the type (#1608).
 *
 * Dependency-free on purpose: the public SDK mirror copies this file next to
 * meshCacheKey.ts and canonicalJson.ts.
 */
export const LIBRARY_DEP = "library";

type DagLike = { DAG: Record<string, { deps: Record<string, unknown> }> };

/** Removes `library` deps from every node. Returns the same object when there is none. */
export function stripLibraryRefs<T extends DagLike>(dag: T): T {
  let next: DagLike["DAG"] | null = null;
  for (const [id, node] of Object.entries(dag.DAG)) {
    if (node.deps?.[LIBRARY_DEP] === undefined) continue;
    next ??= { ...dag.DAG };
    const deps = { ...node.deps };
    delete deps[LIBRARY_DEP];
    next[id] = { ...node, deps };
  }
  return next ? { ...dag, DAG: next } : dag;
}
