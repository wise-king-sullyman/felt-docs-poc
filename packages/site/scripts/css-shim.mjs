/**
 * Node ESM loader that treats .css imports as empty modules.
 *
 * Why: Astro's static build natively import()s the prerender bundle. The
 * PatternFly React graph references react-styles CSS wrappers (.mjs files
 * under react-styles/css), which import their sibling .css files — valid in
 * bundlers, not in Node. The page loads PatternFly CSS globally anyway, so
 * styles are not needed at render time; only the class-name maps from the
 * .mjs wrappers are.
 *
 * Registered via `node --import` in the site's build script.
 */
import { register } from 'node:module';

register(new URL('./css-loader.mjs', import.meta.url));
