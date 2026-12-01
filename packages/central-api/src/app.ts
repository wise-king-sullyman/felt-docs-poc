import { createRoute } from '@hono/zod-openapi';
import { z } from '@hono/zod-openapi';
import { createBaseApp, hasValidApiKey, jsonBody, jsonContent, mountDocsApi } from '@felt/api';
import type { ArtifactsBundle } from '@felt/contract';
import type { Stores } from './stores.ts';

const ErrorSchema = z.object({ error: z.string() });

const RegistrationSchema = z.object({
  id: z.enum(['core', 'react', 'rhds']),
  url: z.string().min(1),
});
const RegistrationEntrySchema = z.object({
  id: z.string(),
  url: z.string(),
  registeredAt: z.string(),
});

export interface CentralAppOptions {
  /** Storage for the producer registry (POST/GET /api/registry). */
  stores: Stores;
  /** The merged bundle this process serves (fixed until the next restart). */
  bundle: ArtifactsBundle;
}

/**
 * The central API: the producer registry plus the standard docs read API
 * (from the framework) over the merged bundle.
 */
export function createCentralApp(options: CentralAppOptions) {
  const { stores, bundle } = options;

  const app = createBaseApp({
    title: 'felt-docs-poc central API',
    description:
      'Producers register here; on every start the central API pulls their artifacts, validates and merges them, and serves the bundle. Restarting the API is the rebuild.',
  });

  // Registry routes must be registered BEFORE mountDocsApi: the literal
  // /api/registry path has to win over the parameterized /api/{version}.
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
        return c.json({ error: 'invalid or missing x-api-key' }, 401);
      }
      const registration = c.req.valid('json');
      try {
        new URL(registration.url);
      } catch {
        return c.json({ error: `url is not a valid absolute URL: ${registration.url}` }, 422);
      }
      await stores.registry.upsert({
        ...registration,
        registeredAt: new Date().toISOString(),
      });
      // Registrations take effect at the next start (the restart is the rebuild).
      return c.json({ registered: registration.id, url: registration.url }, 201);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/registry',
      responses: { 200: jsonContent(z.array(RegistrationEntrySchema), 'Registered producers') },
    }),
    async (c) => c.json(await stores.registry.list()),
  );

  // The standard docs read API over the merged bundle.
  mountDocsApi(app, {
    name: 'felt-docs-poc central API',
    description:
      'Docs artifacts from three producers (PatternFly core, PatternFly React, RHDS), merged at boot from registered producers.',
    getBundle: () => bundle,
  });

  return app;
}
