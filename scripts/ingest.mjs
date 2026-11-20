#!/usr/bin/env node
/**
 * Ingest: load producer artifacts, validate them against the contract, merge
 * them (section+id / tab id), and write the bundle the API serves:
 * packages/api/src/artifacts.generated.json
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { ArtifactsBundle, Artifact, FORMAT_VERSION } from '@felt/contract';
import { mergeArtifacts } from '../packages/contract/src/merge.ts';

const root = resolve(import.meta.dirname, '..');
const artifactDir = join(root, 'data/artifacts');
const outFile = join(root, 'packages/api/src/artifacts.generated.json');

const producerOrder = ['core', 'react', 'rhds'];
const artifacts = [];
for (const id of producerOrder) {
  const raw = JSON.parse(await readFile(join(artifactDir, `${id}.json`), 'utf8'));
  const parsed = Artifact.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`[${id}] artifact failed contract validation:\n${parsed.error.message}`);
  }
  artifacts.push(parsed.data);
}

const conflicts = [];
const docs = mergeArtifacts(artifacts, (c) => conflicts.push(c));
for (const c of conflicts) console.warn(`⚠ merge conflict: ${c.doc} tab=${c.tab} — ${c.message}`);

const bundle = ArtifactsBundle.parse({
  formatVersion: FORMAT_VERSION,
  generatedAt: new Date().toISOString(),
  producers: artifacts.map((a) => a.producer),
  docs,
});

await writeFile(outFile, JSON.stringify(bundle, null, 2) + '\n');

const summary = docs
  .map((d) => `${d.section}/${d.id}: [${d.tabs.map((t) => t.id).join(', ')}]`)
  .join('  ');
console.log(`✓ ingested ${artifacts.length} artifacts → ${outFile.replace(root + '/', '')}`);
console.log(`  docs: ${summary || '(none)'}`);
if (conflicts.length > 0) console.log(`  conflicts: ${conflicts.length} (last-wins applied)`);
