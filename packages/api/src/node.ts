import { readFile } from 'node:fs/promises';
import { serve } from '@hono/node-server';
import type { OpenAPIHono } from '@hono/zod-openapi';
import { createBaseApp, mountDocsApi } from './index.ts';
import { registerProducer } from './client.ts';
import type { ArtifactsBundle } from '@felt/contract';

/**
 * @felt/api/node — node-only runtime pieces (kept out of the main entry so
 * the central API's Worker entry never pulls in node:http machinery).
 */

/** Serve a Hono app under node. `label` names the server in error messages. */
export function serveApp(app: OpenAPIHono, port: number, label = 'server'): ReturnType<typeof serve> {
  const server = serve({ fetch: app.fetch, port });
  server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') {
      console.error(
        `✗ ${label}: port ${port} is already in use — is another ${label} still running? ` +
          `Stop it (or pick a different port) and try again.`,
      );
      process.exit(1);
    }
    throw error;
  });
  return server;
}

function listeningPort(server: ReturnType<typeof serve>, fallbackPort: number): number {
  const address = server.address();
  return typeof address === 'object' && address !== null ? address.port : fallbackPort;
}

export interface ProducerServerOptions {
  producerId: string;
  /** Path to the producer's dist/artifact.json (read per request). */
  artifactPath: string;
  port: number;
  registry: {
    /** Central API base URL. */
    baseUrl: string;
    apiKey?: string;
  };
  retryIntervalMs?: number;
}

export interface ProducerServer {
  url: string;
  close(): Promise<void>;
  /** Resolves once registration with the central API succeeded. */
  registered: Promise<void>;
}

/**
 * A producer's API: the standard docs read API over its own artifact (same
 * surface as the central API — `/api/latest`, doc/tab/props/examples — but
 * serving only this producer's content), plus the raw artifact and health
 * endpoints, plus self-registration with the central API (with retry, so
 * producers may start before the central API is up).
 */
export async function startProducerServer(options: ProducerServerOptions): Promise<ProducerServer> {
  // Serve the freshest artifact on every docs request; degrade to an empty
  // bundle when the artifact is not readable (mirrors the central API's
  // clean-install behavior).
  const getBundle = async (): Promise<ArtifactsBundle> => {
    try {
      const artifact = JSON.parse(await readFile(options.artifactPath, 'utf8'));
      return {
        formatVersion: artifact.formatVersion,
        generatedAt: '',
        producers: [artifact.producer],
        docs: artifact.docs,
      } as ArtifactsBundle;
    } catch {
      return { formatVersion: 1, generatedAt: '', producers: [], docs: [] };
    }
  };

  const app = createBaseApp({
    title: `felt-docs producer — ${options.producerId}`,
    description: `A standalone docs producer serving the ${options.producerId} artifact.`,
  });

  app.get('/', (c) =>
    c.json({ producer: options.producerId, artifact: '/artifact.json', health: '/healthz' }),
  );
  app.get('/healthz', (c) => c.json({ ok: true, producer: options.producerId }));
  app.get('/artifact.json', async (c) => {
    try {
      const artifact = JSON.parse(await readFile(options.artifactPath, 'utf8'));
      c.header('Cache-Control', 'no-store');
      return c.json(artifact);
    } catch (error) {
      return c.json(
        { error: `artifact not readable at ${options.artifactPath}: ${error instanceof Error ? error.message : error}` },
        500,
      );
    }
  });

  mountDocsApi(app, {
    name: `felt-docs producer — ${options.producerId}`,
    description: `Serves the ${options.producerId} docs content through the standard docs read API; the central API aggregates producers like this one.`,
    getBundle,
    index: {
      producer: options.producerId,
      endpoints: { artifact: '/artifact.json', health: '/healthz' },
      registry: options.registry.baseUrl,
    },
  });

  const server = serveApp(app, options.port, `producer ${options.producerId}`);
  const url = `http://127.0.0.1:${listeningPort(server, options.port)}`;
  console.log(`▸ producer ${options.producerId} serving ${url}/artifact.json`);

  const registered = (async () => {
    const interval = options.retryIntervalMs ?? 2000;
    for (let attempt = 1; ; attempt++) {
      try {
        await registerProducer({
          baseUrl: options.registry.baseUrl,
          apiKey: options.registry.apiKey,
          registration: { id: options.producerId, url: `${url}/artifact.json` },
        });
        console.log(`▸ producer ${options.producerId} registered with ${options.registry.baseUrl}`);
        return;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (attempt === 1 || attempt % 10 === 0) {
          console.warn(`[producer ${options.producerId}] registration retry #${attempt}: ${message}`);
        }
        await new Promise((resolve) => setTimeout(resolve, interval));
      }
    }
  })();

  return {
    url,
    close: () => new Promise((resolve) => server.close(() => resolve())),
    registered,
  };
}
