import { describe, expect, it } from 'vitest';
import { createApp } from './app.ts';
import artifacts from './artifacts.generated.json';

const app = createApp(artifacts as never);

const get = async (path: string) => {
  const res = await app.request(path);
  return { status: res.status, body: res.json ? await res.json() : null, headers: res.headers };
};

// The full chain (sync → build:artifacts → ingest) must have run for these
// integration tests to have real data.
const hasDocs = artifacts.docs.length > 0;

describe('API routes', () => {
  it('serves the index', async () => {
    const { status, body } = await get('/api');
    expect(status).toBe(200);
    expect(body.name).toBe('felt-docs-poc API');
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
    expect(body.examples.length).toBe(3);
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
    expect(tabs.every((t: { producer: string }) => ['core', 'react', 'rhds'].includes(t.producer))).toBe(true);
  });

  it.skipIf(!hasDocs)('404s unknown tabs/pages', async () => {
    expect((await get('/api/latest/components/tabs/angular')).status).toBe(404);
    expect((await get('/api/latest/components/accordions')).status).toBe(404);
  });
});
