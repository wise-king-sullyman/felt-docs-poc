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
import seed from './artifacts.generated.json' with { type: 'json' };

const root = resolve(import.meta.dirname, '..');
const port = Number(process.env.API_PORT ?? 8787);
const registryFile = process.env.FELT_REGISTRY_FILE ?? join(root, '.registry.json');
const strict = process.env.FELT_STRICT_BUILD === '1';
const pull = process.env.FELT_BOOTSTRAP_PULL !== 'false';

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
  process.exit(1);
}

for (const failure of result.failures) {
  console.warn(`⚠ producer "${failure.id}" skipped: ${failure.error}`);
}
const summary =
  result.bundle.docs.map((d) => `${d.section}/${d.id} [${d.tabs.map((t) => t.id).join(', ')}]`).join('  ') || '(empty)';
console.log(`▸ bundle: ${summary}${result.usedSeed ? '  (seed)' : ''}`);

// Snapshot: the Worker's bundled seed and the test fixture.
await writeFile(join(root, 'src/artifacts.generated.json'), JSON.stringify(result.bundle, null, 2) + '\n');

const app = createCentralApp({ stores, bundle: result.bundle });
serveApp(app, port);
console.log(`▸ central API on http://127.0.0.1:${port} (restart to rebuild)`);
