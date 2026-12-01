#!/usr/bin/env node
/**
 * Start this producer: refresh the artifact, serve it over HTTP, and
 * self-register with the central API (retrying until it is reachable).
 *
 * Symmetry with the central API: restarting a producer refreshes its
 * artifact; restarting the central API is what triggers a rebuild.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { startProducerServer } from '@felt/api/node';
import { writeArtifact } from './produce.mjs';

const root = resolve(import.meta.dirname, '..');
const config = JSON.parse(readFileSync(join(root, 'producer.config.json'), 'utf8'));

await writeArtifact();

await startProducerServer({
  producerId: config.id,
  artifactPath: join(root, 'dist/artifact.json'),
  port: config.port,
  registry: {
    baseUrl: process.env.CENTRAL_API_URL ?? 'http://127.0.0.1:8787',
    apiKey: process.env.FELT_INGEST_KEY ?? 'felt-dev-ingest-key',
  },
});
