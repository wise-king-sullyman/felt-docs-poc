import { createCentralApp } from './app.ts';
import { runBootstrap, BootstrapError } from './bootstrap.ts';
import { createWorkerStores } from './stores.ts';
import seed from './artifacts.generated.json';

/**
 * Worker entry. The app (and its bootstrap) initializes lazily on the first
 * request after a (re)start — restarting `wrangler dev` re-runs the
 * bootstrap, i.e. restart is the rebuild.
 *
 * Env:
 *  - DOCS               — KV namespace (registry + bundle persistence)
 *  - FELT_INGEST_KEY    — API key for POST /api/registry
 *  - FELT_BOOTSTRAP_PULL — 'false' to serve the bundled seed without pulling
 *  - FELT_STRICT_BUILD   — '1' to fail the boot on any producer failure
 */

export interface Env {
  DOCS?: KVLike;
  FELT_INGEST_KEY?: string;
  FELT_BOOTSTRAP_PULL?: string;
  FELT_STRICT_BUILD?: string;
}

/** The subset of Workers KV the central API uses. */
export interface KVLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
}

type App = ReturnType<typeof createCentralApp>;
let appPromise: Promise<App> | null = null;

async function init(env: Env): Promise<App> {
  const stores = createWorkerStores((env.DOCS ?? memoryKv()) as KVLike);
  const pull = env.FELT_BOOTSTRAP_PULL !== 'false';
  const strict = env.FELT_STRICT_BUILD === '1';
  try {
    const result = await runBootstrap(stores, { strict, pull, seed: seed as never });
    if (result.partial) {
      console.warn(`[bootstrap] serving a partial bundle: ${result.failures.map((f) => f.id).join(', ')} failed`);
    }
    return createCentralApp({ stores, bundle: result.bundle });
  } catch (error) {
    // A Worker cannot exit; fall back to the last-known-good bundle (KV or
    // the bundled seed) with a loud log. Strict failure exits properly under
    // the node entry (npm run start).
    console.error(`[bootstrap] failed:\n${error instanceof Error ? error.message : error}`);
    const stored = await stores.bundle.get();
    return createCentralApp({ stores, bundle: (stored ?? seed) as never });
  }
}

/** Minimal in-KV fallback for environments without a DOCS binding. */
function memoryKv(): KVLike {
  const map = new Map<string, string>();
  return {
    async get(key) {
      return map.get(key) ?? null;
    },
    async put(key, value) {
      map.set(key, value);
    },
  };
}

export default {
  fetch(request: Request, env: Env): Response | Promise<Response> {
    appPromise ??= init(env);
    return appPromise.then((app) => app.fetch(request, env));
  },
};
