import { readFile } from 'node:fs/promises';
import { serve } from '@hono/node-server';
import type { OpenAPIHono } from '@hono/zod-openapi';
import { createBaseApp } from './index.ts';
import { registerProducer } from './client.ts';

/**
 * @felt/api/node — node-only runtime pieces (kept out of the main entry so
 * the central API's Worker entry never pulls in node:http machinery).
 */

/** Serve a Hono app under node. */
export function serveApp(app: OpenAPIHono, port: number) {
  return serve({ fetch: app.fetch, port });
}

function listeningPort(server: ReturnType<typeof serve>): number {
  const address = server.address();
  return typeof address === 'object' && address !== null ? address.port : port;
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
 * A producer's API: serves its artifact and self-registers with the central
 * API (with retry, so producers may start before the central API is up).
 * Starting a producer is the whole standalone story — no other wiring.
 */
export async function startProducerServer(options: ProducerServerOptions): Promise<ProducerServer> {
  const app = createBaseApp({
    title: `felt-docs producer — ${options.producerId}`,
    description: `Serves the ${options.producerId} docs artifact and self-registers with the central API.`,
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

  const server = serveApp(app, options.port);
  const url = `http://127.0.0.1:${listeningPort(server)}`;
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
