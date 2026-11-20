#!/usr/bin/env node
/**
 * Serve the Hono API locally under Node (same app the Worker runs) — handy
 * for `astro dev` and `astro build` against a live API without wrangler.
 * The `build` chain (scripts/build.mjs) does this in-process instead.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from '../packages/api/src/app.ts';

const root = resolve(import.meta.dirname, '..');
const port = Number(process.env.API_PORT ?? 8787);

const artifacts = JSON.parse(readFileSync(join(root, 'packages/api/src/artifacts.generated.json'), 'utf8'));
const app = createApp(artifacts);

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`▸ felt-docs-poc API on http://127.0.0.1:${info.port} (run \`npm run ingest\` to refresh data)`);
});
