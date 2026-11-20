#!/usr/bin/env node
/**
 * Run the three producers over the synced sources and write validated
 * artifacts to data/artifacts/<producer>.json.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { produceCore } from '../packages/producer-core/src/index.ts';
import { produceReact } from '../packages/producer-react/src/index.ts';
import { produceRhds } from '../packages/producer-rhds/src/index.ts';
import { Artifact } from '@felt/contract';

const root = resolve(import.meta.dirname, '..');
const lock = JSON.parse(readFileSync(join(root, 'sources.lock.json'), 'utf8'));

const producers = [
  { key: 'pf-core', id: 'core', produce: produceCore },
  { key: 'pf-react', id: 'react', produce: produceReact },
  { key: 'rhds', id: 'rhds', produce: produceRhds },
];

const outDir = join(root, 'data/artifacts');
await mkdir(outDir, { recursive: true });

for (const { key, id, produce } of producers) {
  const source = lock.sources[key];
  if (!source) throw new Error(`sources.lock.json has no entry for ${key}`);

  const artifact = await produce({
    sourcesDir: join(root, 'sources', key),
    repo: source.repo,
    commit: source.commit,
    sourceUrl: source.url,
    upstreamVersion: source.packageVersion,
  });

  const parsed = Artifact.safeParse(artifact);
  if (!parsed.success) {
    throw new Error(`[${id}] artifact failed contract validation:\n${parsed.error.message}`);
  }

  const file = join(outDir, `${id}.json`);
  await writeFile(file, JSON.stringify(parsed.data, null, 2) + '\n');

  const doc = parsed.data.docs[0];
  const tab = doc?.tabs[0];
  console.log(
    `✓ ${id.padEnd(6)} → ${file.replace(root + '/', '')}  ` +
      `[${doc?.section}/${doc?.id}] tab=${tab?.id} examples=${tab?.examples.length} tables=${Object.keys(tab?.tables ?? {}).length} props=${tab?.props?.length ?? 0}`,
  );
}

console.log('\nartifacts built.');
