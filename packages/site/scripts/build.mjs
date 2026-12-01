#!/usr/bin/env node
/**
 * The site's build — self-contained. As the top consumer of the central API,
 * the site composes the stack it needs:
 *
 *  1. Discover producer packages (sibling packages/producer-* directories
 *     containing a producer.config.json — no hardcoded list).
 *  2. Start each producer (produce → serve → self-register, retrying until
 *     the central API is up).
 *  3. Start the central API (boot #1 — pulls from the persisted registry,
 *     which points at the producer ports).
 *  4. Wait until every producer has registered.
 *  5. Restart the central API — the restart is the rebuild; boot #2 pulls
 *     from all live producers. (The node entry awaits bootstrap before
 *     serving, so once the API answers, the pull is done.)
 *  6. Build the Astro site against it, then tear everything down.
 *
 * Every piece is also runnable by hand — see each package's scripts.
 */
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const siteRoot = resolve(import.meta.dirname, '..');
const repoRoot = resolve(siteRoot, '../..');
const PORT = Number(process.env.API_PORT ?? 8788);
const BASE = `http://127.0.0.1:${PORT}`;
const INGEST_KEY = process.env.FELT_INGEST_KEY ?? 'felt-dev-ingest-key';
const STRICT = process.env.FELT_STRICT_BUILD === '1' || process.env.CI === 'true' ? '1' : undefined;

// --- discover producers by convention: packages/producer-* directories
//     containing a producer.config.json
const packagesDir = join(repoRoot, 'packages');
const producers = readdirSync(packagesDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name.startsWith('producer-'))
  .map((entry) => {
    const config = JSON.parse(readFileSync(join(packagesDir, entry.name, 'producer.config.json'), 'utf8'));
    return { workspace: `@felt/${entry.name}`, config };
  })
  .filter((producer) => producer.config?.id && producer.config?.port)
  .sort((a, b) => String(a.config.id).localeCompare(String(b.config.id)));

if (producers.length === 0) {
  console.error('✗ no producer packages found (expected packages/producer-*/ with a producer.config.json)');
  process.exit(1);
}

const children = [];
function run(cmd, args, { cwd = repoRoot, env = {} } = {}) {
  const child = spawn(cmd, args, { stdio: 'inherit', cwd, env: { ...process.env, ...env } });
  children.push(child);
  return child;
}

async function waitFor(label, fn, { attempts = 150, intervalMs = 300 } = {}) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      await delay(intervalMs);
    }
  }
  throw new Error(`timed out waiting for ${label}: ${lastError instanceof Error ? lastError.message : lastError}`);
}

const fetchJson = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
  return res.json();
};

async function startCentral() {
  const central = run('npm', ['run', 'start', '--workspace', '@felt/central-api'], {
    env: { API_PORT: String(PORT), FELT_INGEST_KEY: INGEST_KEY, FELT_STRICT_BUILD: STRICT },
  });
  // The node entry awaits bootstrap before serving, so a response means the
  // pull for this boot has finished (successfully or leniently).
  await waitFor(`central API on ${BASE}`, () => fetchJson(`${BASE}/api/versions`));
  return central;
}

async function main() {
  console.log(`▸ starting ${producers.length} producers (produce → serve → self-register)`);
  for (const producer of producers) {
    run('npm', ['run', 'start', '--workspace', producer.workspace], {
      env: { CENTRAL_API_URL: BASE, FELT_INGEST_KEY: INGEST_KEY },
    });
  }

  // Producers must be serving before the central API's first boot: its
  // bootstrap pulls from the persisted registry, which points at these ports.
  for (const producer of producers) {
    await waitFor(`producer ${producer.config.id} health`, () =>
      fetchJson(`http://127.0.0.1:${producer.config.port}/healthz`),
    );
  }

  console.log(`▸ central API boot #1 on ${BASE}`);
  let central = await startCentral();

  const wantedIds = producers.map((p) => p.config.id).sort();
  await waitFor('producer registrations', () =>
    fetchJson(`${BASE}/api/registry`).then((list) => {
      const ids = list.map((e) => e.id).sort();
      if (JSON.stringify(ids) !== JSON.stringify(wantedIds)) {
        throw new Error(`registered so far: ${ids.join(', ') || '(none)'}`);
      }
      return ids;
    }),
  );

  console.log('▸ restarting the central API — the restart is the rebuild');
  central.kill('SIGTERM');
  await new Promise((resolveExit) => central.on('exit', resolveExit));
  central = await startCentral();

  const index = await fetchJson(`${BASE}/api/latest`);
  const pages = (index.sections ?? []).flatMap((section) => section.pages ?? []);
  if (pages.length === 0) {
    throw new Error('central API serves an empty bundle after the rebuild');
  }

  console.log(`▸ building the site against ${BASE} (${pages.length} page(s))`);
  try {
    await new Promise((resolvePromise, rejectPromise) => {
      const child = run('node', ['./scripts/build-site.mjs'], {
        cwd: siteRoot,
        env: { API_BASE_URL: BASE },
      });
      child.on('exit', (code) =>
        code === 0 ? resolvePromise() : rejectPromise(new Error(`site build failed (exit ${code})`)),
      );
      child.on('error', rejectPromise);
    });
  } finally {
    for (const child of children) child.kill('SIGTERM');
  }

  console.log(`\n✓ build complete: ${join(siteRoot, 'dist/')}`);
  process.exit(0);
}

main().catch((error) => {
  console.error(`\n✗ ${error instanceof Error ? error.message : error}`);
  for (const child of children) child.kill('SIGTERM');
  process.exit(1);
});
