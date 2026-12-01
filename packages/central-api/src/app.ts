import { createRoute } from '@hono/zod-openapi';
import { z } from '@hono/zod-openapi';
import { createBaseApp, hasValidApiKey, jsonBody, jsonContent } from '@felt/api';
import type { ArtifactsBundle, Doc } from '@felt/contract';
import type { Stores } from './stores.ts';

export const VERSIONS = ['latest'] as const;

// ---------------------------------------------------------------------------
// Response schemas (OpenAPI 3.1, generated from zod)
// ---------------------------------------------------------------------------

const ErrorSchema = z.object({ error: z.string() });

const ApiIndexSchema = z.object({
  name: z.string(),
  description: z.string(),
  formatVersion: z.number(),
  versions: z.array(z.string()),
});

const TabSummarySchema = z.object({ id: z.string(), label: z.string() });
const PageSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().optional(),
  tabs: z.array(TabSummarySchema),
});
const SectionSummarySchema = z.object({ id: z.string(), pages: z.array(PageSummarySchema) });
const ProducerSummarySchema = z.object({
  id: z.string(),
  package: z.string(),
  version: z.string(),
  sourceCommit: z.string(),
  sourceUrl: z.string(),
});
const VersionIndexSchema = z.object({
  version: z.string(),
  sections: z.array(SectionSummarySchema),
  producers: z.array(ProducerSummarySchema),
});

const RegistrationSchema = z.object({
  id: z.enum(['core', 'react', 'rhds']),
  url: z.string().min(1),
});
const RegistrationEntrySchema = z.object({
  id: z.string(),
  url: z.string(),
  registeredAt: z.string(),
});

const ExampleSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  lang: z.string(),
  source: z.string(),
  renderedHtml: z.string().optional(),
  component: z.string().optional(),
  flags: z.array(z.string()),
});

const TableSchema = z.object({
  title: z.string(),
  columns: z.array(z.string()),
  rows: z.array(z.object({ cells: z.array(z.string()) })),
});

const PropsTableSchema = z.object({
  component: z.string(),
  props: z.array(
    z.object({
      name: z.string(),
      type: z.string(),
      description: z.string(),
      defaultValue: z.string().optional(),
      required: z.boolean(),
      deprecated: z.boolean(),
      parent: z.string().optional(),
    }),
  ),
});

const TabDetailSchema = z.object({
  id: z.string(),
  label: z.string(),
  body: z.string(),
  examples: z.array(ExampleSchema),
  tables: z.record(z.string(), TableSchema),
  props: z.array(PropsTableSchema),
  metadata: z.record(z.string(), z.unknown()),
});

const DocDetailSchema = z.object({
  section: z.string(),
  id: z.string(),
  title: z.string(),
  description: z.string().optional(),
  tabs: z.array(TabDetailSchema),
});

const ComponentIndexSchema = z.array(
  z.object({
    section: z.string(),
    id: z.string(),
    title: z.string(),
    tabs: z.array(
      z.object({
        id: z.string(),
        label: z.string(),
        producer: z.string().optional(),
        examples: z.number(),
        tables: z.number(),
        props: z.number(),
      }),
    ),
  }),
);

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

export interface CentralAppOptions {
  /** Storage for the producer registry (POST/GET /api/registry). */
  stores: Stores;
  /** The merged bundle this process serves (fixed until the next restart). */
  bundle: ArtifactsBundle;
}

export function createCentralApp(options: CentralAppOptions) {
  const { stores, bundle } = options;

  const app = createBaseApp({
    title: 'felt-docs-poc central API',
    description:
      'Producers register here; on every start the central API pulls their artifacts, validates and merges them, and serves the bundle. Restarting the API is the rebuild.',
  });

  const docs = bundle.docs;
  const pageSummary = (doc: Doc) => ({
    id: doc.id,
    title: doc.title,
    description: doc.description,
    tabs: doc.tabs.map((t) => ({ id: t.id, label: t.label })),
  });
  const findDoc = (version: string, section: string, page: string): Doc | undefined =>
    (VERSIONS as readonly string[]).includes(version)
      ? docs.find((d) => d.section === section && d.id === page)
      : undefined;
  const notFound = (message: string) => ({ error: message });

  const versionParams = z.object({ version: z.string().min(1) });
  const docParams = versionParams.extend({ section: z.string().min(1), page: z.string().min(1) });

  // GET /api — index
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api',
      responses: { 200: jsonContent(ApiIndexSchema, 'API index') },
    }),
    (c) =>
      c.json({
        name: 'felt-docs-poc central API',
        description:
          'Docs artifacts from three producers (PatternFly core, PatternFly React, RHDS), merged at boot from registered producers.',
        formatVersion: bundle.formatVersion,
        versions: [...VERSIONS],
      }),
  );

  // GET /api/versions
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/versions',
      responses: { 200: jsonContent(z.array(z.string()), 'Available versions') },
    }),
    (c) => c.json([...VERSIONS]),
  );

  // POST /api/registry — producer registration (control plane, api-key protected)
  app.openapi(
    createRoute({
      method: 'post',
      path: '/api/registry',
      request: { body: jsonBody(RegistrationSchema, 'Producer registration') },
      responses: {
        201: jsonContent(z.object({ registered: z.string(), url: z.string() }), 'Registered'),
        400: jsonContent(ErrorSchema, 'Invalid registration body'),
        401: jsonContent(ErrorSchema, 'Invalid or missing x-api-key'),
        422: jsonContent(ErrorSchema, 'Invalid registration url'),
      },
    }),
    async (c) => {
      if (!hasValidApiKey(c)) {
        return c.json(notFound('invalid or missing x-api-key'), 401);
      }
      const registration = c.req.valid('json');
      try {
        new URL(registration.url);
      } catch {
        return c.json(notFound(`url is not a valid absolute URL: ${registration.url}`), 422);
      }
      await stores.registry.upsert({
        ...registration,
        registeredAt: new Date().toISOString(),
      });
      // Registrations take effect at the next start (the restart is the rebuild).
      return c.json({ registered: registration.id, url: registration.url }, 201);
    },
  );

  // GET /api/registry — list registered producers
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/registry',
      responses: { 200: jsonContent(z.array(RegistrationEntrySchema), 'Registered producers') },
    }),
    async (c) => c.json(await stores.registry.list()),
  );

  // GET /api/{version}/component-index.json — cross-cutting index
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/{version}/component-index.json',
      request: { params: versionParams },
      responses: {
        200: jsonContent(ComponentIndexSchema, 'Cross-cutting component index'),
        404: jsonContent(ErrorSchema, 'Unknown version'),
      },
    }),
    (c) => {
      const { version } = c.req.valid('param');
      if (!(VERSIONS as readonly string[]).includes(version)) {
        return c.json(notFound(`unknown version "${version}"`), 404);
      }
      return c.json(
        docs.map((d) => ({
          section: d.section,
          id: d.id,
          title: d.title,
          tabs: d.tabs.map((t) => ({
            id: t.id,
            label: t.label,
            producer: typeof t.metadata?.producerId === 'string' ? t.metadata.producerId : undefined,
            examples: t.examples.length,
            tables: Object.keys(t.tables).length,
            props: t.props.length,
          })),
        })),
      );
    },
  );

  // GET /api/{version} — section listing
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/{version}',
      request: { params: versionParams },
      responses: {
        200: jsonContent(VersionIndexSchema, 'Sections for a version'),
        404: jsonContent(ErrorSchema, 'Unknown version'),
      },
    }),
    (c) => {
      const { version } = c.req.valid('param');
      if (!(VERSIONS as readonly string[]).includes(version)) {
        return c.json(notFound(`unknown version "${version}"`), 404);
      }
      const sections = [...new Set(docs.map((d) => d.section))].map((id) => ({
        id,
        pages: docs.filter((d) => d.section === id).map(pageSummary),
      }));
      return c.json({ version, sections, producers: bundle.producers });
    },
  );

  // GET /api/{version}/{section} — page listing
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/{version}/{section}',
      request: { params: docParams.pick({ section: true, version: true }) },
      responses: {
        200: jsonContent(z.object({ section: z.string(), pages: z.array(PageSummarySchema) }), 'Pages in a section'),
        404: jsonContent(ErrorSchema, 'Unknown version or section'),
      },
    }),
    (c) => {
      const { version, section } = c.req.valid('param');
      if (!(VERSIONS as readonly string[]).includes(version)) {
        return c.json(notFound(`unknown version "${version}"`), 404);
      }
      const pages = docs.filter((d) => d.section === section).map(pageSummary);
      if (pages.length === 0) return c.json(notFound(`unknown section "${section}"`), 404);
      return c.json({ section, pages });
    },
  );

  // GET /api/{version}/{section}/{page}/props — props tables (filterable)
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/{version}/{section}/{page}/props',
      request: {
        params: docParams,
        query: z.object({ component: z.string().optional() }),
      },
      responses: {
        200: jsonContent(z.array(PropsTableSchema), 'Props tables for the page'),
        404: jsonContent(ErrorSchema, 'Unknown version, section, page, or component'),
      },
    }),
    (c) => {
      const { version, section, page } = c.req.valid('param');
      const { component } = c.req.valid('query');
      const doc = findDoc(version, section, page);
      if (!doc) return c.json(notFound(`unknown doc "${version}/${section}/${page}"`), 404);
      const tables = doc.tabs.flatMap((t) => t.props).filter((p) => !component || p.component === component);
      if (component && tables.length === 0) {
        return c.json(notFound(`unknown component "${component}"`), 404);
      }
      return c.json(tables);
    },
  );

  // GET /api/{version}/{section}/{page}/examples/{exampleId} — example detail
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/{version}/{section}/{page}/examples/{exampleId}',
      request: { params: docParams.extend({ exampleId: z.string().min(1) }) },
      responses: {
        200: jsonContent(ExampleSchema, 'Example detail'),
        404: jsonContent(ErrorSchema, 'Unknown doc or example'),
      },
    }),
    (c) => {
      const { version, section, page, exampleId } = c.req.valid('param');
      const doc = findDoc(version, section, page);
      if (!doc) return c.json(notFound(`unknown doc "${version}/${section}/${page}"`), 404);
      const example = doc.tabs.flatMap((t) => t.examples).find((e) => e.id === exampleId);
      if (!example) return c.json(notFound(`unknown example "${exampleId}"`), 404);
      return c.json(example);
    },
  );

  // GET /api/{version}/{section}/{page} — merged doc with all tabs
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/{version}/{section}/{page}',
      request: { params: docParams },
      responses: {
        200: jsonContent(DocDetailSchema, 'Merged doc with all tabs'),
        404: jsonContent(ErrorSchema, 'Unknown version, section, or page'),
      },
    }),
    (c) => {
      const { version, section, page } = c.req.valid('param');
      const doc = findDoc(version, section, page);
      if (!doc) return c.json(notFound(`unknown doc "${version}/${section}/${page}"`), 404);
      return c.json(doc);
    },
  );

  // GET /api/{version}/{section}/{page}/{tab} — tab detail
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/{version}/{section}/{page}/{tab}',
      request: { params: docParams.extend({ tab: z.string().min(1) }) },
      responses: {
        200: jsonContent(TabDetailSchema, 'Tab detail'),
        404: jsonContent(ErrorSchema, 'Unknown version, section, page, or tab'),
      },
    }),
    (c) => {
      const { version, section, page, tab } = c.req.valid('param');
      const doc = findDoc(version, section, page);
      if (!doc) return c.json(notFound(`unknown doc "${version}/${section}/${page}"`), 404);
      const tabDetail = doc.tabs.find((t) => t.id === tab);
      if (!tabDetail) return c.json(notFound(`unknown tab "${tab}"`), 404);
      return c.json(tabDetail);
    },
  );

  return app;
}
