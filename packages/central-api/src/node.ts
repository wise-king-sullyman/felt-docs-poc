#!/usr/bin/env node
/**
 * Node entry for the central API — used by the build chain and local dev.
 *
 * On start (this is the rebuild): load the registry from .registry.json,
 * fetch each registered producer's artifact, validate + merge, store the
 * bundle, write the snapshot to src/artifacts.generated.json (the Worker's
 * bundled seed + test fixture), then serve.
 *
 * Env:
 *  - API_PORT            — port to serve on (default 8787)
 *  - FELT_REGISTRY_FILE  — registry persistence path (default .registry.json)
 *  - FELT_INGEST_KEY     — API key for POST /api/registry
 *  - FELT_BOOTSTRAP_PULL — 'false' to serve the snapshot without pulling
 *  - FELT_STRICT_BUILD   — '1' to exit non-zero on any producer failure
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { serveApp } from '@felt/api/node';
import { createCentralApp } from './app.ts';
import { runBootstrap } from './bootstrap.ts';
import { memoryBundleStore, type ProducerRegistrationEntry, type RegistryStore } from './stores.ts';
import { FORMAT_VERSION, type ArtifactsBundle } from '@felt/contract';

const root = resolve(import.meta.dirname, '..');
const port = Number(process.env.API_PORT ?? 8787);
const registryFile = process.env.FELT_REGISTRY_FILE ?? join(root, '.registry.json');
const strict = process.env.FELT_STRICT_BUILD === '1';
const pull = process.env.FELT_BOOTSTRAP_PULL !== 'false';

// Local-dev default so a clean install works end-to-end (matches .dev.vars
// and the producers' default). A real deployment sets FELT_INGEST_KEY via
// `wrangler secret put` / environment instead.
process.env.FELT_INGEST_KEY ??= 'felt-dev-ingest-key';

const seedPath = join(root, 'src/artifacts.generated.json');

/**
 * The committed last-known-good bundle. Read defensively: if it is missing
 * (e.g. deleted from the working tree), fall back to an empty bundle — the
 * bootstrap will pull and rewrite the snapshot, so the process self-heals
 * instead of crashing at import time.
 */
async function loadSeed(): Promise<ArtifactsBundle> {
  try {
    return JSON.parse(await readFile(seedPath, 'utf8')) as ArtifactsBundle;
  } catch {
    console.warn(`⚠ seed not readable at ${seedPath}; starting empty (it will be rewritten by a successful bootstrap)`);
    return { formatVersion: FORMAT_VERSION, generatedAt: '', producers: [], docs: [] };
  }
}
const seed = await loadSeed();

const fileRegistry: RegistryStore = {
  async list() {
    try {
      return JSON.parse(await readFile(registryFile, 'utf8')) as ProducerRegistrationEntry[];
    } catch {
      return [];
    }
  },
  async upsert(entry) {
    const all = await this.list();
    const next = [...all.filter((e) => e.id !== entry.id), entry];
    await writeFile(registryFile, JSON.stringify(next, null, 2) + '\n');
  },
};

const stores = { registry: fileRegistry, bundle: memoryBundleStore() };

let result;
try {
  result = await runBootstrap(stores, { strict, pull, seed: seed as never });
} catch (error) {
  console.error(`✗ bootstrap failed:\n${error instanceof Error ? error.message : error}`);
  const registered = await fileRegistry.list().catch(() => []);
  console.error(`
The registry (${registryFile}) lists ${registered.length} producer(s) from previous
runs, and none could be reached. Options:
  • run the full chain:     npm run build            (from the repo root)
  • start the producers:    npm run start --workspace @felt/producer-core  (etc.)
  • serve without pulling:  FELT_BOOTSTRAP_PULL=false npm run start
  • start fresh:            rm ${registryFile}`);
  process.exit(1);
}

for (const failure of result.failures) {
  console.warn(`⚠ producer "${failure.id}" skipped: ${failure.error}`);
}
const summary =
  result.bundle.docs.map((d) => `${d.section}/${d.id} [${d.tabs.map((t) => t.id).join(', ')}]`).join('  ') || '(empty)';
console.log(`▸ bundle: ${summary}${result.usedSeed ? '  (seed)' : ''}`);

const app = createCentralApp({ stores, bundle: result.bundle });
serveApp(app, port, 'central API');

// Snapshot: the Worker's bundled seed and the test fixture. Written only
// when a pull actually produced content — serving (FELT_BOOTSTRAP_PULL=false)
// is read-only, and an empty boot can never clobber the last-known-good seed.
if (result.pulled && result.bundle.docs.length > 0) {
  await writeFile(seedPath, JSON.stringify(result.bundle, null, 2) + '\n');
  console.log('▸ snapshot written to src/artifacts.generated.json');
}
console.log(`▸ central API on http://127.0.0.1:${port} (restart to rebuild)`);
