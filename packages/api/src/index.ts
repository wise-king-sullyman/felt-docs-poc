import { cors } from 'hono/cors';
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import type { ArtifactsBundle, Doc } from '@felt/contract';

/**
 * @felt/api — the shared API framework. The central API and every producer
 * build their APIs on top of it: base app conventions, API-key auth, the
 * docs read API (`mountDocsApi`), the producer server factory, and clients.
 */

export interface BaseAppOptions {
  title: string;
  version?: string;
  description?: string;
  /**
   * Path for the generated OpenAPI 3.1 spec. Registered first, before any
   * parameterized routes, so it wins path matches like `/api/openapi.json`
   * vs `/api/{version}`. Spec generation is lazy (at request time), so routes
   * registered later are included.
   */
  openapiPath?: string;
}

/** Hono app with the felt-docs conventions: CORS, cache headers, OpenAPI doc. */
export function createBaseApp(options: BaseAppOptions): OpenAPIHono {
  const app = new OpenAPIHono();
  app.use('/api/*', cors());
  app.use('/api/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'public, max-age=300');
  });
  app.doc(options.openapiPath ?? '/api/openapi.json', {
    openapi: '3.1.0',
    info: {
      title: options.title,
      version: options.version ?? '0.1.0',
      description: options.description,
    },
  });
  return app;
}

/** OpenAPI response descriptor helper. */
export const jsonContent = (schema: z.ZodTypeAny, description: string) => ({
  description,
  content: { 'application/json': { schema } },
});

/** OpenAPI request-body descriptor helper. */
export const jsonBody = (schema: z.ZodTypeAny, description = 'Request body') => ({
  description,
  content: { 'application/json': { schema } },
  required: true,
});

/**
 * The ingest key: `FELT_INGEST_KEY` from the Workers env (when served under
 * workerd) and/or from process.env (when served under node). Both are
 * checked because node server adapters pass a non-null `c.env`.
 *
 * Note: plain string comparison; swap for a timing-safe compare if this ever
 * guards something real.
 */
export function getIngestKey(c: Context): string | undefined {
  const env = (c.env ?? {}) as Record<string, string | undefined>;
  return env.FELT_INGEST_KEY ?? process.env.FELT_INGEST_KEY;
}

/** Checks the `x-api-key` header against the configured ingest key. */
export function hasValidApiKey(c: Context): boolean {
  const expected = getIngestKey(c);
  const provided = c.req.header('x-api-key');
  return Boolean(expected && provided && provided === expected);
}

// ---------------------------------------------------------------------------
// Docs read API — the standard content surface, mounted by the central API
// (over the merged bundle) and by every producer (over its own artifact).
// ---------------------------------------------------------------------------

export const VERSIONS = ['latest'] as const;

const ErrorSchema = z.object({ error: z.string() });

const ApiIndexSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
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

const TabBlockSchema = z.union([
  z.object({ type: z.literal('mdx'), body: z.string() }),
  z.object({ type: z.literal('example'), exampleId: z.string() }),
]);

const TabDetailSchema = z.object({
  id: z.string(),
  label: z.string(),
  blocks: z.array(TabBlockSchema),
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

export interface DocsApiOptions {
  /** API name, used in the `/api` index and the OpenAPI info block. */
  name: string;
  description?: string;
  /**
   * The bundle to serve. Evaluated per request so producers can serve their
   * freshest artifact; the central API passes a fixed (bootstrapped) bundle.
   */
  getBundle: () => ArtifactsBundle | Promise<ArtifactsBundle>;
  /** Extra fields merged into the `GET /api` index response. */
  index?: Record<string, unknown>;
}

/**
 * Mounts the standard docs read API. Route order matters: literal paths
 * (`/api/versions`, component-index.json) are registered before the
 * parameterized `/api/{version}` routes; apps with their own literal
 * two-segment `/api/*` routes (e.g. the central API's `/api/registry`)
 * must register those BEFORE calling this.
 */
export function mountDocsApi(app: OpenAPIHono, options: DocsApiOptions): OpenAPIHono {
  const pageSummary = (doc: Doc) => ({
    id: doc.id,
    title: doc.title,
    description: doc.description,
    tabs: doc.tabs.map((t) => ({ id: t.id, label: t.label })),
  });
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
    async (c) => {
      const bundle = await options.getBundle();
      return c.json({
        name: options.name,
        description: options.description,
        formatVersion: bundle.formatVersion,
        versions: [...VERSIONS],
        ...options.index,
      });
    },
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
    async (c) => {
      const { version } = c.req.valid('param');
      if (!(VERSIONS as readonly string[]).includes(version)) {
        return c.json(notFound(`unknown version "${version}"`), 404);
      }
      const docs = (await options.getBundle()).docs;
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
    async (c) => {
      const { version } = c.req.valid('param');
      if (!(VERSIONS as readonly string[]).includes(version)) {
        return c.json(notFound(`unknown version "${version}"`), 404);
      }
      const bundle = await options.getBundle();
      const docs = bundle.docs;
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
    async (c) => {
      const { version, section } = c.req.valid('param');
      if (!(VERSIONS as readonly string[]).includes(version)) {
        return c.json(notFound(`unknown version "${version}"`), 404);
      }
      const docs = (await options.getBundle()).docs;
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
    async (c) => {
      const { version, section, page } = c.req.valid('param');
      const { component } = c.req.valid('query');
      const doc = findDoc(await options.getBundle(), version, section, page);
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
    async (c) => {
      const { version, section, page, exampleId } = c.req.valid('param');
      const doc = findDoc(await options.getBundle(), version, section, page);
      if (!doc) return c.json(notFound(`unknown doc "${version}/${section}/${page}"`), 404);
      const example = doc.tabs.flatMap((t) => t.examples).find((e) => e.id === exampleId);
      if (!example) return c.json(notFound(`unknown example "${exampleId}"`), 404);
      return c.json(example);
    },
  );

  // GET /api/{version}/{section}/{page} — doc with all tabs
  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/{version}/{section}/{page}',
      request: { params: docParams },
      responses: {
        200: jsonContent(DocDetailSchema, 'Doc with all tabs'),
        404: jsonContent(ErrorSchema, 'Unknown version, section, or page'),
      },
    }),
    async (c) => {
      const { version, section, page } = c.req.valid('param');
      const doc = findDoc(await options.getBundle(), version, section, page);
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
    async (c) => {
      const { version, section, page, tab } = c.req.valid('param');
      const doc = findDoc(await options.getBundle(), version, section, page);
      if (!doc) return c.json(notFound(`unknown doc "${version}/${section}/${page}"`), 404);
      const tabDetail = doc.tabs.find((t) => t.id === tab);
      if (!tabDetail) return c.json(notFound(`unknown tab "${tab}"`), 404);
      return c.json(tabDetail);
    },
  );

  return app;
}

function findDoc(bundle: ArtifactsBundle, version: string, section: string, page: string): Doc | undefined {
  if (!(VERSIONS as readonly string[]).includes(version)) return undefined;
  return bundle.docs.find((d) => d.section === section && d.id === page);
}
