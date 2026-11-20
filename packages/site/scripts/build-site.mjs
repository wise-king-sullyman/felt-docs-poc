#!/usr/bin/env node
/**
 * Build the Astro site with the .css loader shim registered (see css-shim.mjs).
 * Resolves the astro CLI regardless of npm hoisting.
 */
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const astroPackageJson = require.resolve('astro/package.json');
const astroBin = join(dirname(astroPackageJson), 'bin', 'astro.mjs');

const result = spawnSync(process.execPath, ['--import', './scripts/css-shim.mjs', astroBin, 'build'], {
  stdio: 'inherit',
});
process.exit(result.status ?? 1);
