#!/usr/bin/env node
/**
 * Produce this package's artifact: read the vendored sources, run the
 * producer, validate against the contract, and write dist/artifact.json.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { produceReact } from '../src/index.ts';
import { Artifact } from '@felt/contract';

const root = resolve(import.meta.dirname, '..');
const config = JSON.parse(readFileSync(join(root, 'producer.config.json'), 'utf8'));

export async function writeArtifact() {
  const artifact = await produceReact({
    sourcesDir: join(root, 'sources'),
    repo: config.repo,
    commit: config.commit,
    sourceUrl: config.url,
    upstreamVersion: config.packageVersion,
  });

  const parsed = Artifact.safeParse(artifact);
  if (!parsed.success) {
    throw new Error(`[${config.id}] artifact failed contract validation:\n${parsed.error.message}`);
  }

  await mkdir(join(root, 'dist'), { recursive: true });
  await writeFile(join(root, 'dist/artifact.json'), JSON.stringify(parsed.data, null, 2) + '\n');

  const doc = parsed.data.docs[0];
  const tab = doc?.tabs[0];
  console.log(
    `✓ [${config.id}] dist/artifact.json  [${doc?.section}/${doc?.id}] tab=${tab?.id} ` +
      `examples=${tab?.examples.length} tables=${Object.keys(tab?.tables ?? {}).length} props=${tab?.props?.length ?? 0}`,
  );
  return parsed.data;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await writeArtifact();
}
