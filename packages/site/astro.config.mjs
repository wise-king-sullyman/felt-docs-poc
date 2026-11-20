import { createRequire } from 'node:module';
import { defineConfig } from 'astro/config';
import react from '@astrojs/react';

const require = createRequire(import.meta.url);
// @patternfly/react-core has no "exports" map; its "main" points at a CJS
// build whose graph require()s raw .css files (unloadable in Node). Resolve
// the ESM build so it is bundled into the prerender chunks.
const reactCoreEsm = require.resolve('@patternfly/react-core/dist/esm/index.js');

// Remaining PatternFly subpackages (@patternfly/react-styles .mjs wrappers,
// react-icons, react-tokens) are externalized by Astro's prerender build and
// natively imported by Node at render time. Their .css imports are handled
// by scripts/css-shim.mjs (see the site's build script).
// https://astro.build/config
export default defineConfig({
  output: 'static',
  integrations: [react()],
  vite: {
    resolve: {
      alias: {
        '@patternfly/react-core': reactCoreEsm,
      },
    },
  },
});
