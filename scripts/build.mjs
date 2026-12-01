#!/usr/bin/env node
/**
 * One-command chain: producers → central API (register + pull) → site.
 *
 *  1. Start the three producers (each: produce → serve → self-register,
 *     retrying registration until the central API is up).
 *  2. Start the central API (boot #1) — its bootstrap pulls from the
 *     persisted registry, which points at the producer ports.
 *  3. Wait until all producers have registered.
 *  4. Restart the central API — the restart is the rebuild; boot #2 pulls
 *     from all three live producers and writes the snapshot.
 *  5. Build the Astro site against the central API.
 *  6. Tear everything down.
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const root = resolve(import.meta.dirname, '..');
const PORT = Number(process.env.API_PORT ?? 8788);
const BASE = `http://127.0.0.1:${PORT}`;
const INGEST_KEY = process.env.FELT_INGEST_KEY ?? 'felt-dev-ingest-key';
const STRICT = process.env.FELT_STRICT_BUILD === '1' || process.env.CI === 'true' ? '1' : undefined;

const PRODUCER_PACKAGES = ['@felt/producer-core', '@felt/producer-react', '@felt/producer-rhds'];
const producerConfig = (packageName) =>
  JSON.parse(readFileSync(join(root, 'packages', packageName.replace('@felt/', ''), 'producer.config.json'), 'utf8'));

const children = [];
function run(cmd, args, env = {}) {
  const child = spawn(cmd, args, { stdio: 'inherit', cwd: root, env: { ...process.env, ...env } });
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
    API_PORT: String(PORT),
    FELT_INGEST_KEY: INGEST_KEY,
    FELT_STRICT_BUILD: STRICT,
  });
  await waitFor(`central API on ${BASE}`, () => fetchJson(`${BASE}/api/versions`));
  return central;
}

async function main() {
  const producerEnv = {
    CENTRAL_API_URL: BASE,
    FELT_INGEST_KEY: INGEST_KEY,
    FELT_STRICT_BUILD: STRICT,
  };

  console.log('▸ starting producers (produce → serve → self-register)');
  for (const name of PRODUCER_PACKAGES) {
    run('npm', ['run', 'start', '--workspace', name], producerEnv);
  }

  // Producers must be serving before the central API's first boot: its
  // bootstrap pulls from the persisted registry, which points at these ports.
  for (const name of PRODUCER_PACKAGES) {
    const config = producerConfig(name);
    await waitFor(`producer ${config.id} health`, () =>
      fetchJson(`http://127.0.0.1:${config.port}/healthz`),
    );
  }

  console.log(`▸ central API boot #1 on ${BASE}`);
  let central = await startCentral();

  const wantedIds = PRODUCER_PACKAGES.map((name) => producerConfig(name).id).sort();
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
  await new Promise((resolve) => central.on('exit', resolve));
  central = await startCentral();

  await waitFor('rebuilt bundle', () =>
    fetchJson(`${BASE}/api/latest/components/tabs`).then((doc) => {
      const tabs = doc.tabs?.map((t) => t.id).sort();
      if (JSON.stringify(tabs) !== JSON.stringify(['html', 'react', 'wc'])) {
        throw new Error(`tabs: ${tabs?.join(', ')}`);
      }
      return tabs;
    }),
  );

  console.log('▸ building the site against the central API');
  try {
    await new Promise((resolvePromise, rejectPromise) => {
      const child = run('npm', ['run', 'build', '--workspace', '@felt/site'], { API_BASE_URL: BASE });
      child.on('exit', (code) =>
        code === 0 ? resolvePromise() : rejectPromise(new Error(`site build failed (exit ${code})`)),
      );
      child.on('error', rejectPromise);
    });
  } finally {
    for (const child of children) child.kill('SIGTERM');
  }

  console.log('\n✓ build complete: site output in packages/site/dist/');
  process.exit(0);
}

main().catch((error) => {
  console.error(`\n✗ ${error instanceof Error ? error.message : error}`);
  for (const child of children) child.kill('SIGTERM');
  process.exit(1);
});
