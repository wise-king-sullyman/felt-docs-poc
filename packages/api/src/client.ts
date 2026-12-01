/**
 * @felt/api/client — fetch-only clients (no server dependencies), safe to use
 * from node, Workers, or the browser.
 */

export interface ProducerRegistration {
  /** Contract producer id: "core" | "react" | "rhds". */
  id: string;
  /** Absolute URL of this producer's artifact (…/artifact.json). */
  url: string;
}

/** Register a producer's existence with the central API (control plane). */
export async function registerProducer(options: {
  baseUrl: string;
  apiKey?: string;
  registration: ProducerRegistration;
  timeoutMs?: number;
}): Promise<void> {
  const base = options.baseUrl.replace(/\/$/, '');
  const res = await fetch(`${base}/api/registry`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(options.apiKey ? { 'x-api-key': options.apiKey } : {}),
    },
    body: JSON.stringify(options.registration),
    signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
  });
  if (!res.ok) {
    throw new Error(`registration failed: POST ${base}/api/registry → ${res.status}`);
  }
}

/** Fetch a producer artifact (data plane, used by the central API at boot). */
export async function fetchArtifact(url: string, timeoutMs = 15_000): Promise<unknown> {
  const res = await fetch(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`GET ${url} → ${res.status}`);
  }
  return res.json();
}
