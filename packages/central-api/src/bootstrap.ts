import { Artifact, ArtifactsBundle, FORMAT_VERSION, ProducerId, mergeArtifacts } from '@felt/contract';
import type { ArtifactsBundle as Bundle } from '@felt/contract';
import { fetchArtifact } from '@felt/api/client';
import type { Stores } from './stores.ts';

/**
 * Bootstrap: what the central API does on every start. This is the rebuild —
 * there is no rebuild endpoint; restarting the API re-runs this.
 *
 *  1. Load the registry of producers (they registered themselves).
 *  2. Fetch each producer's artifact over HTTP.
 *  3. Validate against the contract; merge in deterministic producer-id order.
 *  4. Store the merged bundle and return it.
 *
 * Failure semantics:
 *  - Lenient by default: unreachable/invalid producers are logged and
 *    skipped; the API serves a partial bundle.
 *  - Strict (FELT_STRICT_BUILD=1): any producer failure aborts the boot.
 *  - Zero successful producers: serve the last-known-good bundle (stored or
 *    seed) with a loud warning; fail only when there is no content to serve.
 *    The build chain sets FELT_STRICT_BUILD=1 under CI, where staleness
 *    should break the build rather than mask it.
 */

export interface ProducerFailure {
  id: string;
  url: string;
  error: string;
}

export class BootstrapError extends Error {
  constructor(public failures: ProducerFailure[]) {
    super(failures.map((f) => `${f.id} (${f.url}): ${f.error}`).join('\n'));
    this.name = 'BootstrapError';
  }
}

export interface BootstrapOptions {
  strict: boolean;
  /** Set false to serve the stored/seed bundle without pulling. */
  pull: boolean;
  /** Last-known-good bundle bundled with the Worker / written by the chain. */
  seed: Bundle;
}

export interface BootstrapResult {
  bundle: Bundle;
  pulled: boolean;
  /** True when the seed/stored bundle was served instead of pulling. */
  usedSeed: boolean;
  partial: boolean;
  failures: ProducerFailure[];
}

export async function runBootstrap(stores: Stores, options: BootstrapOptions): Promise<BootstrapResult> {
  const serveStored = async (): Promise<BootstrapResult> => {
    const stored = await stores.bundle.get();
    return {
      bundle: stored ?? options.seed,
      pulled: false,
      usedSeed: !stored,
      partial: false,
      failures: [],
    };
  };

  if (!options.pull) return serveStored();

  const registry = await stores.registry.list();
  if (registry.length === 0) {
    // Nothing registered yet — serve the last-known-good bundle.
    return serveStored();
  }

  // Deterministic merge order regardless of registration order.
  const order = ProducerId.options;
  const entries = [...registry].sort(
    (a, b) => order.indexOf(a.id as never) - order.indexOf(b.id as never),
  );

  const failures: ProducerFailure[] = [];
  const artifacts = [];
  for (const entry of entries) {
    try {
      const raw = await fetchArtifact(entry.url);
      const parsed = Artifact.safeParse(raw);
      if (!parsed.success) {
        const issues = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
        throw new Error(`artifact failed contract validation: ${issues}`);
      }
      artifacts.push(parsed.data);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push({ id: entry.id, url: entry.url, error: message });
      console.warn(`[bootstrap] producer "${entry.id}" failed: ${message}`);
    }
  }

  if (failures.length > 0 && options.strict) {
    throw new BootstrapError(failures);
  }

  if (artifacts.length === 0) {
    // No producer could be reached. Serve the last-known-good bundle if one
    // exists (loudly — this is stale content, not a fresh pull); otherwise
    // there is nothing valid to serve and the boot fails.
    const stored = await stores.bundle.get();
    const fallback = stored && stored.docs.length > 0 ? stored : options.seed;
    if (fallback.docs.length > 0) {
      console.warn(
        `[bootstrap] no producers reachable (${failures.map((f) => f.id).join(', ')}) — serving the last-known-good bundle`,
      );
      return {
        bundle: fallback,
        pulled: false,
        usedSeed: fallback === options.seed,
        partial: true,
        failures,
      };
    }
    throw new BootstrapError(failures);
  }

  const conflicts: string[] = [];
  const docs = mergeArtifacts(artifacts, (c) => conflicts.push(`${c.doc} tab=${c.tab}: ${c.message}`));
  for (const conflict of conflicts) console.warn(`[bootstrap] merge conflict: ${conflict}`);

  const bundle = ArtifactsBundle.parse({
    formatVersion: FORMAT_VERSION,
    generatedAt: new Date().toISOString(),
    producers: artifacts.map((a) => a.producer),
    docs,
  });
  await stores.bundle.set(bundle);

  return { bundle, pulled: true, usedSeed: false, partial: failures.length > 0, failures };
}
