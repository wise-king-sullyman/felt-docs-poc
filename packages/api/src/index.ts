import { cors } from 'hono/cors';
import { OpenAPIHono, z } from '@hono/zod-openapi';
import type { Context } from 'hono';

/**
 * @felt/api — the shared API framework. It defines no endpoints of its own;
 * the central API and every producer build their APIs on top of it.
 */

export interface BaseAppOptions {
  title: string;
  version?: string;
  description?: string;
  /**
   * Path for the generated OpenAPI 3.1 spec. Registered first, before any
   * parameterized routes, so it wins path matches like `/api/openapi.json`
   * vs `/api/:version`. Spec generation is lazy (at request time), so routes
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
