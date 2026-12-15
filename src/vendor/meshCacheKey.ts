/**
 * The content-addressed mesh cache key, shared by kernel-api (Tier 3) and the
 * browser SDK (Tier 2) — cadbuildr/monorepo#2178.
 *
 * key = "v2:" + sha256( kernel | kernelVersion | canonical(meshConfig ?? null) | canonical(dag) )
 *
 * The bytes hashed are identical to kernel-api's original `makeMeshCacheKey`,
 * so keys already stored in its Redis L2 stay valid. This version uses
 * WebCrypto (`crypto.subtle.digest`), which exists in Node >= 20 and every
 * browser, so the SDK and the server compute the same key from the same code.
 *
 * This file only imports `./canonicalJson`. The public SDK mirror copies the
 * two files verbatim, so keep it free of other dependencies.
 */
import { serialize as canonicalJsonSerialize } from "./canonicalJson";

export const MESH_CACHE_KEY_VERSION = "v2";

export interface MeshCacheKeyInput {
  /** Kernel id, e.g. `"replicad"`. */
  kernel: string;
  /** Version of the kernel package that tessellates (kernel-replicad's package.json version). */
  kernelVersion: string;
  /** Mesh config passed to the kernel (`null`/`undefined` = kernel defaults). */
  meshConfig?: unknown;
  /** The DAG being rendered. */
  dag: unknown;
}

/** The exact string that gets hashed. Exposed for tests and debugging. */
export function meshCacheKeyPreimage(input: MeshCacheKeyInput): string {
  return [
    input.kernel,
    input.kernelVersion,
    canonicalJsonSerialize(input.meshConfig ?? null),
    canonicalJsonSerialize(input.dag ?? null),
  ].join("|");
}

function toHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}

/** Computes the mesh cache key. Async because WebCrypto digests are async. */
export async function meshCacheKey(input: MeshCacheKeyInput): Promise<string> {
  const subtle = (globalThis as { crypto?: { subtle?: SubtleCrypto } }).crypto?.subtle;
  if (!subtle) {
    throw new Error("meshCacheKey: WebCrypto (crypto.subtle) is not available in this runtime");
  }
  const data = new TextEncoder().encode(meshCacheKeyPreimage(input));
  const digest = await subtle.digest("SHA-256", data);
  return `${MESH_CACHE_KEY_VERSION}:${toHex(digest)}`;
}
