/**
 * Tier 3 compute: POST the DAG to kernel-api. Extracted unchanged from the
 * pre-#2178 `useCadbuildrRender` (warm retry over cold starts). Works without
 * a token for public projects (kernel-api's anonymous, rate-limited tier).
 */
import type { SerializedMeshPayload } from "./useCadbuildrRender";

const MAX_RENDER_ATTEMPTS = 2;
const RENDER_RETRY_DELAY_MS = 1500;

const delay = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        reject(new DOMException("Aborted", "AbortError"));
      },
      { once: true },
    );
  });

export interface ServerRenderArgs {
  baseUrl: string;
  sessionToken?: string;
  fetchImpl: typeof fetch;
  dag: unknown;
  signal?: AbortSignal;
}

export async function renderOnServer(
  args: ServerRenderArgs,
): Promise<{ mesh: SerializedMeshPayload; requestId: string | undefined }> {
  const url = `${args.baseUrl.replace(/\/$/, "")}/v1/kernels/replicad/render`;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (args.sessionToken) headers["authorization"] = `Bearer ${args.sessionToken}`;
  const body = JSON.stringify({ dag: args.dag, format: "json", kernel: "replicad" });
  // Called as a plain function: a raw `window.fetch` invoked as a method of
  // `args` throws "Illegal invocation".
  const fetchImpl = args.fetchImpl;

  for (let attempt = 1; ; attempt++) {
    const lastAttempt = attempt >= MAX_RENDER_ATTEMPTS;
    let response: Response;
    try {
      response = await fetchImpl(url, { method: "POST", headers, body, signal: args.signal });
    } catch (cause) {
      // A bare fetch rejection (TypeError) is a dropped connection: retry once.
      if (!lastAttempt && cause instanceof TypeError) {
        await delay(RENDER_RETRY_DELAY_MS, args.signal);
        continue;
      }
      throw cause;
    }
    const requestId = response.headers.get("x-request-id") ?? undefined;
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      // 5xx / 408 are transient (cold start, gateway timeout): retry once.
      if (!lastAttempt && (response.status >= 500 || response.status === 408)) {
        await delay(RENDER_RETRY_DELAY_MS, args.signal);
        continue;
      }
      throw new Error(`kernel-api render failed (${response.status}): ${text.slice(0, 200)}`);
    }
    const json = (await response.json()) as { format?: string; mesh?: SerializedMeshPayload };
    if (json.format !== "json" || !json.mesh) {
      throw new Error("kernel-api response is missing the JSON mesh payload.");
    }
    return { mesh: json.mesh, requestId };
  }
}
