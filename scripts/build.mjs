#!/usr/bin/env node
/**
 * One-command chain: artifacts → ingest → API → site.
 *
 * 1. Runs the three producers and validates their artifacts.
 * 2. Ingests/merges into the API's generated bundle.
 * 3. Serves the Hono app locally (same app the Worker runs, via @hono/node-server).
 * 4. Builds the Astro site against it (static output; data comes exclusively
 *    from the API at build time).
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApp } from '../packages/api/src/app.ts';

const root = resolve(import.meta.dirname, '..');
const PORT = Number(process.env.API_PORT ?? 8788);
const BASE_URL = `http://127.0.0.1:${PORT}`;

function run(cmd, args, env = {}) {
  const child = spawn(cmd, args, { stdio: 'inherit', cwd: root, env: { ...process.env, ...env } });
  return new Promise((resolvePromise, rejectPromise) => {
    child.on('exit', (code) => {
      if (code === 0) resolvePromise();
      else rejectPromise(new Error(`${cmd} ${args.join(' ')} failed (exit ${code})`));
    });
    child.on('error', rejectPromise);
  });
}

await run('node', ['--import', 'tsx', 'scripts/build-artifacts.mjs']);
await run('node', ['--import', 'tsx', 'scripts/ingest.mjs']);

// Read the freshly generated bundle (after ingest, not at import time).
const artifacts = JSON.parse(
  readFileSync(join(root, 'packages/api/src/artifacts.generated.json'), 'utf8'),
);

const app = createApp(artifacts);
const server = serve({ fetch: app.fetch, port: PORT });
console.log(`\n▸ Hono API serving ${BASE_URL} (port ${server.port})`);

// Wait for the API to answer before building the site against it.
for (let attempt = 0; attempt < 50; attempt++) {
  try {
    const res = await fetch(`${BASE_URL}/api/versions`);
    if (res.ok) break;
  } catch {
    // not ready yet
  }
  await delay(200);
}

try {
  // Async spawn keeps this process's event loop alive so the API can answer
  // the site's build-time fetches.
  await run('npm', ['run', 'build', '--workspace', '@felt/site'], { API_BASE_URL: BASE_URL });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await new Promise((resolve) => server.close(resolve));
}

if (process.exitCode === 0) {
  console.log('\n✓ build complete: site output in packages/site/dist/');
}
process.exit(process.exitCode ?? 0);
