import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createCentralApp } from './app.ts';
import { runBootstrap, BootstrapError } from './bootstrap.ts';
import { memoryStores, type Stores } from './stores.ts';
import { Artifact, FORMAT_VERSION, type ArtifactsBundle } from '@felt/contract';

// The seed is a generated artifact (written by `npm run build`); load it
// defensively so a fresh clone still runs this suite — the doc-detail tests
// skip when it is absent.
function loadSeed(): ArtifactsBundle {
  try {
    return JSON.parse(
      readFileSync(new URL('./artifacts.generated.json', import.meta.url), 'utf8'),
    ) as ArtifactsBundle;
  } catch {
    return { formatVersion: FORMAT_VERSION, generatedAt: '', producers: [], docs: [] };
  }
}
const seed = loadSeed();

// The API key check reads process.env when not running under workerd.
process.env.FELT_INGEST_KEY = 'test-ingest-key';

const stores = memoryStores();
const app = createCentralApp({ stores, bundle: seed });

const get = async (path: string, init?: RequestInit) => {
  const res = await app.request(path, init);
  return { status: res.status, body: res.json ? await res.json() : null, headers: res.headers };
};

const hasDocs = seed.docs.length > 0;

// A minimal valid artifact for the stub producer.
function stubArtifact(producerId: 'core' | 'react' | 'rhds' = 'core') {
  return {
    formatVersion: FORMAT_VERSION,
    producer: {
      id: producerId,
      package: `upstream/${producerId}`,
      version: '1.0.0',
      sourceCommit: 'a'.repeat(40),
      sourceUrl: 'https://example.com',
    },
    docs: [
      {
        section: 'components',
        id: 'tabs',
        title: 'Tabs',
        tabs: [
          {
            id: producerId === 'core' ? 'html' : producerId === 'react' ? 'react' : 'wc',
            label: producerId,
            blocks: [{ type: 'mdx', body: 'Stub **body**' }],
            examples: [{ id: 'stub-example', name: 'Stub', lang: 'text', source: 'x' }],
          },
        ],
      },
    ],
  };
}

// A stub producer on an ephemeral port.
let stubUrl: string;
const stubServer = createServer((req, res) => {
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(stubArtifact('core')));
});

beforeAll(async () => {
  await new Promise<void>((resolve) => stubServer.listen(0, '127.0.0.1', resolve));
  stubUrl = `http://127.0.0.1:${(stubServer.address() as { port: number }).port}/artifact.json`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => stubServer.close(() => resolve()));
});

describe('GET endpoints (seeded bundle)', () => {
  it('serves the index', async () => {
    const { status, body } = await get('/api');
    expect(status).toBe(200);
    expect(body.name).toBe('felt-docs-poc central API');
    expect(body.versions).toEqual(['latest']);
  });

  it('serves versions', async () => {
    const { status, body } = await get('/api/versions');
    expect(status).toBe(200);
    expect(body).toEqual(['latest']);
  });

  it('serves a valid OpenAPI 3.1 spec', async () => {
    const res = await app.request('/api/openapi.json');
    expect(res.status).toBe(200);
    const spec = await res.json();
    expect(spec.openapi).toMatch(/^3\.1\./);
    expect(Object.keys(spec.paths)).toContain('/api/{version}/{section}/{page}');
    expect(Object.keys(spec.paths)).toContain('/api/registry');
  });

  it('sets CORS and cache headers', async () => {
    const res = await app.request('/api/versions', { headers: { Origin: 'https://example.com' } });
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('cache-control')).toContain('max-age');
  });

  it('404s unknown versions', async () => {
    const { status } = await get('/api/v99');
    expect(status).toBe(404);
  });

  it.skipIf(!hasDocs)('serves the merged tabs doc with three tabs', async () => {
    const { status, body } = await get('/api/latest/components/tabs');
    expect(status).toBe(200);
    expect(body.tabs.map((t: { id: string }) => t.id).sort()).toEqual(['html', 'react', 'wc']);
    expect(body.title).toBe('Tabs');
  });

  it.skipIf(!hasDocs)('serves tab detail', async () => {
    const { status, body } = await get('/api/latest/components/tabs/react');
    expect(status).toBe(200);
    expect(body.id).toBe('react');
    expect(body.props.length).toBeGreaterThan(0);
    // 3 interactive (curated) + 23 source-only structured examples — the
    // upstream Tabs.md fences 26 of its 27 example files (TabsFilled.tsx
    // is never referenced).
    expect(body.examples.length).toBe(26);
    expect(body.examples.filter((e: { component?: string }) => e.component).length).toBe(26);
    // Content is interleaved: prose blocks alternate with example references.
    expect(body.blocks.length).toBeGreaterThan(26);
    expect(body.blocks.filter((b: { type: string }) => b.type === 'example').length).toBe(26);
    expect(body.blocks.filter((b: { type: string }) => b.type === 'mdx').length).toBeGreaterThan(1);
  });

  it.skipIf(!hasDocs)('serves filtered props', async () => {
    const { status, body } = await get('/api/latest/components/tabs/props?component=Tabs');
    expect(status).toBe(200);
    expect(body).toHaveLength(1);
    expect(body[0].component).toBe('Tabs');
    expect(body[0].props.some((p: { name: string }) => p.name === 'activeKey')).toBe(true);
  });

  it.skipIf(!hasDocs)('404s unknown props component', async () => {
    const { status } = await get('/api/latest/components/tabs/props?component=Nope');
    expect(status).toBe(404);
  });

  it.skipIf(!hasDocs)('serves example detail', async () => {
    const { status, body } = await get('/api/latest/components/tabs/examples/box-tabs-example');
    expect(status).toBe(200);
    expect(body.renderedHtml).toContain('pf-v6-c-tabs');
  });

  it.skipIf(!hasDocs)('serves the component index', async () => {
    const { status, body } = await get('/api/latest/component-index.json');
    expect(status).toBe(200);
    const tabs = body[0].tabs;
    expect(body[0].id).toBe('tabs');
    expect(tabs.map((t: { id: string }) => t.id).sort()).toEqual(['html', 'react', 'wc']);
  });

  it.skipIf(!hasDocs)('404s unknown tabs/pages', async () => {
    expect((await get('/api/latest/components/tabs/angular')).status).toBe(404);
    expect((await get('/api/latest/components/accordions')).status).toBe(404);
  });
});

describe('POST /api/registry', () => {
  const post = (body: unknown, key = 'test-ingest-key') =>
    get('/api/registry', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key },
      body: JSON.stringify(body),
    });

  it('401s without a key', async () => {
    const { status } = await get('/api/registry', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'core', url: stubUrl }),
    });
    expect(status).toBe(401);
  });

  it('401s with a wrong key', async () => {
    const { status } = await post({ id: 'core', url: stubUrl }, 'wrong');
    expect(status).toBe(401);
  });

  it('rejects invalid ids and urls', async () => {
    // Body-level schema failures come back as 400 (the validator default);
    // the URL format check in the handler returns 422.
    expect((await post({ id: 'angular', url: stubUrl })).status).toBe(400);
    expect((await post({ id: 'core', url: 'not a url' })).status).toBe(422);
  });

  it('registers a producer (last-wins per id)', async () => {
    const { status, body } = await post({ id: 'core', url: stubUrl });
    expect(status).toBe(201);
    expect(body.registered).toBe('core');
    const list = await get('/api/registry');
    const entry = list.body.find((e: { id: string }) => e.id === 'core');
    expect(entry.url).toBe(stubUrl);
    expect(entry.registeredAt).toBeTruthy();
  });
});

describe('bootstrap (pull on start)', () => {
  const emptySeed = { formatVersion: FORMAT_VERSION, generatedAt: '', producers: [], docs: [] } as never as ArtifactsBundle;

  it('pulls, validates and merges from registered producers', async () => {
    const stores: Stores = memoryStores();
    await stores.registry.upsert({ id: 'core', url: stubUrl, registeredAt: new Date().toISOString() });
    const result = await runBootstrap(stores, { strict: false, pull: true, seed: emptySeed });
    expect(result.pulled).toBe(true);
    expect(result.partial).toBe(false);
    expect(result.bundle.producers.map((p) => p.id)).toEqual(['core']);
    expect(result.bundle.docs[0].tabs.map((t) => t.id)).toEqual(['html']);
  });

  it('continues leniently when a producer is dead', async () => {
    const stores: Stores = memoryStores();
    await stores.registry.upsert({ id: 'core', url: stubUrl, registeredAt: new Date().toISOString() });
    await stores.registry.upsert({
      id: 'rhds',
      url: 'http://127.0.0.1:9/artifact.json',
      registeredAt: new Date().toISOString(),
    });
    const result = await runBootstrap(stores, { strict: false, pull: true, seed: emptySeed });
    expect(result.partial).toBe(true);
    expect(result.failures.map((f) => f.id)).toEqual(['rhds']);
    expect(result.bundle.docs[0].tabs.map((t) => t.id)).toEqual(['html']);
  });

  it('fails strictly on any producer failure', async () => {
    const stores: Stores = memoryStores();
    await stores.registry.upsert({ id: 'rhds', url: 'http://127.0.0.1:9/artifact.json', registeredAt: '' });
    await expect(runBootstrap(stores, { strict: true, pull: true, seed: emptySeed })).rejects.toBeInstanceOf(
      BootstrapError,
    );
  });

  it('fails on zero successful producers when there is nothing to serve', async () => {
    const stores: Stores = memoryStores();
    await stores.registry.upsert({ id: 'rhds', url: 'http://127.0.0.1:9/artifact.json', registeredAt: '' });
    await expect(runBootstrap(stores, { strict: false, pull: true, seed: emptySeed })).rejects.toBeInstanceOf(
      BootstrapError,
    );
  });

  it('falls back to the last-known-good bundle when all producers fail but content exists', async () => {
    const stores: Stores = memoryStores();
    await stores.registry.upsert({ id: 'rhds', url: 'http://127.0.0.1:9/artifact.json', registeredAt: '' });
    // Self-contained fallback content — independent of the on-disk seed.
    const seedWithContent = {
      formatVersion: FORMAT_VERSION,
      generatedAt: '',
      producers: [],
      docs: stubArtifact('core').docs,
    } as never as ArtifactsBundle;
    const result = await runBootstrap(stores, { strict: false, pull: true, seed: seedWithContent });
    expect(result.pulled).toBe(false);
    expect(result.partial).toBe(true);
    expect(result.failures.map((f) => f.id)).toEqual(['rhds']);
    expect(result.bundle.docs).toHaveLength(1);
    expect(result.bundle.docs[0].tabs.map((t) => t.id)).toEqual(['html']);
  });

  it('fails strictly even when a fallback bundle exists', async () => {
    const stores: Stores = memoryStores();
    await stores.registry.upsert({ id: 'rhds', url: 'http://127.0.0.1:9/artifact.json', registeredAt: '' });
    const seedWithContent = {
      formatVersion: FORMAT_VERSION,
      generatedAt: '',
      producers: [],
      docs: stubArtifact('core').docs,
    } as never as ArtifactsBundle;
    await expect(runBootstrap(stores, { strict: true, pull: true, seed: seedWithContent })).rejects.toBeInstanceOf(
      BootstrapError,
    );
  });

  it('serves the seed when nothing is registered', async () => {
    const stores: Stores = memoryStores();
    const result = await runBootstrap(stores, { strict: false, pull: true, seed });
    expect(result.pulled).toBe(false);
    expect(result.usedSeed).toBe(true);
    expect(result.bundle.docs.length).toBe(seed.docs.length);
  });

  it('skips pulling entirely when pull=false', async () => {
    const stores: Stores = memoryStores();
    await stores.registry.upsert({ id: 'core', url: 'http://127.0.0.1:9/artifact.json', registeredAt: '' });
    const result = await runBootstrap(stores, { strict: true, pull: false, seed: emptySeed });
    expect(result.pulled).toBe(false);
    expect(result.failures).toEqual([]);
  });

  it('rejects artifacts that fail the contract', async () => {
    const stores: Stores = memoryStores();
    const badServer = createServer((req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ hello: 'not an artifact' }));
    });
    await new Promise<void>((resolve) => badServer.listen(0, '127.0.0.1', resolve));
    const badUrl = `http://127.0.0.1:${(badServer.address() as { port: number }).port}/artifact.json`;
    await stores.registry.upsert({ id: 'core', url: badUrl, registeredAt: '' });
    await expect(runBootstrap(stores, { strict: false, pull: true, seed: emptySeed })).rejects.toBeInstanceOf(
      BootstrapError,
    );
    await new Promise<void>((resolve) => badServer.close(() => resolve()));
  });
});
