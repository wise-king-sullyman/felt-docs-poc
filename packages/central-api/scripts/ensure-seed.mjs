#!/usr/bin/env node
/**
 * Ensures the seed bundle exists so wrangler can bundle the Worker entry
 * (which statically imports src/artifacts.generated.json). The seed is a
 * generated artifact — never committed.
 *
 *  - default: writes an empty placeholder if the seed is missing (for dev).
 *  - --require: fails if the seed is missing (for deploy — a deploy should
 *    carry the last-known-good bundle, so run `npm run build` first).
 */
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const seedPath = join(root, 'src/artifacts.generated.json');
const requireReal = process.argv.includes('--require');

if (existsSync(seedPath)) {
  if (requireReal) {
    // A deploy should carry a real last-known-good bundle, not a placeholder.
    let docs = 0;
    try {
      docs = JSON.parse(await readFile(seedPath, 'utf8')).docs?.length ?? 0;
    } catch {
      // fall through to the error below
    }
    if (docs === 0) {
      console.error(
        `✗ ${seedPath} is empty. Run \`npm run build\` first — a deploy should carry the last-known-good bundle.`,
      );
      process.exit(1);
    }
  }
  process.exit(0);
}

if (requireReal) {
  console.error(
    `✗ ${seedPath} is missing. Run \`npm run build\` first — a deploy should carry the last-known-good bundle.`,
  );
  process.exit(1);
}

await writeFile(
  seedPath,
  JSON.stringify({ formatVersion: 1, generatedAt: new Date().toISOString(), producers: [], docs: [] }, null, 2) + '\n',
);
console.log(`▸ wrote empty seed placeholder to ${seedPath} (run \`npm run build\` for real content)`);
