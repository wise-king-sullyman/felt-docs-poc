#!/usr/bin/env node
/**
 * Run `astro dev` with the .css loader shim registered (see css-shim.mjs —
 * the same mechanism the build uses). Needed because vite's dev SSR
 * externalizes @patternfly/react-styles, whose wrappers import raw .css
 * files that node cannot load natively.
 *
 * Resolves the astro CLI regardless of npm hoisting.
 */
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const astroPackageJson = require.resolve('astro/package.json');
const astroBin = join(dirname(astroPackageJson), 'bin', 'astro.mjs');

const result = spawnSync(process.execPath, ['--import', './scripts/css-shim.mjs', astroBin, 'dev', ...process.argv.slice(2)], {
  stdio: 'inherit',
});
process.exit(result.status ?? 1);
