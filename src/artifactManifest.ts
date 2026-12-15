/**
 * Tier 1 (cadbuildr/monorepo#2178): a project's pre-built configurations,
 * produced at publish time. The page loads a static file instead of building.
 *
 * Manifest v1 (defined by the cadbuildr.io publish step), first hosted at
 * `https://<owner>--<name>.cadbuildr.io/cadbuildr/manifest.json`. Every `url`
 * is relative to the manifest's own URL. Unknown fields and artifact kinds are
 * ignored; within v1 fields are only added, never renamed.
 */
import { canonicalJsonSerialize } from "./meshCacheKey";
import type { SerializedMeshPayload } from "./useCadbuildrRender";

export interface ArtifactFile {
  url: string;
  format?: string;
  bytes?: number;
  sha256?: string;
}

export interface ArtifactEntry {
  id: string;
  title?: string;
  /** Parameter values the artifacts were built with. */
  params?: Record<string, unknown>;
  kernel?: string;
  /** Version of `kernel` that built the mesh; null when unknown. */
  kernelVersion?: string | null;
  /** Shared mesh cache key of `dag` (`v2:<hex>`); null when unknown. */
  meshCacheKey?: string | null;
  artifacts: {
    /** Always present: kernel-api render JSON (`{store, partInstances}`). */
    mesh: ArtifactFile;
    dag?: ArtifactFile;
    paramsSchema?: ArtifactFile;
    glb?: ArtifactFile;
    step?: ArtifactFile;
    thumbnail?: ArtifactFile;
    [kind: string]: ArtifactFile | undefined;
  };
}

export interface ArtifactManifest {
  version: number;
  project?: string;
  commit?: string;
  builtAt?: string;
  /** Id of the entry shown by default. */
  default?: string;
  entries: ArtifactEntry[];
}

/** Picks an entry: the requested id, else the manifest default, else the first. */
export function pickArtifactEntry(manifest: ArtifactManifest, entryId?: string): ArtifactEntry | null {
  const entries = manifest.entries ?? [];
  const id = entryId ?? manifest.default;
  return entries.find((e) => e.id === id) ?? (entryId ? null : entries[0] ?? null);
}

/** Loads a manifest by URL (or passes an object through); artifact URLs come back absolute. */
export async function loadArtifactManifest(
  source: string | ArtifactManifest,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<ArtifactManifest> {
  if (typeof source !== "string") return source;
  const res = await fetchImpl(source, { method: "GET", credentials: "omit", signal });
  if (!res.ok) throw new Error(`artifact manifest ${source} failed (${res.status})`);
  const manifest = (await res.json()) as ArtifactManifest;
  if (!manifest || typeof manifest !== "object" || !Array.isArray(manifest.entries)) {
    throw new Error(`artifact manifest ${source} has no "entries"`);
  }
  if (manifest.version !== 1) throw new Error(`artifact manifest version ${manifest.version} is not supported`);
  // A page-relative source (`./cadbuildr/manifest.json`) resolves against the page.
  const base = new URL(source, globalThis.location?.href).toString();
  return {
    ...manifest,
    entries: manifest.entries
      .filter((e) => e?.artifacts?.mesh?.url)
      .map((e) => {
        const artifacts: ArtifactEntry["artifacts"] = { ...e.artifacts };
        for (const [kind, file] of Object.entries(e.artifacts)) {
          if (file?.url) artifacts[kind] = { ...file, url: new URL(file.url, base).toString() };
        }
        return { ...e, artifacts };
      }),
  };
}

/** True when `params` equal the entry's build params (key order ignored). */
export function paramsMatch(entry: ArtifactEntry, params: Record<string, unknown> | undefined): boolean {
  if (!entry.params || !params) return false;
  try {
    return canonicalJsonSerialize(entry.params) === canonicalJsonSerialize(params);
  } catch {
    return false;
  }
}

/** Fetches an entry's mesh. */
export async function fetchArtifactMesh(
  entry: ArtifactEntry,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<SerializedMeshPayload> {
  const file = entry.artifacts.mesh;
  if (file.format && file.format !== "kernel-json" && file.format !== "json") {
    throw new Error(`unsupported artifact mesh format: ${file.format}`);
  }
  const res = await fetchImpl(file.url, { method: "GET", credentials: "omit", signal });
  if (!res.ok) throw new Error(`artifact mesh failed (${res.status})`);
  return unwrapMesh(await res.json());
}

/** Accepts a bare `{store, partInstances}` or a kernel-api `{format:"json", mesh}` envelope. */
export function unwrapMesh(body: unknown): SerializedMeshPayload {
  const b = body as { mesh?: SerializedMeshPayload; store?: unknown };
  if (b && typeof b === "object") {
    if (b.mesh && typeof b.mesh === "object" && "store" in b.mesh) return b.mesh;
    if (b.store && typeof b.store === "object") return b as SerializedMeshPayload;
  }
  throw new Error("payload is not a CADbuildr JSON mesh");
}
